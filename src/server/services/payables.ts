import { Prisma, type Payable } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import { canAccessStore, hasAnyPayablePermission, hasCategoryPermission, hasPermission, type AuthUser } from "@/lib/auth/access";
import { dueDateFor, periodEnd, periodLabel, periodStart } from "@/lib/dates";
import { assertCompanyAccess } from "@/server/access";
import { MAX_AMOUNT_CENTS } from "@/lib/money";
import { PERMISSIONS } from "@/lib/constants";

type Tx = Prisma.TransactionClient;

interface CreatePayableInput {
  companyId: string;
  storeId: string;
  categoryId: string;
  vendorId?: string | null;
  employeeId?: string | null;
  billingYear: number;
  billingMonth: number;
  invoiceNumber?: string | null;
  invoiceDate?: Date | null;
  dueDate: Date;
  description: string;
  amountCents?: number | null;
  source?: "RECURRING" | "MANUAL" | "SALARY" | "IMPORT" | "ONE_TIME" | "ADJUSTMENT";
  notes?: string | null;
  recurringTemplateId?: string | null;
  salaryRecordId?: string | null;
}

function assertStore(user: AuthUser, storeId: string) {
  if (!canAccessStore(user, storeId)) {
    throw new ApiError(403, "You do not have access to this store", "store_forbidden");
  }
}

function assertPayableAccess(user: AuthUser, payable: Pick<Payable, "companyId" | "storeId">) {
  assertCompanyAccess(user, payable.companyId);
  assertStore(user, payable.storeId);
}

