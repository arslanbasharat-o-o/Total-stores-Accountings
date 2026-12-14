import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import { hasPermission, type AuthUser } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { assertCompanyAccess, assertStoreAccess } from "@/server/access";
import { decryptPrivateField, encryptPrivateField } from "@/server/security/private-fields";

const VERIFICATION_LINK_TTL_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_VERIFICATION_ATTEMPTS = 5;

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function assertEmployeeSensitiveAccess(user: AuthUser, employee: { companyId: string | null; storeId: string | null; storeAssignments: { storeId: string }[] }) {
  if (!hasPermission(user, PERMISSIONS.EMPLOYEE_SENSITIVE_MANAGE)) {
    throw new ApiError(403, "You do not have permission to manage employee verification", "forbidden");
  }
  if (employee.companyId) assertCompanyAccess(user, employee.companyId);
  const storeIds = [...new Set([employee.storeId, ...employee.storeAssignments.map((assignment) => assignment.storeId)].filter((id): id is string => Boolean(id)))];
  for (const storeId of storeIds) assertStoreAccess(user, storeId);
  if (!employee.companyId && storeIds.length === 0 && user.roleKey !== "SUPER_ADMIN") {
    throw new ApiError(403, "This employee is outside your workspace", "company_forbidden");
  }
}

async function findEmployeeForAdmin(user: AuthUser, employeeId: string) {
  const employee = await prisma.employee.findUnique({
    where: { id: employeeId },
    include: { storeAssignments: { select: { storeId: true } } },
  });
  if (!employee) throw new ApiError(404, "Employee not found", "not_found");
  assertEmployeeSensitiveAccess(user, employee);
  return employee;
}

export async function listEmployeePrivateNotes(user: AuthUser, employeeId: string) {
  await findEmployeeForAdmin(user, employeeId);
  const notes = await prisma.employeePrivateNote.findMany({ where: { employeeId }, orderBy: { createdAt: "desc" } });
  return notes.map((note) => ({
    id: note.id,
    type: note.type,
    content: decryptPrivateField(note.contentEncrypted, `employee:${employeeId}:private-note:${note.id}`) ?? "",
    createdAt: note.createdAt,
  }));
}

export async function createEmployeePrivateNote(user: AuthUser, employeeId: string, rawContent: unknown, rawType: unknown) {
  await findEmployeeForAdmin(user, employeeId);
  if (typeof rawContent !== "string" || !rawContent.trim() || rawContent.trim().length > 50_000) {
    throw new ApiError(400, "Enter a transcript or note up to 50,000 characters", "invalid_note");
  }
  const type = rawType === undefined || rawType === null ? "CHAT_TRANSCRIPT" : rawType;
  if (type !== "CHAT_TRANSCRIPT" && type !== "NOTE") throw new ApiError(400, "Choose a supported record type", "invalid_note_type");
  const id = randomUUID();
  const contentEncrypted = encryptPrivateField(rawContent.trim(), `employee:${employeeId}:private-note:${id}`);
  if (!contentEncrypted) throw new ApiError(400, "Enter a transcript or note", "invalid_note");
  const created = await prisma.$transaction(async (tx) => {
    const note = await tx.employeePrivateNote.create({ data: { id, employeeId, type, contentEncrypted } });
    await writeAudit({
      userId: user.id,
      userEmail: user.email,
      action: "EMPLOYEE_PRIVATE_NOTE_CREATED",
      entityType: "EmployeePrivateNote",
      entityId: id,
      after: { employeeId, type },
      reason: "Private employee record saved",
    }, tx);
    return note;
  });
  return { id: created.id, type: created.type, createdAt: created.createdAt };
}

