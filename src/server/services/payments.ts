import type { Prisma } from "@prisma/client";
import { randomBytes } from "crypto";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import { hasPermission, canAccessStore, type AuthUser } from "@/lib/auth/access";
import { getBooleanSetting } from "@/lib/settings";
import { PERMISSIONS } from "@/lib/constants";
import { allocateProportionally, MAX_AMOUNT_CENTS, sumCents } from "@/lib/money";
import { outstandingCents, recalcPayable } from "@/server/services/payables";
import { assertBankAccountAccess, assertCompanyAccess, assertStoreAccess } from "@/server/access";

interface PaymentAllocationInput {
  payableId: string;
  amountCents: number;
}

export interface RecordPaymentInput {
  payableIds: string[];
  allocations?: PaymentAllocationInput[];
  amountCents?: number;
  paymentDate: Date;
  method: "CHECK" | "ACH" | "ZELLE" | "CREDIT_CARD" | "DEBIT_CARD" | "WIRE" | "CASH" | "ONLINE" | "OTHER";
  bankAccountId?: string | null;
  checkNumber?: string | null;
  achReference?: string | null;
  transactionRef?: string | null;
  memo?: string | null;
  allowOverpayment?: boolean;
  overrideDuplicate?: boolean;
}

function reference(): string {
  const now = new Date();
  const period = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}`;
  return `PMT-${period}-${randomBytes(4).toString("hex").toUpperCase()}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export async function recordPayment(user: AuthUser, input: RecordPaymentInput, transaction?: Prisma.TransactionClient) {
  if (!hasPermission(user, PERMISSIONS.PAYMENT_CREATE)) {
    throw new ApiError(403, "You do not have permission to record payments", "forbidden");
  }
  const bankAccountId = input.method === "CASH" ? null : input.bankAccountId ?? null;
  if (!(input.paymentDate instanceof Date) || Number.isNaN(input.paymentDate.getTime())) {
    throw new ApiError(400, "Payment date is invalid", "invalid_date");
  }
  if (input.allowOverpayment !== undefined && typeof input.allowOverpayment !== "boolean") {
    throw new ApiError(400, "allowOverpayment must be a boolean", "invalid");
  }
  if (input.overrideDuplicate !== undefined && typeof input.overrideDuplicate !== "boolean") {
    throw new ApiError(400, "overrideDuplicate must be a boolean", "invalid");
  }
  if (!Array.isArray(input.payableIds) || input.payableIds.length > 100 || input.payableIds.some((id) => typeof id !== "string" || !id.trim())) {
    throw new ApiError(400, "Select between 1 and 100 valid payables", "invalid");
  }
  if (input.payableIds.length === 0) throw new ApiError(400, "Select at least one payable", "invalid");
  if (new Set(input.payableIds).size !== input.payableIds.length) {
    throw new ApiError(400, "A payable can only appear once in a payment", "duplicate_allocation");
  }
  if ((input.allowOverpayment || input.overrideDuplicate) && !hasPermission(user, PERMISSIONS.PAYMENT_APPROVE)) {
    throw new ApiError(403, "A payment approver must authorize this override", "forbidden");
  }
  const db = transaction ?? prisma;
  const payables = await db.payable.findMany({
    where: { id: { in: input.payableIds } },
    include: { store: true, salaryRecord: true },
  });
  if (payables.length !== input.payableIds.length) {
    throw new ApiError(404, "One or more payables were not found", "not_found");
  }
  for (const p of payables) {
    if (!canAccessStore(user, p.storeId)) {
      throw new ApiError(403, "You do not have access to one of the selected stores", "store_forbidden");
    }
    if (p.cancelledAt) throw new ApiError(409, `Payable ${p.id} is cancelled`, "cancelled");
    if (!p.hasAmount) throw new ApiError(409, "Enter the variable amount before recording a payment", "awaiting_amount");
  }
  const companyIds = [...new Set(payables.map((p) => p.companyId))];
  if (companyIds.length > 1) throw new ApiError(400, "A payment cannot span multiple companies", "invalid");
  assertCompanyAccess(user, companyIds[0]);
  if (bankAccountId) {
    const account = await db.bankAccount.findUnique({ where: { id: bankAccountId } });
    if (!account) throw new ApiError(404, "Bank account not found", "not_found");
    if (account.companyId !== companyIds[0]) throw new ApiError(400, "Bank account belongs to a different company", "wrong_company");
    assertBankAccountAccess(user, account);
    if (!account.active) throw new ApiError(409, "Choose an active bank account", "inactive_account");
    const salaryOnly = payables.every((payable) => payable.source === "SALARY");
    if (!salaryOnly && account.storeId && payables.some((payable) => payable.storeId !== account.storeId)) {
      throw new ApiError(400, "Choose a bank account assigned to these bills or a shared account", "wrong_store_account");
    }
  }
  if (input.transactionRef) {
    const duplicateReference = await db.payment.findFirst({
      where: {
        companyId: companyIds[0],
        bankAccountId,
        transactionRef: input.transactionRef,
        state: { notIn: ["REVERSED", "FAILED"] },
      },
      select: { id: true, reference: true },
    });
    if (duplicateReference) {
      throw new ApiError(409, `This bank transaction reference is already recorded (${duplicateReference.reference})`, "duplicate_transaction_ref");
    }
  }

  // Build exact allocation amounts.
  let allocations: PaymentAllocationInput[];
  if (input.allocations !== undefined && !Array.isArray(input.allocations)) {
    throw new ApiError(400, "Allocations must be an array", "invalid");
  }
  if (input.allocations && input.allocations.length > 0) {
    if (input.allocations.length > 100 || input.allocations.some((a) =>
      !a || typeof a.payableId !== "string" || !a.payableId.trim() ||
      !Number.isSafeInteger(a.amountCents) || a.amountCents <= 0 || a.amountCents > MAX_AMOUNT_CENTS
    )) {
      throw new ApiError(400, "Each payment allocation must reference a payable and contain a supported positive whole-cent amount", "invalid_allocation");
    }
    allocations = input.allocations;
  } else {
    const total =
      input.amountCents ??
      sumCents(payables.map((p) => outstandingCents(p)));
    if (payables.length === 1) {
      allocations = [{ payableId: payables[0].id, amountCents: total }];
    } else {
      const parts = allocateProportionally(
        total,
        payables.map((p) => outstandingCents(p)),
      );
      allocations = payables.map((p, i) => ({ payableId: p.id, amountCents: parts[i] }));
    }
  }

  if (allocations.length === 0) throw new ApiError(400, "Payment amount must be greater than zero", "invalid_amount");
  if (new Set(allocations.map((a) => a.payableId)).size !== allocations.length) {
    throw new ApiError(400, "A payable can only have one allocation per payment", "duplicate_allocation");
  }
  if (allocations.some((a) => !Number.isSafeInteger(a.amountCents) || a.amountCents <= 0)) {
    throw new ApiError(400, "Each allocation must be a positive amount", "invalid_amount");
  }
  const amountCents = sumCents(allocations.map((a) => a.amountCents));
  if (amountCents > MAX_AMOUNT_CENTS) {
    throw new ApiError(400, "Payment exceeds the maximum supported amount", "invalid_amount");
  }
  if (input.amountCents !== undefined && input.amountCents !== amountCents) {
    throw new ApiError(400, "Allocations must sum to the payment amount", "allocation_mismatch");
  }

  const payableMap = new Map(payables.map((p) => [p.id, p]));
  for (const allocation of allocations) {
    const payable = payableMap.get(allocation.payableId);
    if (!payable) throw new ApiError(400, "Allocation references an unknown payable", "invalid");
    const outstanding = outstandingCents(payable);
    if (allocation.amountCents > outstanding && !input.allowOverpayment) {
      throw new ApiError(
        409,
        `Allocation of ${allocation.amountCents} exceeds the outstanding balance of ${outstanding} for ${payable.description}. Enable overpayment override to continue.`,
        "overpayment",
        { payableId: payable.id, outstanding, attempted: allocation.amountCents },
      );
    }
  }

  // Accidental duplicate protection.
  if (!input.overrideDuplicate) {
    const dayStart = new Date(input.paymentDate);
    dayStart.setHours(0, 0, 0, 0);
    const dayEnd = new Date(dayStart.getTime() + DAY_MS);
    const candidates = await db.payment.findMany({
      where: {
        companyId: companyIds[0],
        amountCents,
        paymentDate: { gte: dayStart, lt: dayEnd },
        method: input.method,
        state: { notIn: ["REVERSED", "FAILED"] },
        ...(input.checkNumber ? { checkNumber: input.checkNumber } : {}),
      },
      include: { allocations: true },
    });
    const allocationSet = allocations.map((a) => a.payableId).sort().join(",");
    const duplicate = candidates.find(
      (c) => c.allocations.map((a) => a.payableId).sort().join(",") === allocationSet,
    );
    if (duplicate) {
      throw new ApiError(
        409,
        `A payment of the same amount was already recorded for these payables on this date (${duplicate.reference}). Confirm the override if this is genuinely a second payment.`,
        "duplicate_payment",
        { existingPaymentId: duplicate.id, reference: duplicate.reference },
      );
    }
  }

  const vendorId = payables.length === 1 ? payables[0].vendorId : null;
  const employeeId = payables.length === 1 ? payables[0].employeeId : null;
  const payeeType = employeeId ? "EMPLOYEE" : vendorId ? "VENDOR" : "OTHER";
  const approvalsRequired = await getBooleanSetting("approvals.paymentsRequired");
  const canApprove = hasPermission(user, PERMISSIONS.PAYMENT_APPROVE);
  const approvalStatus = approvalsRequired && !canApprove ? "PENDING" : "NOT_REQUIRED";

  const save = async (tx: Prisma.TransactionClient) => {
    const payableIdsToLock = [...new Set(allocations.map((allocation) => allocation.payableId))].sort();
    for (const payableId of payableIdsToLock) {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`payment-payable:${payableId}`})) IS NOT NULL AS locked`;
    }
    const freshPayables = await tx.payable.findMany({
      where: { id: { in: payableIdsToLock } },
      include: { store: true },
    });
    if (freshPayables.length !== payableIdsToLock.length) {
      throw new ApiError(404, "One or more payables were not found", "not_found");
    }
    for (const payable of freshPayables) {
      if (payable.companyId !== companyIds[0]) throw new ApiError(400, "Payment payables belong to different companies", "wrong_company");
      assertStoreAccess(user, payable.storeId);
      if (payable.cancelledAt) throw new ApiError(409, `Payable ${payable.id} is cancelled`, "cancelled");
      if (!payable.hasAmount) throw new ApiError(409, "Enter the variable amount before recording a payment", "awaiting_amount");
      const allocation = allocations.find((item) => item.payableId === payable.id)!;
      const outstanding = outstandingCents(payable);
      if (allocation.amountCents > outstanding && !input.allowOverpayment) {
        throw new ApiError(409, `Payment exceeds the current outstanding balance of ${outstanding}`, "overpayment");
      }
    }

    if (!input.overrideDuplicate) {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`payment-duplicate:${companyIds[0]}:${input.paymentDate.toISOString().slice(0, 10)}:${input.method}:${amountCents}`})) IS NOT NULL AS locked`;
      const dayStart = new Date(input.paymentDate);
      dayStart.setHours(0, 0, 0, 0);
      const dayEnd = new Date(dayStart.getTime() + DAY_MS);
      const candidates = await tx.payment.findMany({
        where: {
          companyId: companyIds[0],
          amountCents,
          paymentDate: { gte: dayStart, lt: dayEnd },
          method: input.method,
          state: { notIn: ["REVERSED", "FAILED"] },
          ...(input.checkNumber ? { checkNumber: input.checkNumber } : {}),
        },
        include: { allocations: true },
      });
      const allocationSet = allocations.map((a) => a.payableId).sort().join(",");
      const duplicate = candidates.find((candidate) => candidate.allocations.map((a) => a.payableId).sort().join(",") === allocationSet);
      if (duplicate) {
        throw new ApiError(409, `A matching payment already exists (${duplicate.reference})`, "duplicate_payment", {
          existingPaymentId: duplicate.id,
          reference: duplicate.reference,
        });
      }
    }
    if (input.transactionRef) {
      const transactionLock = `payment-transaction-ref:${companyIds[0]}:${bankAccountId ?? "none"}:${input.transactionRef}`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${transactionLock})) IS NOT NULL AS locked`;
      const duplicateReference = await tx.payment.findFirst({
        where: {
          companyId: companyIds[0],
          bankAccountId,
          transactionRef: input.transactionRef,
          state: { notIn: ["REVERSED", "FAILED"] },
        },
        select: { id: true, reference: true },
      });
      if (duplicateReference) {
        throw new ApiError(409, `This bank transaction reference is already recorded (${duplicateReference.reference})`, "duplicate_transaction_ref");
      }
    }

    const payment = await tx.payment.create({
      data: {
        reference: reference(),
        companyId: companyIds[0],
        payeeType,
        vendorId,
        employeeId,
        bankAccountId,
        method: input.method,
        paymentDate: input.paymentDate,
        amountCents,
        checkNumber: input.checkNumber ?? null,
        achReference: input.achReference ?? null,
        transactionRef: input.transactionRef ?? null,
        memo: input.memo ?? null,
        approvalStatus,
        recordedById: user.id,
        allocations: {
          create: allocations.map((a) => ({ payableId: a.payableId, amountCents: a.amountCents })),
        },
      },
      include: { allocations: true },
    });

    for (const payableId of new Set(allocations.map((a) => a.payableId))) {
      await recalcPayable(tx, payableId);
    }

    await writeAudit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "PAYMENT_RECORDED",
        entityType: "Payment",
        entityId: payment.id,
        after: payment,
        reason: input.memo ?? null,
      },
      tx,
    );
    return payment;
  };
  return transaction ? save(transaction) : prisma.$transaction(save);
}

export async function approvePayment(user: AuthUser, paymentId: string, note?: string) {
  if (!hasPermission(user, PERMISSIONS.PAYMENT_APPROVE)) {
    throw new ApiError(403, "You do not have permission to approve payments", "forbidden");
  }
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: { allocations: { include: { payable: { select: { storeId: true } } } } },
  });
  if (!payment) throw new ApiError(404, "Payment not found", "not_found");
  assertCompanyAccess(user, payment.companyId);
  payment.allocations.forEach((allocation) => assertStoreAccess(user, allocation.payable.storeId));
  if (payment.state === "REVERSED") throw new ApiError(409, "Reversed payments cannot be approved", "reversed");
  if (payment.approvalStatus === "APPROVED") return payment;

  const separation = await getBooleanSetting("security.separationOfDuties");
  if (separation && payment.recordedById === user.id && user.roleKey !== "SUPER_ADMIN") {
    throw new ApiError(403, "Separation of duties: a different user must approve this payment", "separation_of_duties");
  }

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`payment-state:${paymentId}`})) IS NOT NULL AS locked`;
    const fresh = await tx.payment.findUnique({
      where: { id: paymentId },
      include: { allocations: { include: { payable: { select: { storeId: true, companyId: true } } } } },
    });
    if (!fresh) throw new ApiError(404, "Payment not found", "not_found");
    if (fresh.state === "REVERSED") throw new ApiError(409, "Reversed payments cannot be approved", "reversed");
    if (fresh.approvalStatus === "APPROVED") return fresh;
    const updated = await tx.payment.update({
      where: { id: paymentId },
      data: { approvalStatus: "APPROVED", approvedById: user.id, approvedAt: new Date(), state: "APPROVED" },
    });
    await writeAudit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "PAYMENT_APPROVED",
        entityType: "Payment",
        entityId: paymentId,
        before: fresh,
        after: updated,
        reason: note,
      },
      tx,
    );
    return updated;
  });
}

