import { createHash, randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import { hasPermission, type AuthUser } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { MAX_AMOUNT_CENTS } from "@/lib/money";
import { assertCompanyAccess, assertStoreAccess } from "@/server/access";
import { privateEmployeeFields, safeEmployeeAudit } from "@/server/services/masterData";

const LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000;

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

function amount(value: unknown, label: string) {
  if (value === undefined || value === null || value === "") return null;
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < 0 || result > MAX_AMOUNT_CENTS) {
    throw new ApiError(400, `${label} is invalid`, "invalid_amount");
  }
  return result;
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
  email: string | null;
  phone: string | null;
  address: string | null;
  salaryType: string;
  fixedSalaryCents: number | null;
  hourlyRateCents: number | null;
  paymentMethod: string | null;
  bankName: string | null;
  bankAccountLast4: string | null;
  store?: { name: string } | null;
}) {
  return {
    id: employee.id,
    name: employee.name,
    email: employee.email,
    phone: employee.phone,
    address: employee.address,
    salaryType: employee.salaryType,
    fixedSalaryCents: employee.fixedSalaryCents,
    hourlyRateCents: employee.hourlyRateCents,
    paymentMethod: employee.paymentMethod,
    bankName: employee.bankName,
    bankAccountLast4: employee.bankAccountLast4,
    storeName: employee.store?.name ?? null,
  };
}

export async function createEmployeeProfileLink(user: AuthUser, employeeId: string) {
  if (!hasPermission(user, PERMISSIONS.EMPLOYEE_MANAGE)) throw new ApiError(403, "You do not have permission to create employee links", "forbidden");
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

  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + LINK_TTL_MS);
  await prisma.$transaction(async (tx) => {
    await tx.employeeProfileLink.updateMany({ where: { employeeId, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
    const created = await tx.employeeProfileLink.create({ data: { employeeId, tokenHash: hashToken(token), expiresAt, createdById: user.id } });
    await writeAudit({ userId: user.id, userEmail: user.email, action: "EMPLOYEE_PROFILE_LINK_CREATED", entityType: "EmployeeProfileLink", entityId: created.id, after: { employeeId, expiresAt } }, tx);
  });
  return { token, expiresAt, employeeId };
}

async function findValidLink(tx: Prisma.TransactionClient | typeof prisma, token: string, lock = false) {
  if (lock) {
    await tx.$queryRaw`SELECT "id" FROM "EmployeeProfileLink" WHERE "tokenHash" = ${hashToken(token)} FOR UPDATE`;
  }
  const link = await tx.employeeProfileLink.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { employee: { include: { store: { select: { name: true } } } } },
  });
  if (!link || link.usedAt || link.expiresAt <= new Date()) throw new ApiError(404, "This employee link is invalid or expired", "invalid_link");
  return link;
}

export async function getEmployeeProfileLink(token: string) {
  const link = await findValidLink(prisma, token);
  return { expiresAt: link.expiresAt, employee: linkEmployee(link.employee) };
}

export async function submitEmployeeProfileLink(token: string, input: Record<string, unknown>) {
  const submittedName = text(input.name, "Name", 120);
  if (!submittedName) throw new ApiError(400, "Name is required", "invalid");

  return prisma.$transaction(async (tx) => {
    const link = await findValidLink(tx, token, true);
    if (normalizeName(submittedName) !== normalizeName(link.employee.name)) {
      throw new ApiError(409, "The name does not match this employee link", "name_mismatch");
    }
    if (link.employee.status === "TERMINATED") throw new ApiError(409, "This employee is no longer active", "inactive_employee");

    const email = Object.hasOwn(input, "email") ? text(input.email, "Email", 160) : link.employee.email;
    if (email && !/^\S+@\S+\.\S+$/.test(email)) throw new ApiError(400, "Email is invalid", "invalid_email");
    const salaryType = input.salaryType === undefined ? link.employee.salaryType : String(input.salaryType);
    if (salaryType !== "FIXED" && salaryType !== "HOURLY") throw new ApiError(400, "Salary type is invalid", "invalid");
    const fixedSalaryCents = salaryType === "FIXED"
      ? (Object.hasOwn(input, "fixedSalaryCents") ? amount(input.fixedSalaryCents, "Monthly salary") : link.employee.fixedSalaryCents)
      : null;
    const hourlyRateCents = salaryType === "HOURLY"
      ? (Object.hasOwn(input, "hourlyRateCents") ? amount(input.hourlyRateCents, "Hourly rate") : link.employee.hourlyRateCents)
      : null;
    const paymentMethod = input.paymentMethod === undefined ? link.employee.paymentMethod : text(input.paymentMethod, "Payment method", 40);
    if (paymentMethod && !["CHECK", "ACH", "CREDIT_CARD", "DEBIT_CARD", "WIRE", "CASH", "ONLINE", "OTHER"].includes(paymentMethod)) {
      throw new ApiError(400, "Payment method is invalid", "invalid");
    }
    const before = link.employee;
    const updated = await tx.employee.update({
      where: { id: link.employeeId },
      data: {
        email,
        phone: Object.hasOwn(input, "phone") ? text(input.phone, "Phone", 50) : before.phone,
        address: Object.hasOwn(input, "address") ? text(input.address, "Address", 500) : before.address,
        salaryType: salaryType as never,
        fixedSalaryCents,
        hourlyRateCents,
        paymentMethod: paymentMethod as never,
        bankName: Object.hasOwn(input, "bankName") ? text(input.bankName, "Bank name", 120) : before.bankName,
        ...privateEmployeeFields(before.employeeNumber, input, before),
      },
    });
    await tx.employeeProfileLink.update({ where: { id: link.id }, data: { usedAt: new Date() } });
    await writeAudit({
      userId: null,
      userEmail: `employee-link:${before.employeeNumber}`,
      action: "EMPLOYEE_PROFILE_SUBMITTED",
      entityType: "Employee",
      entityId: before.id,
      before: safeEmployeeAudit(before),
      after: safeEmployeeAudit(updated),
      reason: "Submitted through one-time employee profile link",
    }, tx);
    return { employee: linkEmployee(updated) };
  });
}