/** Compute lifecycle fields from source data. Money arrives in exact cents. */
function computePayableState(input: {
  totalAmountCents: number;
  paidCents: number;
  verifiedCents: number;
  cashVerifiedCents: number;
  reversedCents: number;
  hasAmount: boolean;
  dueDate: Date;
  cancelledAt?: Date | null;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const due = new Date(input.dueDate.getFullYear(), input.dueDate.getMonth(), input.dueDate.getDate());
  const total = input.totalAmountCents;
  const paid = input.paidCents;
  const verified = input.verifiedCents;
  const cash = input.cashVerifiedCents;

  let obligationStatus: "AWAITING_AMOUNT" | "UPCOMING" | "DUE" | "OVERDUE" | "CANCELLED" = "UPCOMING";
  if (input.cancelledAt) obligationStatus = "CANCELLED";
  else if (!input.hasAmount) obligationStatus = "AWAITING_AMOUNT";
  else if (paid < total && due.getTime() < today.getTime()) obligationStatus = "OVERDUE";
  else if (due.getTime() <= today.getTime() + 7 * 24 * 3600 * 1000) obligationStatus = "DUE";
  else obligationStatus = "UPCOMING";

  let paymentStatus: "UNPAID" | "PARTIALLY_PAID" | "PAID" | "OVERPAID" | "REVERSED" = "UNPAID";
  if (input.reversedCents > 0 && paid <= 0) paymentStatus = "REVERSED";
  else if (paid <= 0) paymentStatus = "UNPAID";
  else if (paid > total && total > 0) paymentStatus = "OVERPAID";
  else if (paid >= total && total > 0) paymentStatus = "PAID";
  else paymentStatus = "PARTIALLY_PAID";

  let bankStatus: "UNRECONCILED" | "PARTIALLY_RECONCILED" | "RECONCILED" | "CASH_EVIDENCE_VERIFIED" = "UNRECONCILED";
  if (total > 0 && cash >= total) bankStatus = "CASH_EVIDENCE_VERIFIED";
  else if (total > 0 && verified >= total) bankStatus = "RECONCILED";
  else if (verified > 0 || cash > 0) bankStatus = "PARTIALLY_RECONCILED";

  return { obligationStatus, paymentStatus, bankStatus };
}

/** Recalculate a payable from its allocations inside a transaction. */
export async function recalcPayable(tx: Tx, payableId: string): Promise<Payable> {
  const payable = await tx.payable.findUnique({
    where: { id: payableId },
    include: {
      allocations: { include: { payment: true } },
      salaryRecord: true,
    },
  });
  if (!payable) throw new ApiError(404, "Payable not found", "not_found");

  let paidCents = 0;
  let reversedCents = 0;
  for (const allocation of payable.allocations) {
    if (allocation.payment.state === "REVERSED" || allocation.payment.state === "FAILED") {
      reversedCents += allocation.amountCents;
    } else {
      paidCents += allocation.amountCents;
    }
  }

  const verifiedAgg = await tx.reconciliationAllocation.aggregate({
    where: { payableId, match: { status: "CONFIRMED" } },
    _sum: { amountCents: true },
  });
  const verifiedCents = verifiedAgg._sum.amountCents ?? 0;

  // Derive cash verification from active verified cash payments so reversing a
  // cash payment cannot leave a payable incorrectly marked as verified.
  const cashVerifiedCents = Math.min(
    payable.originalAmountCents + payable.adjustmentCents,
    payable.allocations.reduce((sum, allocation) => {
      const payment = allocation.payment;
      if (
        payment.method !== "CASH" ||
        payment.state === "REVERSED" ||
        payment.state === "FAILED" ||
        payment.amountCents <= 0
      ) return sum;
      const allocatedVerified = Number(
        (BigInt(payment.cashVerifiedCents) * BigInt(allocation.amountCents)) /
        BigInt(payment.amountCents),
      );
      return sum + allocatedVerified;
    }, 0),
  );

  const totalAmountCents = payable.originalAmountCents + payable.adjustmentCents;
  const state = computePayableState({
    totalAmountCents,
    paidCents,
    verifiedCents,
    cashVerifiedCents,
    reversedCents,
    hasAmount: payable.hasAmount,
    dueDate: payable.dueDate,
    cancelledAt: payable.cancelledAt,
  });

  const updated = await tx.payable.update({
    where: { id: payableId },
    data: {
      totalAmountCents,
      paidCents,
      verifiedCents,
      cashVerifiedCents,
      reversedCents,
      ...state,
    },
  });

  const salaryId = payable.salaryRecordId ?? payable.splitSalaryRecordId;
  if (salaryId) {
    const linkedPayables = await tx.payable.findMany({
      where: {
        OR: [{ salaryRecordId: salaryId }, { splitSalaryRecordId: salaryId }],
        cancelledAt: null,
      },
      select: { totalAmountCents: true, paidCents: true },
    });
    const totalExpected = linkedPayables.reduce((sum, row) => sum + row.totalAmountCents, 0);
    const totalPaid = linkedPayables.reduce((sum, row) => sum + row.paidCents, 0);
    const salaryPaid = totalPaid >= totalExpected && totalExpected > 0;
    await tx.salaryRecord.update({
      where: { id: salaryId },
      data: { status: salaryPaid ? "PAID" : "PENDING" },
    });
  }

  // Keep the payment-level verified figure in sync with confirmed matches.
  const paymentIds = [...new Set(payable.allocations.map((a) => a.paymentId))];
  for (const paymentId of paymentIds) {
    const agg = await tx.reconciliationAllocation.aggregate({
      where: { paymentId, match: { status: "CONFIRMED" } },
      _sum: { amountCents: true },
    });
    await tx.payment.update({
      where: { id: paymentId },
      data: { verifiedCents: agg._sum.amountCents ?? 0 },
    });
  }

  return updated;
}

export async function createPayable(user: AuthUser, input: CreatePayableInput, transaction?: Prisma.TransactionClient): Promise<Payable> {
  if (!hasAnyPayablePermission(user, "create") && !hasAnyPayablePermission(user, "edit")) {
    throw new ApiError(403, "You do not have permission to create payables", "forbidden");
  }
  assertStore(user, input.storeId);
  assertCompanyAccess(user, input.companyId);
  if (!Number.isInteger(input.billingYear) || input.billingYear < 2000 || input.billingYear > 2100 || !Number.isInteger(input.billingMonth) || input.billingMonth < 1 || input.billingMonth > 12) {
    throw new ApiError(400, "Billing period is invalid", "invalid_period");
  }
  if (!(input.dueDate instanceof Date) || Number.isNaN(input.dueDate.getTime())) throw new ApiError(400, "Due date is invalid", "invalid_date");
  if (input.invoiceDate && (!(input.invoiceDate instanceof Date) || Number.isNaN(input.invoiceDate.getTime()))) throw new ApiError(400, "Invoice date is invalid", "invalid_date");
  if (!input.description.trim() || input.description.length > 500) throw new ApiError(400, "Description must contain 1 to 500 characters", "invalid");
  if (input.source && !["MANUAL", "ONE_TIME"].includes(input.source)) throw new ApiError(400, "Payable source cannot be set directly", "invalid_source");
  if (input.salaryRecordId || input.recurringTemplateId) throw new ApiError(400, "Source records cannot be linked to manual payables", "invalid_source");
  const db = transaction ?? prisma;
  const store = await db.store.findUnique({ where: { id: input.storeId } });
  if (!store) throw new ApiError(404, "Store not found", "not_found");
  if (store.companyId !== input.companyId) throw new ApiError(400, "Store does not belong to company", "invalid");
  const category = await db.expenseCategory.findUnique({ where: { id: input.categoryId } });
  if (!category) throw new ApiError(404, "Expense category not found", "not_found");
  if (!hasCategoryPermission(user, category.code, "create") && !hasCategoryPermission(user, category.code, "edit")) {
    throw new ApiError(403, `You do not have permission to add ${category.name} expenses`, "forbidden");
  }
  if (!category.active) throw new ApiError(409, "Inactive expense categories cannot be used", "inactive_category");
  if (input.vendorId) {
    const vendor = await db.vendor.findFirst({ where: { id: input.vendorId, companyId: input.companyId, active: true } });
    if (!vendor) throw new ApiError(400, "Vendor is missing, inactive, or belongs to another company", "invalid_vendor");
  }
  if (input.employeeId) {
    const employee = await db.employee.findFirst({
      where: {
        id: input.employeeId,
        OR: [{ storeId: input.storeId }, { storeAssignments: { some: { storeId: input.storeId } } }],
      },
    });
    if (!employee) throw new ApiError(400, "Employee is not assigned to this store", "invalid_employee");
  }

  const hasAmount = input.amountCents !== undefined && input.amountCents !== null;
  const amount = hasAmount ? input.amountCents! : 0;
  if (hasAmount && (!Number.isSafeInteger(amount) || amount <= 0 || amount > MAX_AMOUNT_CENTS)) throw new ApiError(400, "Amount must be a supported positive whole-cent amount", "invalid_amount");

  const save = async (tx: Prisma.TransactionClient) => {
    await assertRentPeriodAvailable(tx, {
      storeId: input.storeId,
      categoryId: input.categoryId,
      billingYear: input.billingYear,
      billingMonth: input.billingMonth,
    });
    const payable = await tx.payable.create({
      data: {
        companyId: input.companyId,
        storeId: input.storeId,
        categoryId: input.categoryId,
        vendorId: input.vendorId ?? null,
        employeeId: input.employeeId ?? null,
        salaryRecordId: input.salaryRecordId ?? null,
        recurringTemplateId: input.recurringTemplateId ?? null,
        source: input.source ?? "MANUAL",
        billingYear: input.billingYear,
        billingMonth: input.billingMonth,
        invoiceNumber: input.invoiceNumber ?? null,
        invoiceDate: input.invoiceDate ?? null,
        dueDate: input.dueDate,
        currency: store.currency,
        description: input.description,
        notes: input.notes ?? null,
        originalAmountCents: amount,
        totalAmountCents: amount,
        hasAmount,
        createdById: user.id,
        obligationStatus: hasAmount ? "UPCOMING" : "AWAITING_AMOUNT",
      },
    });
    await recalcPayable(tx, payable.id);
    await writeAudit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "PAYABLE_CREATED",
        entityType: "Payable",
        entityId: payable.id,
        after: payable,
      },
      tx,
    );
    return payable;
  };
  return transaction ? save(transaction) : prisma.$transaction(save);
}

