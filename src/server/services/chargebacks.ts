import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { PERMISSIONS } from "@/lib/constants";
import { hasPermission, type AuthUser } from "@/lib/auth/access";
import { assertCompanyAccess } from "@/server/access";
import { writeAudit } from "@/lib/audit";
import { MAX_AMOUNT_CENTS } from "@/lib/money";
import { parseDateOnly } from "@/lib/dates";

const CHARGEBACK_STATUSES = ["PENDING", "APPROVED", "REJECTED", "REVERSED"] as const;
type ChargebackStatus = (typeof CHARGEBACK_STATUSES)[number];

function requirePermission(user: AuthUser, permission: string) {
  if (!hasPermission(user, permission)) throw new ApiError(403, "You do not have permission to manage chargebacks", "forbidden");
}

function text(value: unknown): string {
  return value === null || value === undefined ? "" : String(value).trim();
}

function positiveCents(value: unknown): number {
  const amount = Number(value);
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > MAX_AMOUNT_CENTS) {
    throw new ApiError(400, "Chargeback amount must be a positive amount", "invalid_amount");
  }
  return amount;
}

function period(yearValue: unknown, monthValue: unknown): { year: number; month: number } {
  const year = Number(yearValue);
  const month = Number(monthValue);
  if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new ApiError(400, "Choose a valid deduction month and year", "invalid_period");
  }
  return { year, month };
}

export async function listChargebacks(
  user: AuthUser,
  filters: { companyId: string; employeeId?: string; year?: number; month?: number; status?: string },
) {
  assertCompanyAccess(user, filters.companyId);
  requirePermission(user, PERMISSIONS.SALARY_VIEW);
  const where: Prisma.EmployeeChargebackWhereInput = {
    companyId: filters.companyId,
    ...(filters.employeeId ? { employeeId: filters.employeeId } : {}),
    ...(filters.year ? { deductionYear: filters.year } : {}),
    ...(filters.month ? { deductionMonth: filters.month } : {}),
    ...(filters.status && CHARGEBACK_STATUSES.includes(filters.status as ChargebackStatus) ? { status: filters.status as ChargebackStatus } : {}),
  };
  return prisma.employeeChargeback.findMany({
    where,
    include: { employee: { select: { id: true, name: true, employeeNumber: true, state: true } } },
    orderBy: [{ deductionYear: "desc" }, { deductionMonth: "desc" }, { chargebackDate: "desc" }],
  });
}

export async function createChargeback(
  user: AuthUser,
  input: Record<string, unknown>,
) {
  requirePermission(user, PERMISSIONS.SALARY_IMPORT);
  const companyId = text(input.companyId);
  if (!companyId) throw new ApiError(400, "Company is required", "invalid");
  assertCompanyAccess(user, companyId);
  const employeeId = text(input.employeeId);
  if (!employeeId) throw new ApiError(400, "Choose an employee", "invalid");
  const employee = await prisma.employee.findFirst({
    where: { id: employeeId, OR: [{ companyId }, { store: { companyId } }] },
    select: { id: true },
  });
  if (!employee) throw new ApiError(404, "Employee not found in this company", "not_found");
  const amountCents = positiveCents(input.amountCents);
  const { year, month } = period(input.deductionYear, input.deductionMonth);
  const reason = text(input.reason);
  if (!reason) throw new ApiError(400, "Reason is required", "invalid");
  const chargebackDate = input.chargebackDate ? parseDateOnly(String(input.chargebackDate)) : new Date();
  const created = await prisma.employeeChargeback.create({
    data: {
      companyId,
      employeeId,
      amountCents,
      chargebackDate,
      deductionYear: year,
      deductionMonth: month,
      reason: reason.slice(0, 1000),
      reference: text(input.reference) || null,
      notes: text(input.notes) || null,
      status: "PENDING",
    },
  });
  await writeAudit({
    userId: user.id, userEmail: user.email, action: "CHARGEBACK_CREATED", entityType: "EmployeeChargeback",
    entityId: created.id, after: created,
  });
  return created;
}

export async function updateChargebackStatus(
  user: AuthUser,
  id: string,
  input: Record<string, unknown>,
) {
  requirePermission(user, PERMISSIONS.SALARY_IMPORT);
  const before = await prisma.employeeChargeback.findUnique({ where: { id } });
  if (!before) throw new ApiError(404, "Chargeback not found", "not_found");
  assertCompanyAccess(user, before.companyId);
  const status = text(input.status) as ChargebackStatus;
  if (!CHARGEBACK_STATUSES.includes(status)) throw new ApiError(400, "Choose a valid chargeback status", "invalid");
  if (status === "REVERSED" && before.status === "REVERSED") {
    throw new ApiError(409, "This chargeback is already reversed", "duplicate");
  }
  const now = new Date();
  const updated = await prisma.employeeChargeback.update({
    where: { id },
    data: {
      status,
      ...(status === "APPROVED" ? { approvedById: user.id, approvedAt: now } : {}),
      ...(status === "REVERSED" ? { reversedAt: now, reversalReason: text(input.reversalReason) || null } : {}),
      ...(input.reason !== undefined ? { reason: text(input.reason).slice(0, 1000) } : {}),
      ...(input.amountCents !== undefined ? { amountCents: positiveCents(input.amountCents) } : {}),
      ...(input.reference !== undefined ? { reference: text(input.reference) || null } : {}),
      ...(input.notes !== undefined ? { notes: text(input.notes) || null } : {}),
    },
  });
  await writeAudit({
    userId: user.id, userEmail: user.email, action: "CHARGEBACK_" + status, entityType: "EmployeeChargeback",
    entityId: id, before, after: updated,
  });
  return updated;
}

/** Approved chargeback total for an employee/period, used to keep salary deductions exact. */
export async function approvedChargebackCents(companyId: string, employeeId: string, year: number, month: number): Promise<number> {
  const result = await prisma.employeeChargeback.aggregate({
    where: { companyId, employeeId, deductionYear: year, deductionMonth: month, status: "APPROVED" },
    _sum: { amountCents: true },
  });
  return result._sum.amountCents ?? 0;
}