/**
 * Reverse a recorded payment (returned check, failed ACH, keying error).
 * Any confirmed bank matches are reversed first so verified amounts are
 * never left attached to a reversed payment.
 */
export async function reversePayment(user: AuthUser, paymentId: string, reason: string) {
  if (!hasPermission(user, PERMISSIONS.PAYMENT_REVERSE)) {
    throw new ApiError(403, "You do not have permission to reverse payments", "forbidden");
  }
  if (!reason.trim()) throw new ApiError(400, "A reversal reason is required", "invalid");
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: {
      allocations: { include: { payable: { select: { storeId: true } } } },
      reconciliations: true,
    },
  });
  if (!payment) throw new ApiError(404, "Payment not found", "not_found");
  assertCompanyAccess(user, payment.companyId);
  payment.allocations.forEach((allocation) => assertStoreAccess(user, allocation.payable.storeId));
  if (payment.state === "REVERSED") throw new ApiError(409, "Payment is already reversed", "reversed");

  return prisma.$transaction(async (tx) => {
    const locks = [
      `payment-state:${paymentId}`,
      `reconcile-payment:${paymentId}`,
      ...payment.allocations.map((allocation) => `payment-payable:${allocation.payableId}`),
      ...payment.reconciliations.map((match) => `reconcile-bank-tx:${match.bankTransactionId}`),
    ].sort();
    for (const lock of locks) await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lock})) IS NOT NULL AS locked`;
    const fresh = await tx.payment.findUnique({
      where: { id: paymentId },
      include: { allocations: { include: { payable: { select: { storeId: true, companyId: true } } } }, reconciliations: true },
    });
    if (!fresh) throw new ApiError(404, "Payment not found", "not_found");
    if (fresh.state === "REVERSED") throw new ApiError(409, "Payment is already reversed", "reversed");
    for (const allocation of fresh.allocations) {
      if (allocation.payable.companyId !== fresh.companyId) throw new ApiError(409, "Payment contains a payable from a different company", "wrong_company");
      assertStoreAccess(user, allocation.payable.storeId);
    }
    const confirmedMatches = fresh.reconciliations.filter((match) => match.status === "CONFIRMED");
    for (const match of confirmedMatches) {
      await tx.reconciliationMatch.update({
        where: { id: match.id },
        data: { status: "REVERSED", reversedAt: new Date(), reversalReason: reason },
      });
    }
    await tx.reconciliationMatch.updateMany({
      where: { paymentId, status: "SUGGESTED" },
      data: { status: "REJECTED" },
    });

    const transactionIds = [...new Set(confirmedMatches.map((match) => match.bankTransactionId))];
    for (const bankTransactionId of transactionIds) {
      const txRow = await tx.bankTransaction.findUnique({ where: { id: bankTransactionId } });
      if (!txRow) continue;
      const confirmedAgg = await tx.reconciliationAllocation.aggregate({
        where: { bankTransactionId, match: { status: "CONFIRMED" } },
        _sum: { amountCents: true },
      });
      const remaining = Math.min(txRow.debitCents, confirmedAgg._sum.amountCents ?? 0);
      await tx.bankTransaction.update({
        where: { id: bankTransactionId },
        data: { reconciledCents: remaining, status: remaining <= 0 ? "UNRECONCILED" : remaining >= txRow.debitCents ? "RECONCILED" : "PARTIALLY_RECONCILED" },
      });
    }

    const updated = await tx.payment.update({
      where: { id: paymentId },
      data: {
        state: "REVERSED",
        reversedAt: new Date(),
        reversalReason: reason,
        verifiedCents: 0,
        cashVerifiedCents: 0,
      },
    });
    for (const payableId of new Set(fresh.allocations.map((allocation) => allocation.payableId))) await recalcPayable(tx, payableId);
    await writeAudit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "PAYMENT_REVERSED",
        entityType: "Payment",
        entityId: paymentId,
        before: fresh,
        after: updated,
        reason,
      },
      tx,
    );
    return updated;
  });
}

/**
 * Delete an accidental, unconfirmed payment while keeping the action audited.
 * Once a payment has bank/cash evidence or reconciliation history, reversal is
 * the only safe path because deletion would destroy the matching trail.
 */
export async function deletePayment(user: AuthUser, paymentId: string, reason: string) {
  if (!hasPermission(user, PERMISSIONS.PAYMENT_DELETE)) {
    throw new ApiError(403, "You do not have permission to delete payments", "forbidden");
  }
  if (reason.trim().length < 3) throw new ApiError(400, "A deletion reason is required", "invalid");

  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: {
      allocations: { include: { payable: { select: { storeId: true, companyId: true } } } },
      reconciliations: { select: { id: true } },
      reconciliationAllocations: { select: { id: true } },
      exceptions: { select: { id: true } },
    },
  });
  if (!payment) throw new ApiError(404, "Payment not found", "not_found");
  assertCompanyAccess(user, payment.companyId);
  payment.allocations.forEach((allocation) => {
    assertStoreAccess(user, allocation.payable.storeId);
    if (allocation.payable.companyId !== payment.companyId) {
      throw new ApiError(409, "Payment contains an expense from a different company", "wrong_company");
    }
  });
  if (payment.state === "REVERSED" || payment.state === "FAILED") {
    throw new ApiError(409, "Reversed or failed payments stay in history; use the audit trail instead", "invalid_state");
  }
  if (payment.verifiedCents > 0 || payment.cashVerifiedCents > 0) {
    throw new ApiError(409, "Confirmed payments cannot be deleted; reverse them to preserve the evidence trail", "verified");
  }
  if (payment.reconciliations.length || payment.reconciliationAllocations.length || payment.exceptions.length) {
    throw new ApiError(409, "Payments with reconciliation history cannot be deleted; reverse them instead", "reconciled");
  }

  return prisma.$transaction(async (tx) => {
    const payableIds = [...new Set(payment.allocations.map((allocation) => allocation.payableId))].sort();
    const locks = [`payment-state:${paymentId}`, ...payableIds.map((id) => `payment-payable:${id}`)].sort();
    for (const lock of locks) await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lock})) IS NOT NULL AS locked`;

    const fresh = await tx.payment.findUnique({
      where: { id: paymentId },
      include: {
        allocations: { include: { payable: { select: { storeId: true, companyId: true } } } },
        reconciliations: { select: { id: true } },
        reconciliationAllocations: { select: { id: true } },
        exceptions: { select: { id: true } },
      },
    });
    if (!fresh) throw new ApiError(404, "Payment not found", "not_found");
    if (fresh.state === "REVERSED" || fresh.state === "FAILED") throw new ApiError(409, "This payment is no longer deletable", "invalid_state");
    if (fresh.verifiedCents > 0 || fresh.cashVerifiedCents > 0) throw new ApiError(409, "Confirmed payments cannot be deleted; reverse them instead", "verified");
    if (fresh.reconciliations.length || fresh.reconciliationAllocations.length || fresh.exceptions.length) {
      throw new ApiError(409, "Payments with reconciliation history cannot be deleted; reverse them instead", "reconciled");
    }

    const deleted = await tx.payment.delete({ where: { id: paymentId } });
    for (const payableId of new Set(fresh.allocations.map((allocation) => allocation.payableId))) {
      await recalcPayable(tx, payableId);
    }
    await writeAudit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "PAYMENT_DELETED",
        entityType: "Payment",
        entityId: paymentId,
        before: fresh,
        after: null,
        reason: reason.trim(),
      },
      tx,
    );
    return { id: deleted.id };
  });
}