export async function updatePayable(
  user: AuthUser,
  payableId: string,
  patch: {
    description?: string;
    billingYear?: number;
    billingMonth?: number;
    dueDate?: Date;
    invoiceNumber?: string | null;
    invoiceDate?: Date | null;
    amountCents?: number;
    vendorId?: string | null;
    notes?: string | null;
  },
  reason?: string,
) {
  if (!hasAnyPayablePermission(user, "edit")) throw new ApiError(403, "You do not have permission to edit payables", "forbidden");
  const payable = await prisma.payable.findUnique({
    where: { id: payableId },
    include: { category: { select: { code: true, name: true } } },
  });
  if (!payable) throw new ApiError(404, "Payable not found", "not_found");
  if (!hasCategoryPermission(user, payable.category.code, "edit")) {
    throw new ApiError(403, `You do not have permission to edit ${payable.category.name} expenses`, "forbidden");
  }
  assertPayableAccess(user, payable);
  if (payable.cancelledAt) throw new ApiError(409, "Cancelled payables cannot be edited", "cancelled");
  if (payable.verifiedCents > 0) {
    throw new ApiError(409, "Bank-verified payables cannot be silently edited. Use an adjustment.", "verified");
  }
  if (patch.dueDate && Number.isNaN(patch.dueDate.getTime())) throw new ApiError(400, "Due date is invalid", "invalid_date");
  if (patch.invoiceDate && Number.isNaN(patch.invoiceDate.getTime())) throw new ApiError(400, "Invoice date is invalid", "invalid_date");
  if (
    (patch.billingYear !== undefined && (!Number.isInteger(patch.billingYear) || patch.billingYear < 2000 || patch.billingYear > 2100)) ||
    (patch.billingMonth !== undefined && (!Number.isInteger(patch.billingMonth) || patch.billingMonth < 1 || patch.billingMonth > 12))
  ) throw new ApiError(400, "Billing period is invalid", "invalid_period");
  if (patch.amountCents !== undefined && (!Number.isSafeInteger(patch.amountCents) || patch.amountCents <= 0 || patch.amountCents > MAX_AMOUNT_CENTS)) {
    throw new ApiError(400, "Amount must be a supported positive whole-cent amount", "invalid_amount");
  }
  if (patch.vendorId) {
    const vendor = await prisma.vendor.findFirst({ where: { id: patch.vendorId, companyId: payable.companyId, active: true } });
    if (!vendor) throw new ApiError(400, "Vendor is missing, inactive, or belongs to another company", "invalid_vendor");
  }
  if (!payable.hasAmount && (patch.amountCents === undefined || patch.amountCents === null)) {
    // still allow metadata edits
  }
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`payment-payable:${payableId}`})) IS NOT NULL AS locked`;
    const current = await tx.payable.findUnique({ where: { id: payableId } });
    if (!current) throw new ApiError(404, "Payable not found", "not_found");
    assertPayableAccess(user, current);
    if (current.cancelledAt) throw new ApiError(409, "Cancelled payables cannot be edited", "cancelled");
    if (current.verifiedCents > 0) {
      throw new ApiError(409, "Bank-verified payables cannot be silently edited. Use an adjustment.", "verified");
    }

    const billingYear = patch.billingYear ?? current.billingYear;
    const billingMonth = patch.billingMonth ?? current.billingMonth;
    if (billingYear !== current.billingYear || billingMonth !== current.billingMonth) {
      await assertRentPeriodAvailable(tx, {
        storeId: current.storeId,
        categoryId: current.categoryId,
        billingYear,
        billingMonth,
        excludePayableId: current.id,
      });
      if (current.recurringTemplateId) {
        const duplicateRecurring = await tx.payable.findFirst({
          where: {
            recurringTemplateId: current.recurringTemplateId,
            billingYear,
            billingMonth,
            id: { not: current.id },
          },
          select: { id: true },
        });
        if (duplicateRecurring) throw new ApiError(409, "A bill from this recurring template already exists for that period", "duplicate_period");
      }
    }

    const data: Prisma.PayableUpdateInput = {
      description: patch.description ?? current.description,
      billingYear,
      billingMonth,
      dueDate: patch.dueDate ?? current.dueDate,
      invoiceNumber: patch.invoiceNumber === undefined ? current.invoiceNumber : patch.invoiceNumber,
      invoiceDate: patch.invoiceDate === undefined ? current.invoiceDate : patch.invoiceDate,
      adjustmentCents: current.adjustmentCents,
      hasAmount: current.hasAmount,
      version: { increment: 1 },
    };
    if (patch.amountCents !== undefined) {
      if (patch.amountCents <= 0) throw new ApiError(400, "Amount must be greater than zero", "invalid_amount");
      if (current.paidCents > 0) {
        // Changing the obligation after a payment was recorded must be an adjustment.
        const delta = patch.amountCents - current.totalAmountCents;
        const nextAdjustment = current.adjustmentCents + delta;
        if (!Number.isSafeInteger(nextAdjustment) || Math.abs(nextAdjustment) > MAX_AMOUNT_CENTS) {
          throw new ApiError(409, "The adjusted amount is outside the supported range", "invalid_amount");
        }
        data.adjustmentCents = nextAdjustment;
      } else {
        data.originalAmountCents = patch.amountCents;
        data.adjustmentCents = 0;
      }
      data.hasAmount = true;
    }
    if (patch.vendorId !== undefined) data.vendor = patch.vendorId ? { connect: { id: patch.vendorId } } : { disconnect: true };
    if (patch.notes !== undefined) data.notes = patch.notes;

    await tx.payable.update({ where: { id: payableId }, data });
    const updated = await recalcPayable(tx, payableId);
    await writeAudit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "PAYABLE_UPDATED",
        entityType: "Payable",
        entityId: payableId,
        before: current,
        after: updated,
        reason,
      },
      tx,
    );
    return updated;
  });
}

async function assertRentPeriodAvailable(
  tx: Prisma.TransactionClient,
  input: { storeId: string; categoryId: string; billingYear: number; billingMonth: number; excludePayableId?: string },
  duplicateMode: "throw" | "skip" = "throw",
): Promise<boolean> {
  const category = await tx.expenseCategory.findUnique({ where: { id: input.categoryId }, select: { code: true } });
  if (category?.code !== "RENT") return true;

  const lockKey = `rent-payable:${input.storeId}:${input.billingYear}:${input.billingMonth}`;
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})) IS NOT NULL AS locked`;

  const duplicate = await tx.payable.findFirst({
    where: {
      storeId: input.storeId,
      categoryId: input.categoryId,
      billingYear: input.billingYear,
      billingMonth: input.billingMonth,
      cancelledAt: null,
      ...(input.excludePayableId ? { id: { not: input.excludePayableId } } : {}),
    },
    select: { id: true },
  });
  if (duplicate) {
    if (duplicateMode === "skip") return false;
    throw new ApiError(409, "A rent bill already exists for this store and billing period", "duplicate_rent");
  }
  return true;
}

