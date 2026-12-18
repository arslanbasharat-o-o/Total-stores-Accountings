import { createHash, randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import { hasCashPermission, hasPermission, type AuthUser } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { assertCompanyAccess, assertStoreAccess } from "@/server/access";
import { privateEmployeeFields, safeEmployeeAudit } from "@/server/services/masterData";

function nextMonth() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function text(value: unknown, label: string, max = 500) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new ApiError(400, `${label} is invalid`, "invalid");
  const result = value.trim();
  if (result.length > max) throw new ApiError(400, `${label} is too long`, "invalid");
  return result || null;
}

function normalizeName(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function linkEmployee(employee: {
  id: string;
  name: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  salaryType: string;
  paymentMethod: string | null;
  secondaryPaymentMethod: string | null;
  bankName: string | null;
  bankAccountLast4: string | null;
  zelleDetailsEncrypted?: string | null;
  store?: { name: string } | null;
}) {
  return {
    id: employee.id,
    name: employee.name,
    firstName: employee.firstName,
    lastName: employee.lastName,
    email: employee.email,
    phone: employee.phone,
    address: employee.address,
    salaryType: employee.salaryType,
    paymentMethod: employee.paymentMethod,
    secondaryPaymentMethod: employee.secondaryPaymentMethod,
    bankName: employee.bankName,
    bankAccountLast4: employee.bankAccountLast4,
    hasZelleDetails: Boolean(employee.zelleDetailsEncrypted),
    storeName: employee.store?.name ?? null,
  };
}

export async function createEmployeeProfileLink(user: AuthUser, employeeId: string) {
  if (!hasPermission(user, PERMISSIONS.EMPLOYEE_MANAGE) && !hasCashPermission(user, "create") && !hasCashPermission(user, "pickup")) {
    throw new ApiError(403, "You do not have permission to create employee links", "forbidden");
  }
  const employee = await prisma.employee.findUnique({
    where: { id: employeeId },
    include: { store: { select: { id: true, companyId: true } }, storeAssignments: { select: { storeId: true } } },
  });
  if (!employee) throw new ApiError(404, "Employee not found", "not_found");
  const companyId = employee.companyId ?? employee.store?.companyId ?? null;
  if (!companyId) throw new ApiError(409, "Assign this employee to a company before creating a link", "invalid_scope");
  assertCompanyAccess(user, companyId);
  for (const storeId of [...new Set([employee.storeId, employee.store?.id, ...employee.storeAssignments.map((assignment) => assignment.storeId)].filter((value): value is string => Boolean(value)))]) {
    assertStoreAccess(user, storeId);
  }

  if (employee.status !== "ACTIVE") throw new ApiError(409, "This employee is no longer active", "inactive_employee");
  const token = randomBytes(32).toString("base64url");
  const expiresAt = nextMonth();
  await prisma.$transaction(async (tx) => {
    // Serialize replacements without locking the employee row used by profile submissions.
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${employeeId}))`;
    await tx.employeeProfileLink.updateMany({ where: { employeeId, usedAt: null }, data: { usedAt: new Date() } });
    const created = await tx.employeeProfileLink.create({ data: { employeeId, persistent: true, tokenHash: hashToken(token), expiresAt, createdById: user.id } });
    await writeAudit({ userId: user.id, userEmail: user.email, action: "EMPLOYEE_PROFILE_LINK_CREATED", entityType: "EmployeeProfileLink", entityId: created.id, after: { employeeId, expiresAt } }, tx);
  });
  return { token, expiresAt, employeeId };
}

export async function findValidLink(tx: Prisma.TransactionClient | typeof prisma, token: string, lock = false) {
  if (lock) {
    await tx.$queryRaw`SELECT "id" FROM "EmployeeProfileLink" WHERE "tokenHash" = ${hashToken(token)} FOR UPDATE`;
  }
  const link = await tx.employeeProfileLink.findUnique({
    where: { tokenHash: hashToken(token) },
    include: {
      employee: {
        include: {
          store: { select: { name: true, companyId: true } },
          documents: { select: { id: true, type: true, fileName: true, sizeBytes: true, createdAt: true }, orderBy: { createdAt: "asc" } },
        },
      },
    },
  });
  if (!link || link.usedAt || (!link.persistent && link.expiresAt <= new Date())) throw new ApiError(404, "This employee link is invalid or expired", "invalid_link");
  if (link.employee.status !== "ACTIVE") throw new ApiError(409, "This employee is no longer active", "inactive_employee");
  if (link.persistent && link.expiresAt <= new Date()) {
    link.expiresAt = nextMonth();
    await tx.employeeProfileLink.update({ where: { id: link.id }, data: { expiresAt: link.expiresAt } });
  }
  return link;
}

export async function getEmployeeProfileLink(token: string) {
  const link = await findValidLink(prisma, token);
  return {
    expiresAt: link.expiresAt,
    employee: linkEmployee(link.employee),
    documents: link.employee.documents,
  };
}

export async function getEmployeeProfileLinkId(token: string) {
  const link = await findValidLink(prisma, token);
  if (link.employee.status !== "ACTIVE") throw new ApiError(409, "This employee is no longer active", "inactive_employee");
  return link.employeeId;
}

export async function submitEmployeeProfileLink(token: string, input: Record<string, unknown>) {
  const firstName = text(input.firstName, "First name", 80);
  const lastName = text(input.lastName, "Last name", 100);
  if (!firstName) throw new ApiError(400, "First name is required", "invalid");
  if (!lastName) throw new ApiError(400, "Last name is required", "invalid");

  return prisma.$transaction(async (tx) => {
    const link = await findValidLink(tx, token, true);
    if (
      normalizeName(firstName) !== normalizeName(link.employee.firstName) ||
      normalizeName(lastName ?? "") !== normalizeName(link.employee.lastName)
    ) {
      throw new ApiError(409, "The name does not match this employee link", "name_mismatch");
    }
    if (link.employee.status !== "ACTIVE") throw new ApiError(409, "This employee is no longer active", "inactive_employee");

    // Keep the administrator's authoritative spelling after identity matching.
    const canonicalFirstName = link.employee.firstName;
    const canonicalLastName = link.employee.lastName;

    const email = Object.hasOwn(input, "email") ? text(input.email, "Email", 160) : link.employee.email;
    const phone = Object.hasOwn(input, "phone") ? text(input.phone, "Phone", 50) : link.employee.phone;
    const address = Object.hasOwn(input, "address") ? text(input.address, "Address", 500) : link.employee.address;
    if (email && !/^\S+@\S+\.\S+$/.test(email)) throw new ApiError(400, "Email is invalid", "invalid_email");
    if (!email) throw new ApiError(400, "Email is required", "required_email");
    if (!phone) throw new ApiError(400, "Phone is required", "required_phone");
    if (!address) throw new ApiError(400, "Address is required", "required_address");
    const salaryType = input.salaryType === undefined ? link.employee.salaryType : String(input.salaryType);
    if (salaryType !== "FIXED" && salaryType !== "HOURLY") throw new ApiError(400, "Salary type is invalid", "invalid");
    const paymentMethod = input.paymentMethod === undefined ? link.employee.paymentMethod : text(input.paymentMethod, "Payment method", 40);
    if (paymentMethod && !["CHECK", "ACH", "ZELLE", "CREDIT_CARD", "DEBIT_CARD", "WIRE", "CASH", "ONLINE", "OTHER"].includes(paymentMethod)) {
      throw new ApiError(400, "Payment method is invalid", "invalid");
    }
    if (!paymentMethod) throw new ApiError(400, "Payment method is required", "required_payment_method");
    const secondaryPaymentMethod = input.secondaryPaymentMethod === undefined
      ? link.employee.secondaryPaymentMethod
      : text(input.secondaryPaymentMethod, "Secondary payment method", 40);
    if (secondaryPaymentMethod && !["CHECK", "ACH", "ZELLE", "CREDIT_CARD", "DEBIT_CARD", "WIRE", "CASH", "ONLINE", "OTHER"].includes(secondaryPaymentMethod)) {
      throw new ApiError(400, "Secondary payment method is invalid", "invalid");
    }
    if (secondaryPaymentMethod && secondaryPaymentMethod === paymentMethod) {
      throw new ApiError(400, "Primary and secondary payment methods must be different", "invalid");
    }
    const before = link.employee;
    const submittedBankName = Object.hasOwn(input, "bankName") ? text(input.bankName, "Bank name", 120) : before.bankName;
    const bankNameChanged = submittedBankName !== before.bankName;
    const bankDetailsSubmitted = Object.hasOwn(input, "bankAccount") || Object.hasOwn(input, "bankRouting") || bankNameChanged;
    if (bankDetailsSubmitted) {
      const bankProofCount = await tx.employeeDocument.count({ where: { employeeId: before.id, type: "BANK_PROOF" } });
      if (bankProofCount === 0) throw new ApiError(400, "Upload a bank verification document before submitting bank details", "bank_proof_required");
    }
    const updated = await tx.employee.update({
      where: { id: link.employeeId },
      data: {
        firstName: canonicalFirstName,
        lastName: canonicalLastName,
        name: `${canonicalFirstName} ${canonicalLastName}`.trim(),
        email,
        phone,
        address,
        salaryType: salaryType as never,
        ...(salaryType !== before.salaryType ? { fixedSalaryCents: null, hourlyRateCents: null } : {}),
        paymentMethod: paymentMethod as never,
        secondaryPaymentMethod: secondaryPaymentMethod as never,
        bankName: submittedBankName,
        ...privateEmployeeFields(before.employeeNumber, input, before),
      },
    });
    const selectedMethods = [paymentMethod, secondaryPaymentMethod].filter(Boolean);
    if (selectedMethods.includes("ACH") || selectedMethods.includes("WIRE")) {
      if (!updated.bankName || !updated.bankAccountEncrypted || !updated.bankRoutingEncrypted) {
        throw new ApiError(400, "Enter the bank name, account number, and routing number for this payment method", "bank_details_required");
      }
      if ((await tx.employeeDocument.count({ where: { employeeId: before.id, type: "BANK_PROOF" } })) === 0) {
        throw new ApiError(400, "Upload a bank verification document before saving bank payments", "bank_proof_required");
      }
    }
    if (selectedMethods.includes("ZELLE") && !updated.zelleDetailsEncrypted) {
      throw new ApiError(400, "Enter the employee’s Zelle email address or phone number", "zelle_details_required");
    }
    if (bankDetailsSubmitted) {
      await tx.employeeBankVerification.upsert({
        where: { employeeId: before.id },
        create: { employeeId: before.id, status: "PENDING_DEPOSIT" },
        update: {
          status: "PENDING_DEPOSIT",
          sentAmountCents: null,
          submittedAmountCents: null,
          attemptCount: 0,
          initiatedAt: null,
          verifiedAt: null,
        },
      });
      await tx.employeeBankVerificationLink.updateMany({ where: { employeeId: before.id, usedAt: null }, data: { usedAt: new Date() } });
    }
    if (!link.persistent) await tx.employeeProfileLink.update({ where: { id: link.id }, data: { usedAt: new Date() } });
    await writeAudit({
      userId: null,
      userEmail: `employee-link:${before.employeeNumber}`,
      action: "EMPLOYEE_PROFILE_SUBMITTED",
      entityType: "Employee",
      entityId: before.id,
      before: safeEmployeeAudit(before),
      after: safeEmployeeAudit(updated),
      reason: "Submitted through employee profile link",
    }, tx);
    return { employee: linkEmployee(updated) };
  });
}