export async function createEmployeeBankVerification(user: AuthUser, employeeId: string, rawAmountCents: unknown) {
  const employee = await findEmployeeForAdmin(user, employeeId);
  const sentAmountCents = Number(rawAmountCents);
  if (!Number.isSafeInteger(sentAmountCents) || sentAmountCents < 300 || sentAmountCents > 400) {
    throw new ApiError(400, "Enter the microdeposit amount sent, from $3.00 to $4.00", "invalid_deposit_amount");
  }
  const bankProofCount = await prisma.employeeDocument.count({ where: { employeeId, type: "BANK_PROOF" } });
  if (bankProofCount === 0) throw new ApiError(409, "Upload and review a bank verification document first", "bank_proof_required");
  if (!employee.bankAccountEncrypted || !employee.bankRoutingEncrypted) {
    throw new ApiError(409, "The employee must submit both bank account and routing details first", "bank_details_required");
  }

  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + VERIFICATION_LINK_TTL_MS);
  const verification = await prisma.$transaction(async (tx) => {
    const saved = await tx.employeeBankVerification.upsert({
      where: { employeeId },
      create: {
        employeeId,
        status: "PENDING_EMPLOYEE",
        sentAmountCents,
        attemptCount: 0,
        initiatedAt: new Date(),
        initiatedById: user.id,
      },
      update: {
        status: "PENDING_EMPLOYEE",
        sentAmountCents,
        submittedAmountCents: null,
        attemptCount: 0,
        initiatedAt: new Date(),
        verifiedAt: null,
        initiatedById: user.id,
      },
    });
    await tx.employeeBankVerificationLink.updateMany({
      where: { employeeId, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    await tx.employeeBankVerificationLink.create({
      data: { employeeId, verificationId: saved.id, tokenHash: hashToken(token), expiresAt, createdById: user.id },
    });
    await writeAudit({
      userId: user.id,
      userEmail: user.email,
      action: "EMPLOYEE_BANK_VERIFICATION_STARTED",
      entityType: "EmployeeBankVerification",
      entityId: saved.id,
      after: { employeeId, status: "PENDING_EMPLOYEE", expiresAt },
      reason: "Microdeposit amount recorded and verification link created",
    }, tx);
    return saved;
  });
  return { token, expiresAt, employeeId, verificationId: verification.id };
}

type BankVerificationTransaction = Prisma.TransactionClient | typeof prisma;

async function findValidVerificationLink(tx: BankVerificationTransaction, token: string, lock = false) {
  const tokenHash = hashToken(token);
  if (lock) {
    await tx.$queryRaw`SELECT "id" FROM "EmployeeBankVerificationLink" WHERE "tokenHash" = ${tokenHash} FOR UPDATE`;
  }
  const link = await tx.employeeBankVerificationLink.findUnique({
    where: { tokenHash },
    include: {
      verification: true,
      employee: { select: { id: true, firstName: true, lastName: true, status: true, store: { select: { name: true } } } },
    },
  });
  if (!link || link.usedAt || link.expiresAt <= new Date()) throw new ApiError(404, "This bank verification link is invalid or expired", "invalid_link");
  if (link.employee.status === "TERMINATED") throw new ApiError(409, "This employee is no longer active", "inactive_employee");
  if (link.verification.status !== "PENDING_EMPLOYEE") throw new ApiError(409, "This bank verification is no longer active", "inactive_verification");
  return link;
}

export async function getEmployeeBankVerificationLink(token: string) {
  const link = await findValidVerificationLink(prisma, token);
  return {
    expiresAt: link.expiresAt,
    employeeName: `${link.employee.firstName} ${link.employee.lastName}`.trim(),
    storeName: link.employee.store?.name ?? null,
  };
}

export async function submitEmployeeBankVerification(token: string, rawAmountCents: unknown) {
  const amountCents = Number(rawAmountCents);
  if (!Number.isSafeInteger(amountCents) || amountCents < 300 || amountCents > 400) {
    throw new ApiError(400, "Enter the deposit amount shown by your bank, from $3.00 to $4.00", "invalid_deposit_amount");
  }
  const outcome = await prisma.$transaction(async (tx) => {
    const link = await findValidVerificationLink(tx, token, true);
    const attempts = link.verification.attemptCount + 1;
    if (amountCents !== link.verification.sentAmountCents) {
      const locked = attempts >= MAX_VERIFICATION_ATTEMPTS;
      await tx.employeeBankVerification.update({
        where: { id: link.verificationId },
        data: {
          attemptCount: attempts,
          ...(locked ? { status: "PENDING_DEPOSIT", sentAmountCents: null } : {}),
        },
      });
      if (locked) await tx.employeeBankVerificationLink.update({ where: { id: link.id }, data: { usedAt: new Date() } });
      await writeAudit({
        userId: null,
        userEmail: "employee-bank-verification-link",
        action: locked ? "EMPLOYEE_BANK_VERIFICATION_LOCKED" : "EMPLOYEE_BANK_VERIFICATION_ATTEMPT_FAILED",
        entityType: "EmployeeBankVerification",
        entityId: link.verificationId,
        after: { employeeId: link.employeeId, attemptCount: attempts },
      }, tx);
      return { matched: false, locked };
    }
    await tx.employeeBankVerification.update({
      where: { id: link.verificationId },
      data: { status: "VERIFIED", submittedAmountCents: amountCents, attemptCount: attempts, verifiedAt: new Date() },
    });
    await tx.employeeBankVerificationLink.update({ where: { id: link.id }, data: { usedAt: new Date() } });
    await writeAudit({
      userId: null,
      userEmail: "employee-bank-verification-link",
      action: "EMPLOYEE_BANK_VERIFIED",
      entityType: "EmployeeBankVerification",
      entityId: link.verificationId,
      after: { employeeId: link.employeeId, status: "VERIFIED" },
      reason: "Employee entered the matching microdeposit amount",
    }, tx);
    return { matched: true, locked: false };
  });
  if (!outcome.matched) {
    throw new ApiError(400, outcome.locked
      ? "Too many incorrect attempts. Contact your manager for a new verification link."
      : "The amount does not match. Check your bank transaction and try again.", "deposit_mismatch");
  }
  return { verified: true };
}