/** Enter the actual amount for a variable / awaiting-amount obligation. */
export async function setVariableAmount(
  user: AuthUser,
  payableId: string,
  amountCents: number,
  meta: { dueDate?: Date; invoiceNumber?: string | null; notes?: string | null } = {},
) {
  if (!hasPermission(user, PERMISSIONS.PAYABLE_EDIT)) throw new ApiError(403, "You do not have permission to edit payables", "forbidden");
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > MAX_AMOUNT_CENTS) throw new ApiError(400, "Amount must be a supported positive whole-cent amount", "invalid_amount");
  if (meta.dueDate && Number.isNaN(meta.dueDate.getTime())) throw new ApiError(400, "Due date is invalid", "invalid_date");
  const payable = await prisma.payable.findUnique({ where: { id: payableId } });
  if (!payable) throw new ApiError(404, "Payable not found", "not_found");
  assertPayableAccess(user, payable);
  if (payable.cancelledAt) throw new ApiError(409, "Payable is cancelled", "cancelled");

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`payment-payable:${payableId}`})) IS NOT NULL AS locked`;
    const current = await tx.payable.findUnique({ where: { id: payableId } });
    if (!current) throw new ApiError(404, "Payable not found", "not_found");
    assertPayableAccess(user, current);
    if (current.cancelledAt) throw new ApiError(409, "Payable is cancelled", "cancelled");
    if (current.paidCents > 0) throw new ApiError(409, "Reverse recorded payments before changing this amount", "paid");
    if (current.verifiedCents > 0) throw new ApiError(409, "Reverse bank reconciliation before changing this amount", "verified");
    await tx.payable.update({
      where: { id: payableId },
      data: {
        originalAmountCents: amountCents,
        totalAmountCents: amountCents,
        hasAmount: true,
        dueDate: meta.dueDate ?? current.dueDate,
        invoiceNumber: meta.invoiceNumber ?? current.invoiceNumber,
        version: { increment: 1 },
      },
    });
    const updated = await recalcPayable(tx, payableId);
    await writeAudit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "PAYABLE_AMOUNT_ENTERED",
        entityType: "Payable",
        entityId: payableId,
        before: current,
        after: updated,
        reason: meta.notes ?? "Variable amount entered",
      },
      tx,
    );
    return updated;
  });
}

export async function applyAdjustment(
  user: AuthUser,
  payableId: string,
  amountCents: number,
  reason: string,
) {
  if (!hasPermission(user, PERMISSIONS.PAYABLE_EDIT)) throw new ApiError(403, "You do not have permission to adjust payables", "forbidden");
  if (!reason.trim()) throw new ApiError(400, "A reason is required for an adjustment", "invalid");
  if (!Number.isSafeInteger(amountCents) || amountCents === 0 || Math.abs(amountCents) > MAX_AMOUNT_CENTS) throw new ApiError(400, "Adjustment must be a supported non-zero whole-cent amount", "invalid_amount");
  const payable = await prisma.payable.findUnique({ where: { id: payableId } });
  if (!payable) throw new ApiError(404, "Payable not found", "not_found");
  assertPayableAccess(user, payable);
  if (payable.cancelledAt) throw new ApiError(409, "Payable is cancelled", "cancelled");
  if (payable.originalAmountCents + payable.adjustmentCents + amountCents <= 0 || payable.originalAmountCents + payable.adjustmentCents + amountCents > MAX_AMOUNT_CENTS) {
    throw new ApiError(409, "Adjustment would put the payable outside the supported amount range", "invalid_amount");
  }
  if (payable.verifiedCents > 0) {
    throw new ApiError(409, "Cannot adjust a bank-verified payable without reversing reconciliation", "verified");
  }

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`payment-payable:${payableId}`})) IS NOT NULL AS locked`;
    const current = await tx.payable.findUnique({ where: { id: payableId } });
    if (!current) throw new ApiError(404, "Payable not found", "not_found");
    assertPayableAccess(user, current);
    if (current.cancelledAt) throw new ApiError(409, "Payable is cancelled", "cancelled");
    const nextTotal = current.originalAmountCents + current.adjustmentCents + amountCents;
    if (!Number.isSafeInteger(nextTotal) || nextTotal <= 0 || nextTotal > MAX_AMOUNT_CENTS) {
      throw new ApiError(409, "Adjustment would put the payable outside the supported amount range", "invalid_amount");
    }
    if (current.verifiedCents > 0) {
      throw new ApiError(409, "Cannot adjust a bank-verified payable without reversing reconciliation", "verified");
    }
    await tx.payableAdjustment.create({
      data: { payableId, amountCents, reason, createdById: user.id },
    });
    await tx.payable.update({
      where: { id: payableId },
      data: {
        adjustmentCents: { increment: amountCents },
        totalAmountCents: { increment: amountCents },
        hasAmount: true,
        version: { increment: 1 },
      },
    });
    const updated = await recalcPayable(tx, payableId);
    await writeAudit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "PAYABLE_ADJUSTED",
        entityType: "Payable",
        entityId: payableId,
        before: current,
        after: updated,
        reason,
      },
      tx,
    );
    return updated;
  });
}