/**
 * Cash evidence verification. This is deliberately separate from bank
 * verification and never sets bankStatus to RECONCILED.
 */
export async function verifyCashPayment(
  user: AuthUser,
  paymentId: string,
  evidenceNote: string,
  attachmentId?: string,
) {
  if (!hasPermission(user, PERMISSIONS.PAYMENT_APPROVE)) {
    throw new ApiError(403, "You do not have permission to verify cash payments", "forbidden");
  }
  if (!evidenceNote.trim()) throw new ApiError(400, "Evidence notes are required for cash verification", "invalid");
  return prisma.$transaction(async (tx) => {
    const initial = await tx.payment.findUnique({
      where: { id: paymentId },
      include: { allocations: { include: { payable: { select: { storeId: true } } } } },
    });
    if (!initial) throw new ApiError(404, "Payment not found", "not_found");
    const lockKeys = [
      `payment-state:${paymentId}`,
      ...initial.allocations.map((allocation) => `payment-payable:${allocation.payableId}`),
    ].sort();
    for (const lock of lockKeys) await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lock})) IS NOT NULL AS locked`;
    const payment = await tx.payment.findUnique({
      where: { id: paymentId },
      include: { allocations: { include: { payable: { select: { storeId: true } } } } },
    });

    if (!payment) throw new ApiError(404, "Payment not found", "not_found");
    assertCompanyAccess(user, payment.companyId);
    payment.allocations.forEach((allocation) => assertStoreAccess(user, allocation.payable.storeId));
    if (payment.method !== "CASH") throw new ApiError(400, "Only cash payments can be cash-evidence verified", "invalid_method");
    if (payment.state === "REVERSED") throw new ApiError(409, "Payment is reversed", "reversed");
    if (payment.cashVerifiedCents === payment.amountCents) return payment;
    if (payment.cashVerifiedCents !== 0) {
      throw new ApiError(409, "This cash payment has already been partially verified", "already_verified");
    }
    const separation = await getBooleanSetting("security.separationOfDuties");
    if (separation && payment.recordedById === user.id && user.roleKey !== "SUPER_ADMIN") {
      throw new ApiError(403, "Separation of duties: a different user must verify this payment", "separation_of_duties");
    }

    const claimed = await tx.payment.updateMany({
      where: { id: paymentId, state: { not: "REVERSED" }, cashVerifiedCents: 0 },
      data: {
        cashVerifiedCents: payment.amountCents,
        state: "APPROVED",
        approvalStatus: "APPROVED",
        approvedById: user.id,
        approvedAt: new Date(),
      },
    });
    if (claimed.count === 0) {
      const current = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
      if (current.state === "REVERSED") throw new ApiError(409, "Payment is reversed", "reversed");
      if (current.cashVerifiedCents === current.amountCents) return current;
      throw new ApiError(409, "This cash payment has already been verified", "already_verified");
    }

    for (const payableId of new Set(payment.allocations.map((allocation) => allocation.payableId))) await recalcPayable(tx, payableId);
    await writeAudit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "CASH_EVIDENCE_VERIFIED",
        entityType: "Payment",
        entityId: paymentId,
        before: payment,
        after: { cashVerifiedCents: payment.amountCents },
        reason: evidenceNote,
      },
      tx,
    );
    if (attachmentId) {
      const attachment = await tx.attachment.findUnique({ where: { id: attachmentId } });
      if (!attachment) throw new ApiError(404, "Cash evidence attachment not found", "not_found");
      const payableIds = payment.allocations.map((allocation) => allocation.payableId);
      const attachedToPayment = attachment.paymentId === paymentId || (attachment.entityType === "Payment" && attachment.entityId === paymentId);
      const attachedToPayable = Boolean(attachment.payableId && payableIds.includes(attachment.payableId));
      const unattached = !attachment.paymentId && !attachment.payableId && !attachment.recurringTemplateId;
      if (attachment.paymentId && attachment.paymentId !== paymentId) {
        throw new ApiError(409, "This attachment is already linked to a different payment", "attachment_in_use");
      }
      if (attachment.payableId && !attachedToPayable) {
        throw new ApiError(403, "This attachment belongs to a different payable", "attachment_forbidden");
      }
      if (!attachedToPayment && !attachedToPayable && !unattached) {
        throw new ApiError(409, "This attachment cannot be used as cash evidence", "invalid_attachment");
      }
      await tx.attachment.update({
        where: { id: attachmentId },
        data: { paymentId, entityType: "Payment", entityId: paymentId },
      });
    }
    return tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
  });
}

const EDITABLE_METHODS = new Set([
  "CHECK",
  "ACH",
  "ZELLE",
  "CREDIT_CARD",
  "DEBIT_CARD",
  "WIRE",
  "CASH",
  "ONLINE",
  "OTHER",
]);

export async function updatePayment(
  user: AuthUser,
  paymentId: string,
  input: {
    paymentDate?: Date;
    method?: string;
    amountCents?: number;
    allocations?: PaymentAllocationInput[];
    bankAccountId?: string | null;
    checkNumber?: string | null;
    achReference?: string | null;
    transactionRef?: string | null;
    memo?: string | null;
  },
) {
  if (!hasPermission(user, PERMISSIONS.PAYMENT_EDIT)) {
    throw new ApiError(403, "You do not have permission to edit payments", "forbidden");
  }
  if (input.paymentDate && (!(input.paymentDate instanceof Date) || Number.isNaN(input.paymentDate.getTime()))) {
    throw new ApiError(400, "Payment date is invalid", "invalid_date");
  }
  if (input.method !== undefined && !EDITABLE_METHODS.has(input.method)) {
    throw new ApiError(400, "Choose a supported payment method", "invalid_method");
  }

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`payment-state:${paymentId}`})) IS NOT NULL AS locked`;
    const current = await tx.payment.findUnique({
      where: { id: paymentId },
      include: {
        allocations: {
          include: {
            payable: {
              select: {
                companyId: true,
                storeId: true,
                source: true,
                cancelledAt: true,
                hasAmount: true,
                totalAmountCents: true,
                paidCents: true,
              },
            },
          },
        },
      },
    });
    if (!current) throw new ApiError(404, "Payment not found", "not_found");
    assertCompanyAccess(user, current.companyId);
    current.allocations.forEach((allocation) => assertStoreAccess(user, allocation.payable.storeId));
    if (current.state === "REVERSED" || current.state === "FAILED") {
      throw new ApiError(409, "Reversed or failed payments cannot be edited", "invalid_state");
    }
    if (current.verifiedCents > 0 || current.cashVerifiedCents > 0) {
      throw new ApiError(409, "Confirmed or matched payments cannot be edited before reversing verification", "verified");
    }

    if (input.amountCents !== undefined && (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0 || input.amountCents > MAX_AMOUNT_CENTS)) {
      throw new ApiError(400, "Payment amount must be a supported positive whole-cent number", "invalid_amount");
    }
    if (input.allocations !== undefined) {
      if (!Array.isArray(input.allocations) || input.allocations.length === 0 || input.allocations.length > 100) {
        throw new ApiError(400, "A payment needs at least one allocation", "invalid_allocation");
      }
      if (input.allocations.some((allocation) =>
        !allocation || typeof allocation.payableId !== "string" || !allocation.payableId.trim() ||
        !Number.isSafeInteger(allocation.amountCents) || allocation.amountCents <= 0 || allocation.amountCents > MAX_AMOUNT_CENTS
      )) {
        throw new ApiError(400, "Each allocation must contain a payable and a supported positive whole-cent amount", "invalid_allocation");
      }
      if (new Set(input.allocations.map((allocation) => allocation.payableId)).size !== input.allocations.length) {
        throw new ApiError(400, "A payable can only appear once in a payment", "duplicate_allocation");
      }
    }

    const nextAllocations = input.allocations ?? (
      input.amountCents !== undefined
        ? current.allocations.length === 1
          ? [{ payableId: current.allocations[0].payableId, amountCents: input.amountCents }]
          : (() => { throw new ApiError(400, "Provide an amount for each allocation when editing a split payment", "invalid_allocation"); })()
        : undefined
    );
    if (nextAllocations && input.amountCents !== undefined && nextAllocations.reduce((sum, allocation) => sum + allocation.amountCents, 0) !== input.amountCents) {
      throw new ApiError(400, "Allocations must sum to the payment amount", "allocation_mismatch");
    }

    const lockedPayableIds = nextAllocations
      ? [...new Set([...current.allocations.map((allocation) => allocation.payableId), ...nextAllocations.map((allocation) => allocation.payableId)])].sort()
      : [];
    for (const payableId of lockedPayableIds) {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`payment-payable:${payableId}`})) IS NOT NULL AS locked`;
    }

    const nextPayables = lockedPayableIds.length
      ? await tx.payable.findMany({ where: { id: { in: lockedPayableIds } } })
      : [];
    if (nextAllocations && nextPayables.length !== lockedPayableIds.length) {
      throw new ApiError(404, "One or more payment allocations reference a missing expense", "not_found");
    }
    const currentAllocationByPayable = new Map(current.allocations.map((allocation) => [allocation.payableId, allocation.amountCents]));
    for (const allocation of nextAllocations ?? []) {
      const payable = nextPayables.find((candidate) => candidate.id === allocation.payableId);
      if (!payable) throw new ApiError(404, "Payment allocation expense not found", "not_found");
      if (payable.companyId !== current.companyId) throw new ApiError(400, "Payment allocations must stay within the same company", "wrong_company");
      assertStoreAccess(user, payable.storeId);
      if (payable.cancelledAt) throw new ApiError(409, "A cancelled expense cannot receive a payment", "cancelled");
      if (!payable.hasAmount) throw new ApiError(409, "Enter the expense amount before allocating this payment", "awaiting_amount");
      const available = outstandingCents(payable) + (currentAllocationByPayable.get(payable.id) ?? 0);
      if (allocation.amountCents > available) {
        throw new ApiError(409, `Allocation exceeds the remaining balance of ${available}`, "overpayment");
      }
    }

    const nextMethod = (input.method ?? current.method) as RecordPaymentInput["method"];
    const nextBankAccountId = nextMethod === "CASH"
      ? null
      : input.bankAccountId === undefined
        ? current.bankAccountId
        : (input.bankAccountId || null);

    if (nextBankAccountId) {
      const account = await tx.bankAccount.findUnique({ where: { id: nextBankAccountId } });
      if (!account) throw new ApiError(404, "Bank account not found", "not_found");
      if (account.companyId !== current.companyId) throw new ApiError(400, "Bank account belongs to a different company", "wrong_company");
      assertBankAccountAccess(user, account);
      if (!account.active && nextBankAccountId !== current.bankAccountId) {
        throw new ApiError(409, "Choose an active bank account", "inactive_account");
      }
      const editedPayables = nextAllocations ? nextPayables : current.allocations.map((allocation) => allocation.payable);
      const salaryOnly = editedPayables.length > 0 && editedPayables.every((payable) => payable.source === "SALARY");
      if (!salaryOnly && account.storeId && editedPayables.some((payable) => payable.storeId !== account.storeId)) {
        throw new ApiError(400, "Choose a bank account assigned to these bills or a shared account", "wrong_store_account");
      }
    }

    const nextTransactionRef = input.transactionRef === undefined ? current.transactionRef : (input.transactionRef?.trim() || null);
    if (nextTransactionRef) {
      const duplicateReference = await tx.payment.findFirst({
        where: {
          id: { not: paymentId },
          companyId: current.companyId,
          bankAccountId: nextBankAccountId,
          transactionRef: nextTransactionRef,
          state: { notIn: ["REVERSED", "FAILED"] },
        },
        select: { id: true, reference: true },
      });
      if (duplicateReference) {
        throw new ApiError(409, `Transaction reference "${nextTransactionRef}" is already recorded on payment ${duplicateReference.reference}`, "duplicate_payment_reference");
      }
    }

    const updated = await tx.payment.update({
      where: { id: paymentId },
      data: {
        ...(input.paymentDate ? { paymentDate: input.paymentDate } : {}),
        method: nextMethod,
        ...(nextAllocations ? { amountCents: nextAllocations.reduce((sum, allocation) => sum + allocation.amountCents, 0) } : {}),
        bankAccountId: nextBankAccountId,
        checkNumber: nextMethod === "CHECK"
          ? (input.checkNumber === undefined ? current.checkNumber : (input.checkNumber?.trim() || null))
          : null,
        achReference: nextMethod === "ACH"
          ? (input.achReference === undefined ? current.achReference : (input.achReference?.trim() || null))
          : null,
        transactionRef: nextTransactionRef,
        memo: input.memo === undefined ? current.memo : (input.memo?.trim() || null),
      },
    });

    if (nextAllocations) {
      await tx.paymentAllocation.deleteMany({ where: { paymentId } });
      await tx.paymentAllocation.createMany({
        data: nextAllocations.map((allocation) => ({ paymentId, payableId: allocation.payableId, amountCents: allocation.amountCents })),
      });
      for (const payableId of lockedPayableIds) await recalcPayable(tx, payableId);
    }

    await writeAudit({
      userId: user.id,
      userEmail: user.email,
      action: "PAYMENT_UPDATED",
      entityType: "Payment",
      entityId: paymentId,
      before: current,
      after: nextAllocations ? { ...updated, allocations: nextAllocations } : updated,
    }, tx);

    return updated;
  });
}