export async function cancelPayable(user: AuthUser, payableId: string, reason: string) {
  if (!hasPermission(user, PERMISSIONS.PAYABLE_CANCEL)) throw new ApiError(403, "You do not have permission to cancel payables", "forbidden");
  if (!reason.trim()) throw new ApiError(400, "A cancellation reason is required", "invalid");
  const payable = await prisma.payable.findUnique({ where: { id: payableId } });
  if (!payable) throw new ApiError(404, "Payable not found", "not_found");
  assertPayableAccess(user, payable);
  if (payable.verifiedCents > 0) {
    throw new ApiError(409, "Reverse bank reconciliation before cancelling", "verified");
  }
  if (payable.paidCents > 0) {
    throw new ApiError(409, "Reverse recorded payments before cancelling", "paid");
  }

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`payment-payable:${payableId}`})) IS NOT NULL AS locked`;
    const current = await tx.payable.findUnique({ where: { id: payableId } });
    if (!current) throw new ApiError(404, "Payable not found", "not_found");
    assertPayableAccess(user, current);
    if (current.verifiedCents > 0) {
      throw new ApiError(409, "Reverse bank reconciliation before cancelling", "verified");
    }
    if (current.paidCents > 0) {
      throw new ApiError(409, "Reverse recorded payments before cancelling", "paid");
    }
    const updated = await tx.payable.update({
      where: { id: payableId },
      data: {
        cancelledAt: new Date(),
        cancelReason: reason,
        obligationStatus: "CANCELLED",
        paymentStatus: "UNPAID",
        version: { increment: 1 },
      },
    });
    await writeAudit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "PAYABLE_CANCELLED",
        entityType: "Payable",
        entityId: payableId,
        before: current,
        after: updated,
        reason,
      },
      tx,
    );
    return updated;
  });
}

/**
 * Remove an expense only when it has no payment or reconciliation history.
 * Payments remain reversible ledger records, and linked expenses remain
 * cancellable, so this operation cannot erase financial history.
 */
export async function deletePayable(user: AuthUser, payableId: string, reason: string) {
  if (!hasPermission(user, PERMISSIONS.PAYABLE_DELETE)) throw new ApiError(403, "You do not have permission to delete payables", "forbidden");
  if (reason.trim().length < 3) throw new ApiError(400, "A deletion reason is required", "invalid");

  const payable = await prisma.payable.findUnique({ where: { id: payableId } });
  if (!payable) throw new ApiError(404, "Payable not found", "not_found");
  assertPayableAccess(user, payable);

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`payment-payable:${payableId}`})) IS NOT NULL AS locked`;
    const current = await tx.payable.findUnique({ where: { id: payableId } });
    if (!current) throw new ApiError(404, "Payable not found", "not_found");
    assertPayableAccess(user, current);

    const [paymentAllocations, reconciliationAllocations, reconciliationMatches] = await Promise.all([
      tx.paymentAllocation.count({ where: { payableId } }),
      tx.reconciliationAllocation.count({ where: { payableId } }),
      tx.reconciliationMatch.count({ where: { payableId } }),
    ]);
    if (paymentAllocations || reconciliationAllocations || reconciliationMatches) {
      throw new ApiError(409, "This expense has payment or bank-matching history. Reverse or cancel it instead of deleting it.", "linked_history");
    }
    if (current.salaryRecordId || current.splitSalaryRecordId) {
      throw new ApiError(409, "Salary-linked expenses must be managed from Salaries", "salary_linked");
    }
    if (current.recurringTemplateId) {
      throw new ApiError(409, "Recurring expenses must be managed from Schedules", "recurring_linked");
    }

    await tx.payable.delete({ where: { id: payableId } });
    await writeAudit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "PAYABLE_DELETED",
        entityType: "Payable",
        entityId: payableId,
        before: current,
        reason,
      },
      tx,
    );
    return { id: payableId };
  });
}

export interface GenerateResult {
  created: number;
  skippedExisting: number;
  skippedInactive: number;
  templatesProcessed: number;
  payables: { id: string; storeCode: string; category: string; amountCents: number; awaitingAmount: boolean }[];
}

function occursInPeriod(
  frequency: "MONTHLY" | "QUARTERLY" | "SEMI_ANNUAL" | "ANNUAL" | "WEEKLY",
  startDate: Date,
  year: number,
  month: number,
): boolean {
  if (frequency === "MONTHLY" || frequency === "WEEKLY") return true;
  const start = periodStart(year, month);
  if (start < new Date(startDate.getFullYear(), startDate.getMonth(), 1)) return false;
  const monthsSince = (year - startDate.getFullYear()) * 12 + (month - startDate.getMonth());
  if (frequency === "QUARTERLY") return monthsSince % 3 === 0;
  if (frequency === "SEMI_ANNUAL") return monthsSince % 6 === 0;
  if (frequency === "ANNUAL") return monthsSince % 12 === 0;
  return false;
}

/**
 * Idempotently generate payables for a billing period.
 * Template-level uniqueness and the rent-period lock prevent duplicate bills
 * when concurrent requests generate the same period.
 */
export async function generateRecurringPayables(
  user: AuthUser,
  options: {
    year: number;
    month: number;
    companyId?: string;
    storeId?: string;
    templateId?: string;
    dryRun?: boolean;
  },
): Promise<GenerateResult> {
  const { year, month } = options;
  if (!options.companyId) throw new ApiError(400, "companyId is required", "invalid");
  assertCompanyAccess(user, options.companyId);
  if (options.storeId && !canAccessStore(user, options.storeId)) {
    throw new ApiError(403, "You do not have access to this store", "store_forbidden");
  }
  if (month < 1 || month > 12) throw new ApiError(400, "Invalid month", "invalid_period");
  const pStart = periodStart(year, month);
  const pEnd = periodEnd(year, month);

  const storeScope = options.storeId
    ? options.storeId
    : user.roleKey === "STORE_MANAGER" || user.storeIds.length > 0
      ? { in: user.storeIds.length ? user.storeIds : ["__none__"] }
      : undefined;
  const templates = await prisma.recurringExpenseTemplate.findMany({
    where: {
      active: true,
      ...(options.templateId ? { id: options.templateId } : {}),
      companyId: options.companyId,
      ...(storeScope ? { storeId: storeScope } : {}),
      startDate: { lte: pEnd },
      OR: [{ endDate: null }, { endDate: { gte: pStart } }],
      store: {
        AND: [
          { OR: [{ status: "ACTIVE" }, { status: "CLOSED", closingDate: { gte: pStart } }] },
          { OR: [{ openingDate: { lte: pEnd } }, { openingDate: null, createdAt: { lte: pEnd } }] },
          { OR: [{ closingDate: null }, { closingDate: { gte: pStart } }] },
        ],
      },
    },
    include: { store: true, category: true, vendor: true },
  });

  let created = 0;
  let skippedExisting = 0;
  let skippedInactive = 0;
  const payables: GenerateResult["payables"] = [];

  for (const template of templates) {
    if (!occursInPeriod(template.frequency, template.startDate, year, month)) {
      skippedInactive += 1;
      continue;
    }
    const existing = await prisma.payable.findFirst({
      where: { recurringTemplateId: template.id, billingYear: year, billingMonth: month },
    });
    if (existing) {
      skippedExisting += 1;
      continue;
    }
    if (template.category.code === "RENT") {
      const existingRent = await prisma.payable.findFirst({
        where: {
          storeId: template.storeId,
          categoryId: template.categoryId,
          billingYear: year,
          billingMonth: month,
          cancelledAt: null,
        },
        select: { id: true },
      });
      if (existingRent) {
        skippedExisting += 1;
        continue;
      }
    }
    if (options.dryRun) {
      created += 1;
      payables.push({
        id: "dry-run",
        storeCode: template.store.code,
        category: template.category.name,
        amountCents: template.expenseType === "FIXED" ? template.defaultAmountCents ?? 0 : 0,
        awaitingAmount: template.expenseType === "VARIABLE",
      });
      continue;
    }

    const isVariable = template.expenseType === "VARIABLE";
    const amount = isVariable ? 0 : template.defaultAmountCents ?? 0;
    if (!isVariable && amount <= 0) {
      // A fixed template without an amount cannot create a valid obligation.
      skippedInactive += 1;
      continue;
    }

    try {
      const payable = await prisma.$transaction(async (tx) => {
        const available = await assertRentPeriodAvailable(tx, {
          storeId: template.storeId,
          categoryId: template.categoryId,
          billingYear: year,
          billingMonth: month,
        }, "skip");
        if (!available) return null;
        const p = await tx.payable.create({
          data: {
            companyId: template.companyId,
            storeId: template.storeId,
            categoryId: template.categoryId,
            vendorId: template.vendorId,
            recurringTemplateId: template.id,
            source: "RECURRING",
            billingYear: year,
            billingMonth: month,
            dueDate: dueDateFor(year, month, template.dueDay),
            description: `${template.category.name} - ${template.store.name} - ${periodLabel(year, month)}`,
            originalAmountCents: amount,
            totalAmountCents: amount,
            hasAmount: !isVariable,
            createdById: user.id,
            obligationStatus: isVariable ? "AWAITING_AMOUNT" : "UPCOMING",
          },
        });
        await tx.recurringExpenseTemplate.update({
          where: { id: template.id },
          data: { lastGeneratedYear: year, lastGeneratedMonth: month },
        });
        return p;
      });
      if (!payable) {
        skippedExisting += 1;
        continue;
      }
      created += 1;
      payables.push({
        id: payable.id,
        storeCode: template.store.code,
        category: template.category.name,
        amountCents: amount,
        awaitingAmount: isVariable,
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        skippedExisting += 1;
        continue;
      }
      throw e;
    }
  }

  if (!options.dryRun && created > 0) {
    await writeAudit({
      userId: user.id,
      userEmail: user.email,
      action: "RECURRING_GENERATED",
      entityType: "Payable",
      entityId: null,
      after: { year, month, created, skippedExisting, skippedInactive, companyId: options.companyId ?? null },
    });
  }

  return { created, skippedExisting, skippedInactive, templatesProcessed: templates.length, payables };
}

export function outstandingCents(p: { totalAmountCents: number; paidCents: number }): number {
  return Math.max(0, p.totalAmountCents - p.paidCents);
}

export function awaitingClearanceCents(p: {
  totalAmountCents: number;
  paidCents: number;
  verifiedCents: number;
  cashVerifiedCents?: number;
}): number {
  const verified = p.verifiedCents + (p.cashVerifiedCents ?? 0);
  return Math.max(0, Math.min(p.paidCents, p.totalAmountCents) - verified);
}
