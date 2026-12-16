import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import { accessibleStoreFilter, canAccessStore, hasPermission, type AuthUser } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { daysBetween } from "@/lib/dates";
import { allocateProportionally, formatCents, sumCents } from "@/lib/money";
import { getBooleanSetting, getNumberSetting } from "@/lib/settings";
import { outstandingCents, recalcPayable } from "@/server/services/payables";
import { reversePayment } from "@/server/services/payments";
import { statementCoversDate } from "@/server/services/statements";
import { upsertException } from "@/server/services/exceptions";
import {
  notifyPaymentNotInBank,
  resolvePaymentNotInBankNotifications,
} from "@/server/services/notifications";
import { assertBankAccountAccess, assertCompanyAccess, assertStoreAccess } from "@/server/access";
import { openAIIsConfigured } from "@/server/ai/openai";
import { reviewAmbiguousReconciliationCandidates, type ReconciliationReviewGroup } from "@/server/ai/reconciliation-review";
import { statementAccountIds } from "@/lib/statement-account-scope";
import { decryptPrivateField, privateFieldEncryptionAvailable } from "@/server/security/private-fields";

// Pure scoring

export interface ScoringPayment {
  id: string;
  amountCents: number;
  verifiedCents: number;
  paymentDate: Date;
  method: string;
  checkNumber: string | null;
  achReference: string | null;
  transactionRef: string | null;
  bankAccountId: string | null;
  vendorNames: string[];
  employeeName: string | null;
  accountNumbers: string[];
  storeCodes: string[];
  storeNames: string[];
  categories: string[];
}

export interface ScoringTransaction {
  id: string;
  bankAccountId: string;
  sourceAccountIds?: string[];
  accountStoreId?: string | null;
  transactionDate: Date;
  postingDate: Date | null;
  description: string;
  debitCents: number;
  reconciledCents: number;
  checkNumber: string | null;
  reference: string | null;
  isInternalTransfer: boolean;
  aiAssisted?: boolean;
}

export interface CandidateScore {
  score: number;
  reasons: string[];
  strongEvidence: boolean;
  amountExact: boolean;
  dateDiff: number;
  amountCents: number;
}

const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, "");

function containsToken(description: string, token: string, minLength = 4): boolean {
  const t = norm(token);
  if (t.length < minLength) return false;
  return norm(description).includes(t);
}

const CATEGORY_KEYWORDS: Record<string, RegExp> = {
  rent: /rent|lease|property|plaza/i,
  electricity: /electric|power|utility|energy|entergy|edison/i,
  internet: /internet|fiber|broadband|telecom|cox|comcast|xfinity|spectrum|cable/i,
  "alarm & security": /alarm|security/i,
  salaries: /salary|payroll|direct deposit|wages/i,
  water: /water/i,
  telephone: /phone|telephone|mobile|wireless/i,
};

export function scoreCandidate(
  payment: ScoringPayment,
  tx: ScoringTransaction,
  options: { toleranceDays: number },
): CandidateScore {
  const reasons: string[] = [];
  let score = 0;
  const unverified = Math.max(0, payment.amountCents - payment.verifiedCents);
  const txRemaining = Math.max(0, tx.debitCents - tx.reconciledCents);
  const amountExact = unverified > 0 && unverified === txRemaining;

  if (amountExact) {
    score += 40;
    reasons.push("Exact amount");
  } else if (txRemaining >= unverified && unverified > 0) {
    score += 15;
    reasons.push("Amount fits within transaction");
  } else if (txRemaining > 0) {
    score += 5;
    reasons.push("Partial amount available");
  }

  const dates = [tx.transactionDate, tx.postingDate].filter(Boolean) as Date[];
  const dateDiff = Math.min(
    ...dates.map((d) => Math.abs(daysBetween(payment.paymentDate, d))),
    Number.MAX_SAFE_INTEGER,
  );
  if (dateDiff <= 3) {
    score += 12;
    reasons.push("Payment and bank dates within 3 days");
  } else if (dateDiff <= 10) {
    score += 9;
    reasons.push("Payment and bank dates within 10 days");
  } else if (dateDiff <= 30) {
    score += 5;
    reasons.push("Payment and bank dates within 30 days");
  } else if (dateDiff <= options.toleranceDays) {
    score += 1;
    reasons.push("Within configured date tolerance");
  } else {
    score -= 20;
    reasons.push("Outside date tolerance");
  }

  let strongEvidence = false;
  if (payment.checkNumber && tx.checkNumber && norm(payment.checkNumber) === norm(tx.checkNumber)) {
    score += 25;
    strongEvidence = true;
    reasons.push(`Check number ${payment.checkNumber} matched`);
  } else if (payment.checkNumber && containsToken(tx.description, payment.checkNumber, 3)) {
    score += 20;
    strongEvidence = true;
    reasons.push(`Check number ${payment.checkNumber} found in description`);
  }

  for (const ref of [payment.achReference, payment.transactionRef]) {
    if (ref && containsToken(tx.description, ref, 4)) {
      score += 22;
      strongEvidence = true;
      reasons.push(`Reference ${ref} found in description`);
      break;
    }
  }

  if (payment.storeCodes.some((code) => containsToken(tx.description, code, 4))) {
    score += 20;
    strongEvidence = true;
    reasons.push("Store reference found in description");
  } else if (payment.storeNames.some((name) => containsToken(tx.description, name, 5))) {
    score += 10;
    strongEvidence = true;
    reasons.push("Store name found in description");
  }

  if (payment.vendorNames.some((name) => containsToken(tx.description, name, 4))) {
    score += 12;
    strongEvidence = true;
    reasons.push("Vendor / payee name found in description");
  }

  if (payment.employeeName && containsToken(tx.description, payment.employeeName, 5)) {
    score += 15;
    strongEvidence = true;
    reasons.push("Employee name found in description");
  } else if (
    payment.employeeName &&
    payment.employeeName
      .split(/\s+/)
      .filter((part) => norm(part).length >= 5)
      .some((part) => containsToken(tx.description, part, 5))
  ) {
    score += 10;
    strongEvidence = true;
    reasons.push("Employee name part found in description");
  }

  if (payment.accountNumbers.some((acc) => containsToken(tx.description, acc, 5))) {
    score += 15;
    strongEvidence = true;
    reasons.push("Vendor account number found in description");
  }

  for (const category of payment.categories) {
    const keyword = CATEGORY_KEYWORDS[category.toLowerCase()];
    if (keyword && keyword.test(tx.description)) {
      score += 6;
      reasons.push(`Expense category "${category}" suggested by description`);
      break;
    }
  }

  if (payment.method === "CHECK" && /check|cheque/i.test(tx.description)) score += 3;
  if ((payment.method === "ACH" || payment.method === "ONLINE") && /ach|electronic|direct|instpmnt|online|zel/i.test(tx.description)) score += 3;
  if (payment.method === "WIRE" && /wire/i.test(tx.description)) score += 3;

  return {
    score: Math.max(0, Math.min(100, score)),
    reasons,
    strongEvidence,
    amountExact,
    dateDiff,
    amountCents: Math.min(unverified, txRemaining),
  };
}

// Engine

export interface ReconciliationRunResult {
  paymentsScanned: number;
  transactionsScanned: number;
  autoConfirmed: number;
  suggested: number;
  ambiguous: number;
  unmatchedPayments: number;
  unmatchedTransactions: number;
  exceptionsCreated: number;
  aiReviewed: number;
  aiReviewStatus: "reviewed" | "no_recommendation" | "not_needed" | "not_configured" | "unavailable";
  confirmations: { paymentId: string; bankTransactionId: string; amountCents: number }[];
}

interface LoadedPayment extends ScoringPayment {
  payables: {
    id: string;
    storeId: string;
    totalAmountCents: number;
    paidCents: number;
    description: string;
    dueDate: Date;
  }[];
}

async function loadPayments(user: AuthUser, companyId: string, year?: number, month?: number): Promise<LoadedPayment[]> {
  const tolerance = await getNumberSetting("reconciliation.paymentToPostingToleranceDays");
  const range =
    year && month
      ? { gte: new Date(year, month - 1, 1 - tolerance), lte: new Date(year, month, 0, 23, 59, 59) }
      : undefined;

  const payments = await prisma.payment.findMany({
    where: {
      companyId,
      state: { notIn: ["REVERSED", "FAILED"] },
      method: { not: "CASH" },
      ...(range ? { paymentDate: range } : {}),
    },
    include: {
      vendor: { include: { aliases: true } },
      employee: true,
      allocations: {
        include: {
          payable: {
            include: {
              store: { include: { businessProfile: true } },
              category: true,
              vendor: { include: { aliases: true } },
            },
          },
        },
      },
    },
    orderBy: { paymentDate: "asc" },
  });

  const restricted = user.roleKey === "STORE_MANAGER" || user.storeIds.length > 0;
  const accessibleAccounts = restricted
    ? new Set((await prisma.bankAccount.findMany({
        where: {
          companyId,
          storeId: { in: user.storeIds.length ? user.storeIds : ["__none__"] },
        },
        select: { id: true },
      })).map((account) => account.id))
    : null;

  const storeClues = new Map<string, { vendors: string[]; accounts: string[] }>();
  const canDecryptProfiles = privateFieldEncryptionAvailable();

  return payments
    .map((p) => {
      const payables = p.allocations.map((a) => a.payable);
      const vendorNames = new Set<string>();
      if (p.vendor) {
        vendorNames.add(p.vendor.name);
        p.vendor.aliases.forEach((a) => vendorNames.add(a.alias));
      }
      const accountNumbers = new Set<string>();
      const storeNames = new Set<string>();
      for (const payable of payables) {
        storeNames.add(payable.store.name);
        if (payable.store.city && payable.store.city.trim().length >= 5) {
          storeNames.add(payable.store.city.trim());
        }
        if (payable.vendor) {
          vendorNames.add(payable.vendor.name);
          payable.vendor.aliases.forEach((a) => vendorNames.add(a.alias));
          if (payable.vendor.accountNumber) accountNumbers.add(payable.vendor.accountNumber);
        }
        if (canDecryptProfiles && payable.store.businessProfile?.dataEncrypted) {
          let clues = storeClues.get(payable.storeId);
          if (!clues) {
            clues = { vendors: [], accounts: [] };
            try {
              const raw = decryptPrivateField(
                payable.store.businessProfile.dataEncrypted,
                `store:${payable.storeId}:business-details`,
              );
              if (raw) {
                const parsed = JSON.parse(raw) as Record<string, unknown>;
                for (const key of ["landlordPayee", "electricityProvider", "internetProvider", "securityProvider", "paymentProvider"]) {
                  const val = typeof parsed[key] === "string" ? parsed[key].trim() : "";
                  if (val.length >= 4) clues.vendors.push(val);
                }
                for (const key of ["electricityAccount", "internetAccount", "spectrumAccount", "securityAccount", "gasAccount"]) {
                  const val = typeof parsed[key] === "string" ? parsed[key].trim() : "";
                  if (val.length >= 5) clues.accounts.push(val);
                }
              }
            } catch {
              // Ignore unreadable profile secrets so matching remains resilient.
            }
            storeClues.set(payable.storeId, clues);
          }
          clues.vendors.forEach((v) => vendorNames.add(v));
          clues.accounts.forEach((a) => accountNumbers.add(a));
        }
      }
      return {
        id: p.id,
        amountCents: p.amountCents,
        verifiedCents: p.verifiedCents,
        paymentDate: p.paymentDate,
        method: p.method,
        checkNumber: p.checkNumber,
        achReference: p.achReference,
        transactionRef: p.transactionRef,
        bankAccountId: p.bankAccountId,
        vendorNames: [...vendorNames],
        employeeName: p.employee?.name ?? null,
        accountNumbers: [...accountNumbers],
        storeCodes: [...new Set(payables.map((x) => x.store.code))],
        storeNames: [...storeNames],
        categories: [...new Set(payables.map((x) => x.category.name))],
        payables: payables.map((x) => ({
          id: x.id,
          storeId: x.storeId,
          totalAmountCents: x.totalAmountCents,
          paidCents: x.paidCents,
          description: x.description,
          dueDate: x.dueDate,
        })),
      } satisfies LoadedPayment;
    })
    .filter((p) =>
      p.amountCents - p.verifiedCents > 0 &&
      p.payables.length > 0 &&
      p.payables.every((payable) => canAccessStore(user, payable.storeId)) &&
      (!accessibleAccounts || !p.bankAccountId || accessibleAccounts.has(p.bankAccountId)),
    );
}

async function loadTransactions(
  user: AuthUser,
  companyId: string,
  bankAccountId?: string,
  year?: number,
  month?: number,
): Promise<ScoringTransaction[]> {
  const tolerance = await getNumberSetting("reconciliation.paymentToPostingToleranceDays");
  const range =
    year && month
      ? { gte: new Date(year, month - 1, 1 - tolerance), lt: new Date(year, month, 1 + tolerance) }
      : undefined;

  const rows = await prisma.bankTransaction.findMany({
    where: {
      bankAccount: {
        companyId,
        ...(user.roleKey === "STORE_MANAGER" || user.storeIds.length > 0
          ? { storeId: { in: user.storeIds.length ? user.storeIds : ["__none__"] } }
          : {}),
      },
      ...(bankAccountId
        ? {
            OR: [
              { bankAccountId },
              { statement: { meta: { path: ["sourceAccountIds"], array_contains: [bankAccountId] } } },
            ],
          }
        : {}),
      debitCents: { gt: 0 },
      isInternalTransfer: false,
      status: { not: "EXCLUDED" },
      ...(range ? { OR: [{ transactionDate: range }, { postingDate: range }] } : {}),
    },
    include: { statement: { select: { meta: true } }, bankAccount: { select: { storeId: true } } },
    orderBy: { transactionDate: "asc" },
  });
  return rows
    .filter((t) => t.reconciledCents < t.debitCents)
    .map((t) => ({
      id: t.id,
      bankAccountId: t.bankAccountId,
      sourceAccountIds: statementAccountIds(t.bankAccountId, t.statement.meta),
      accountStoreId: t.bankAccount.storeId,
      transactionDate: t.transactionDate,
      postingDate: t.postingDate,
      description: t.description,
      debitCents: t.debitCents,
      reconciledCents: t.reconciledCents,
      checkNumber: t.checkNumber,
      reference: t.reference,
      isInternalTransfer: t.isInternalTransfer,
      aiAssisted: Boolean(t.statement.meta && typeof t.statement.meta === "object" && !Array.isArray(t.statement.meta) && "aiAssisted" in t.statement.meta && t.statement.meta.aiAssisted === true),
    }));
}

export async function confirmMatch(
  user: AuthUser,
  matchId: string,
  options: { auto?: boolean } = {},
) {
  if (!hasPermission(user, PERMISSIONS.RECONCILIATION_APPROVE)) {
    throw new ApiError(403, "You do not have permission to confirm reconciliation matches", "forbidden");
  }
  const match = await prisma.reconciliationMatch.findUnique({
    where: { id: matchId },
    include: {
      payment: { include: { allocations: { include: { payable: true } } } },
      bankTransaction: { include: { bankAccount: true, statement: { select: { meta: true } } } },
    },
  });
  if (!match) throw new ApiError(404, "Match not found", "not_found");
  assertBankAccountAccess(user, match.bankTransaction.bankAccount);
  if (match.payment) {
    assertCompanyAccess(user, match.payment.companyId);
    for (const allocation of match.payment.allocations) {
      if (allocation.payable.companyId !== match.payment.companyId) {
        throw new ApiError(409, "Payment contains a payable from a different company", "wrong_company");
      }
      assertStoreAccess(user, allocation.payable.storeId);
    }
    if (match.bankTransaction.bankAccount.companyId !== match.payment.companyId) {
      throw new ApiError(409, "Payment and bank transaction belong to different companies", "wrong_company");
    }
    const accountStore = match.bankTransaction.bankAccount.storeId;
    if (accountStore && match.payment.allocations.some(({ payable }) => payable.storeId !== accountStore)) {
      throw new ApiError(409, "The bank account and payment belong to different stores", "wrong_store_account");
    }
    const allowedAccounts = statementAccountIds(
      match.bankTransaction.bankAccountId,
      match.bankTransaction.statement.meta,
    );
    if (match.payment.bankAccountId && !allowedAccounts.includes(match.payment.bankAccountId)) {
      throw new ApiError(409, "Payment and bank transaction belong to different accounts", "wrong_account");
    }
  }
  if (match.status === "CONFIRMED") return match;
  if (match.status === "REVERSED") throw new ApiError(409, "Match has been reversed", "reversed");
  if (!match.payment) {
    throw new ApiError(
      409,
      "This bank payment has no internal payment record. Create the missing payment before confirming.",
      "missing_payment",
    );
  }
  const payment = match.payment;
  const tx = match.bankTransaction;
  const amount = match.amountCents;
  if (amount <= 0) throw new ApiError(400, "Match amount must be positive", "invalid");

  const unverified = payment.amountCents - payment.verifiedCents;
  if (amount > unverified) {
    throw new ApiError(409, `Match exceeds the unverified payment amount (${formatCents(unverified)})`, "over_verified");
  }
  const remaining = tx.debitCents - tx.reconciledCents;
  if (amount > remaining) {
    throw new ApiError(409, `Match exceeds the remaining bank transaction amount (${formatCents(remaining)})`, "over_allocated");
  }

  return prisma.$transaction(async (txClient) => {
    const locks = [
      `reconcile-bank-tx:${tx.id}`,
      `reconcile-payment:${payment.id}`,
      ...payment.allocations.map((allocation) => `payment-payable:${allocation.payableId}`),
    ].sort();
    for (const lock of locks) await txClient.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lock})) IS NOT NULL AS locked`;
    // Re-read mutable balances after acquiring locks shared with reversals.
    const freshTx = await txClient.bankTransaction.findUniqueOrThrow({ where: { id: tx.id }, include: { bankAccount: true } });
    if (freshTx.reconciledCents + amount > freshTx.debitCents) {
      throw new ApiError(409, "Bank transaction has already been allocated by another user", "concurrent_allocation");
    }

    const existing = await txClient.reconciliationMatch.findUniqueOrThrow({ where: { id: matchId } });
    if (existing.status === "CONFIRMED") return existing;
    const freshPayment = await txClient.payment.findUniqueOrThrow({
      where: { id: payment.id },
      include: { allocations: { include: { payable: true } } },
    });

    const currentStore = freshTx.bankAccount.storeId;
    if (currentStore && freshPayment.allocations.some(({ payable }) => payable.storeId !== currentStore)) {
      throw new ApiError(409, "The bank account and payment belong to different stores", "wrong_store_account");
    }

    const priorVerifiedAgg = await txClient.reconciliationAllocation.aggregate({
      where: { paymentId: freshPayment.id, match: { status: "CONFIRMED" } },
      _sum: { amountCents: true },
    });
    const priorVerified = priorVerifiedAgg._sum.amountCents ?? 0;
    if (priorVerified + amount > freshPayment.amountCents) {
      throw new ApiError(409, "Payment has already been verified beyond its recorded amount", "over_verified");
    }

    // Split verification across the payment's payable allocations.
    const paymentAllocations = freshPayment.allocations;
    const prior = await txClient.reconciliationAllocation.groupBy({
      by: ["payableId"],
      where: { paymentId: freshPayment.id, match: { status: "CONFIRMED" } },
      _sum: { amountCents: true },
    });
    const priorByPayable = new Map(prior.map((p) => [p.payableId ?? "", p._sum.amountCents ?? 0]));
    const capacities = paymentAllocations.map((a) => ({
      payableId: a.payableId,
      capacity: Math.max(0, a.amountCents - (priorByPayable.get(a.payableId) ?? 0)),
    }));
    const totalCapacity = sumCents(capacities.map((c) => c.capacity));
    if (totalCapacity < amount) {
      throw new ApiError(409, "Payment has insufficient unverified allocation capacity", "over_verified");
    }
    const parts = allocateProportionally(
      amount,
      capacities.map((c) => c.capacity),
    ).map((value, i) => ({ payableId: capacities[i].payableId, amountCents: value })).filter((p) => p.amountCents > 0);

    for (const part of parts) {
      await txClient.reconciliationAllocation.create({
        data: {
          matchId: match.id,
          bankTransactionId: tx.id,
          paymentId: freshPayment.id,
          payableId: part.payableId,
          amountCents: part.amountCents,
        },
      });
    }

    const newReconciled = freshTx.reconciledCents + amount;
    await txClient.bankTransaction.update({
      where: { id: tx.id },
      data: {
        reconciledCents: newReconciled,
        status: newReconciled >= freshTx.debitCents ? "RECONCILED" : "PARTIALLY_RECONCILED",
      },
    });

    const newVerified = priorVerified + amount;
    await txClient.payment.update({
      where: { id: freshPayment.id },
      data: {
        verifiedCents: newVerified,
        ...(newVerified >= freshPayment.amountCents ? { state: "APPROVED" as const } : {}),
      },
    });

    // Mark the match CONFIRMED *before* recalculating payables: `recalcPayable`
    // only counts allocations that belong to a confirmed match, so recalculating
    // earlier would leave verifiedCents at zero.
    const confirmed = await txClient.reconciliationMatch.update({
      where: { id: match.id },
      data: {
        status: "CONFIRMED",
        confirmedById: user.id,
        confirmedAt: new Date(),
        confidenceBand: "HIGH",
      },
    });

    for (const part of parts) {
      if (part.payableId) {
        await txClient.payable.update({
          where: { id: part.payableId },
          data: { paymentMismatch: false },
        });
        await recalcPayable(txClient, part.payableId);
      }
    }

    await writeAudit(
      {
        userId: user.id,
        userEmail: user.email,
        action: options.auto ? "RECONCILIATION_AUTO_CONFIRMED" : "RECONCILIATION_CONFIRMED",
        entityType: "ReconciliationMatch",
        entityId: match.id,
        before: match,
        after: confirmed,
        reason: options.auto ? "High-confidence deterministic match" : "Manual confirmation",
      },
      txClient,
    );

    // Auto-resolve payment-level exceptions now that bank evidence exists.
    if (newVerified >= freshPayment.amountCents) {
      await txClient.reconciliationException.updateMany({
        where: {
          paymentId: freshPayment.id,
          status: { in: ["OPEN", "IN_REVIEW", "REOPENED"] },
          type: { in: ["MARKED_PAID_NOT_IN_BANK", "PARTIAL_SETTLEMENT", "WRONG_ACCOUNT", "MISSING_BANK_STATEMENT"] },
        },
        data: {
          status: "RESOLVED",
          resolvedAt: new Date(),
          resolvedById: user.id,
          resolutionNotes: `Automatically resolved by bank match ${match.id}.`,
        },
      });
      await txClient.reconciliationMatch.updateMany({
        where: {
          paymentId: freshPayment.id,
          id: { not: match.id },
          status: "SUGGESTED",
        },
        data: { status: "REJECTED" },
      });
      await resolvePaymentNotInBankNotifications(txClient, freshPayment.companyId, freshPayment.id);
    }

    // Auto-resolve bank-side exceptions and retire stale competing suggestions once the debit is matched.
    if (newReconciled >= freshTx.debitCents) {
      await txClient.reconciliationException.updateMany({
        where: {
          bankTransactionId: freshTx.id,
          status: { in: ["OPEN", "IN_REVIEW", "REOPENED"] },
          type: { in: ["BANK_PAYMENT_NOT_RECORDED", "UNIDENTIFIED_BANK_TRANSACTION"] },
        },
        data: {
          status: "RESOLVED",
          resolvedAt: new Date(),
          resolvedById: user.id,
          resolutionAction: `Matched payment ${freshPayment.reference}`,
          resolutionNotes: `Automatically resolved by bank match ${match.id}.`,
        },
      });
      await txClient.reconciliationMatch.updateMany({
        where: {
          bankTransactionId: freshTx.id,
          id: { not: match.id },
          status: "SUGGESTED",
        },
        data: { status: "REJECTED" },
      });
    }

    return confirmed;
  });
}

export async function reverseMatch(user: AuthUser, matchId: string, reason: string) {
  if (!hasPermission(user, PERMISSIONS.RECONCILIATION_REVERSE)) {
    throw new ApiError(403, "You do not have permission to reverse reconciliation matches", "forbidden");
  }
  if (!reason.trim()) throw new ApiError(400, "A reversal reason is required", "invalid");
  const match = await prisma.reconciliationMatch.findUnique({
    where: { id: matchId },
    include: {
      allocations: { include: { payment: true, payable: true } },
      bankTransaction: { include: { bankAccount: true } },
    },
  });
  if (!match) throw new ApiError(404, "Match not found", "not_found");
  assertBankAccountAccess(user, match.bankTransaction.bankAccount);
  for (const allocation of match.allocations) {
    if (allocation.payment) assertCompanyAccess(user, allocation.payment.companyId);
    if (allocation.payable) {
      assertCompanyAccess(user, allocation.payable.companyId);
      assertStoreAccess(user, allocation.payable.storeId);
    }
  }
  if (match.status !== "CONFIRMED") throw new ApiError(409, "Only confirmed matches can be reversed", "invalid");

  return prisma.$transaction(async (tx) => {
    const lockKeys = [
      `reconcile-bank-tx:${match.bankTransactionId}`,
      ...match.allocations.flatMap((allocation) => allocation.paymentId ? [`reconcile-payment:${allocation.paymentId}`] : []),
      ...match.allocations.flatMap((allocation) => allocation.payableId ? [`payment-payable:${allocation.payableId}`] : []),
    ].sort();
    for (const lock of lockKeys) await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lock})) IS NOT NULL AS locked`;
    const freshMatch = await tx.reconciliationMatch.findUniqueOrThrow({
      where: { id: matchId },
      include: { allocations: true },
    });
    if (freshMatch.status !== "CONFIRMED") throw new ApiError(409, "Only confirmed matches can be reversed", "invalid");
    // Mark the match reversed first so `recalcPayable` stops counting these
    // allocations when it recomputes the payable's verified total.
    const updated = await tx.reconciliationMatch.update({
      where: { id: matchId },
      data: { status: "REVERSED", reversedAt: new Date(), reversalReason: reason },
    });

    const bankTransactionIds = [...new Set(freshMatch.allocations.map((allocation) => allocation.bankTransactionId))];
    for (const bankTransactionId of bankTransactionIds) {
      const bankTx = await tx.bankTransaction.findUniqueOrThrow({ where: { id: bankTransactionId } });
      const confirmedAgg = await tx.reconciliationAllocation.aggregate({
        where: { bankTransactionId, match: { status: "CONFIRMED" } },
        _sum: { amountCents: true },
      });
      const newReconciled = Math.min(bankTx.debitCents, confirmedAgg._sum.amountCents ?? 0);
      await tx.bankTransaction.update({
        where: { id: bankTx.id },
        data: {
          reconciledCents: newReconciled,
          status: newReconciled <= 0 ? "UNRECONCILED" : "PARTIALLY_RECONCILED",
        },
      });
    }
    const paymentIds = [...new Set(freshMatch.allocations.map((allocation) => allocation.paymentId).filter((id): id is string => Boolean(id)))];
    for (const paymentId of paymentIds) {
        const payment = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
        const confirmedAgg = await tx.reconciliationAllocation.aggregate({
          where: { paymentId, match: { status: "CONFIRMED" } },
          _sum: { amountCents: true },
        });
        await tx.payment.update({
          where: { id: payment.id },
          data: { verifiedCents: Math.min(payment.amountCents, confirmedAgg._sum.amountCents ?? 0) },
        });
    }
    for (const payableId of new Set(freshMatch.allocations.map((allocation) => allocation.payableId).filter((id): id is string => Boolean(id)))) {
      await recalcPayable(tx, payableId);
    }

    await writeAudit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "RECONCILIATION_REVERSED",
        entityType: "ReconciliationMatch",
        entityId: matchId,
        before: freshMatch,
        after: updated,
        reason,
      },
      tx,
    );
    return updated;
  });
}

async function createSuggestedMatch(input: {
  paymentId: string | null;
  payableId: string | null;
  bankTransactionId: string;
  amountCents: number;
  confidence: number;
  band: "HIGH" | "MEDIUM" | "LOW";
  reasons: string[];
  type?: "ONE_TO_ONE" | "ONE_TO_MANY" | "MANY_TO_ONE" | "PARTIAL" | "CROSS_MONTH" | "MISSING_PAYMENT" | "REFUND" | "REVERSAL";
}) {
  return prisma.$transaction(async (tx) => {
    const lockKeys = [
      `reconcile-match-pair:${input.paymentId ?? "missing"}:${input.bankTransactionId}`,
      `reconcile-bank-tx:${input.bankTransactionId}`,
      ...(input.paymentId ? [`reconcile-payment:${input.paymentId}`] : []),
    ].sort();
    for (const lock of lockKeys) await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lock})) IS NOT NULL AS locked`;
    const bankTransaction = await tx.bankTransaction.findUniqueOrThrow({ where: { id: input.bankTransactionId } });
    if (bankTransaction.debitCents - bankTransaction.reconciledCents < input.amountCents || input.amountCents <= 0) {
      throw new ApiError(409, "Bank transaction no longer has enough unreconciled balance", "over_allocated");
    }
    if (input.paymentId) {
      const payment = await tx.payment.findUniqueOrThrow({ where: { id: input.paymentId } });
      if (payment.state === "REVERSED" || payment.state === "FAILED") {
        throw new ApiError(409, "A reversed or failed payment cannot be matched", "reversed");
      }
      const verifiedAgg = await tx.reconciliationAllocation.aggregate({
        where: { paymentId: input.paymentId, match: { status: "CONFIRMED" } },
        _sum: { amountCents: true },
      });
      if (payment.amountCents - (verifiedAgg._sum.amountCents ?? 0) < input.amountCents) {
        throw new ApiError(409, "Payment no longer has enough unverified balance", "over_verified");
      }
    }
    const existing = await tx.reconciliationMatch.findFirst({
      where: {
        bankTransactionId: input.bankTransactionId,
        paymentId: input.paymentId,
        status: { in: ["SUGGESTED", "CONFIRMED"] },
      },
    });
    if (existing) return existing;
    return tx.reconciliationMatch.create({
      data: {
        paymentId: input.paymentId,
        payableId: input.payableId,
        bankTransactionId: input.bankTransactionId,
        amountCents: input.amountCents,
        confidence: input.confidence,
        confidenceBand: input.band,
        status: "SUGGESTED",
        matchType: input.type ?? "PARTIAL",
        scoreReasons: input.reasons as never,
      },
    });
  });
}

export async function manualMatch(
  user: AuthUser,
  input: { paymentId: string; bankTransactionId: string; amountCents?: number; notes?: string },
) {
  if (!hasPermission(user, PERMISSIONS.RECONCILIATION_APPROVE)) {
    throw new ApiError(403, "You do not have permission to match bank transactions", "forbidden");
  }
  const [payment, tx] = await Promise.all([
    prisma.payment.findUnique({
      where: { id: input.paymentId },
      include: { allocations: { include: { payable: { select: { id: true, storeId: true, companyId: true } } } } },
    }),
    prisma.bankTransaction.findUnique({
      where: { id: input.bankTransactionId },
      include: { bankAccount: true, statement: { select: { meta: true } } },
    }),
  ]);
  if (!payment) throw new ApiError(404, "Payment not found", "not_found");
  if (!tx) throw new ApiError(404, "Bank transaction not found", "not_found");
  assertCompanyAccess(user, payment.companyId);
  assertBankAccountAccess(user, tx.bankAccount);
  for (const allocation of payment.allocations) {
    if (allocation.payable.companyId !== payment.companyId) throw new ApiError(409, "Payment contains a payable from a different company", "wrong_company");
    assertStoreAccess(user, allocation.payable.storeId);
  }
  if (tx.bankAccount.companyId !== payment.companyId) {
    throw new ApiError(400, "Payment and statement source belong to different companies", "wrong_company");
  }
  if (tx.bankAccount.storeId && payment.allocations.some(({ payable }) => payable.storeId !== tx.bankAccount.storeId)) {
    throw new ApiError(409, "The bank account and payment belong to different stores", "wrong_store_account");
  }
  const allowedAccounts = statementAccountIds(tx.bankAccountId, tx.statement.meta);
  if (payment.bankAccountId && !allowedAccounts.includes(payment.bankAccountId)) {
    throw new ApiError(400, "Payment and bank transaction belong to different accounts", "wrong_account");
  }
  const amount = input.amountCents ?? Math.min(payment.amountCents - payment.verifiedCents, tx.debitCents - tx.reconciledCents);
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new ApiError(400, "Nothing left to match", "invalid");
  if (amount > payment.amountCents - payment.verifiedCents || amount > tx.debitCents - tx.reconciledCents) {
    throw new ApiError(409, "Match amount exceeds the remaining payment or bank transaction balance", "over_allocated");
  }
  const match = await createSuggestedMatch({
    paymentId: payment.id,
    payableId: payment.allocations[0]?.payableId ?? null,
    bankTransactionId: tx.id,
    amountCents: amount,
    confidence: 100,
    band: "HIGH",
    reasons: ["Manually matched by authorised user", input.notes ?? ""].filter(Boolean),
    type: "ONE_TO_ONE",
  });
  return confirmMatch(user, match.id);
}

// Exception detection

async function detectPaymentExceptions(companyId: string, payments: LoadedPayment[], year?: number, month?: number) {
  let count = 0;
  const start = year && month ? new Date(year, month - 1, 1) : null;
  const end = year && month ? new Date(year, month, 0, 23, 59, 59) : null;
  for (const payment of payments) {
    if (start && end && (payment.paymentDate < start || payment.paymentDate > end)) continue;
    if (payment.amountCents - payment.verifiedCents <= 0) continue;
    const suggested = await prisma.reconciliationMatch.count({
      where: { paymentId: payment.id, status: "SUGGESTED" },
    });
    if (suggested > 0) {
      await prisma.reconciliationException.updateMany({
        where: {
          paymentId: payment.id,
          status: { in: ["OPEN", "IN_REVIEW", "REOPENED"] },
          type: { in: ["WRONG_ACCOUNT", "MISSING_BANK_STATEMENT"] },
        },
        data: {
          status: "RESOLVED",
          resolvedAt: new Date(),
          resolutionAction: "Suggested bank match found",
          resolutionNotes: "A candidate bank transaction match was found for review.",
        },
      });
      continue;
    }

    if (!payment.bankAccountId) {
      await upsertException({
        dedupeKey: `wrong-account:${payment.id}`,
        type: "WRONG_ACCOUNT",
        severity: "HIGH",
        companyId,
        paymentId: payment.id,
        amountCents: payment.amountCents,
        title: "Payment has no source bank account",
        description: "A recorded payment cannot be reconciled until the bank or card account it was paid from is identified.",
      });
      count += 1;
      continue;
    }

    const covered = await statementCoversDate(payment.bankAccountId, payment.paymentDate);
    if (!covered) {
      const periodKey = year && month ? `${year}-${month}` : `${payment.paymentDate.getFullYear()}-${payment.paymentDate.getMonth() + 1}`;
      await upsertException({
        dedupeKey: `coverage:${payment.bankAccountId}:${periodKey}`,
        type: "MISSING_BANK_STATEMENT",
        severity: "HIGH",
        companyId,
        paymentId: payment.id,
        amountCents: payment.amountCents,
        title: "Statement coverage missing",
        description:
          "This payment cannot yet be checked against a bank statement because no statement covering its date has been uploaded. This is not evidence that the payment failed to clear.",
      });
      count += 1;
      continue;
    }

    await prisma.reconciliationException.updateMany({
      where: {
        paymentId: payment.id,
        status: { in: ["OPEN", "IN_REVIEW", "REOPENED"] },
        type: "MISSING_BANK_STATEMENT",
      },
      data: {
        status: "RESOLVED",
        resolvedAt: new Date(),
        resolutionAction: "Statement uploaded",
        resolutionNotes: "A bank statement covering this payment date is now available.",
      },
    });

    const partial = payment.verifiedCents > 0;
    await upsertException({
      dedupeKey: `${partial ? "partial" : "not-in-bank"}:${payment.id}`,
      type: partial ? "PARTIAL_SETTLEMENT" : "MARKED_PAID_NOT_IN_BANK",
      severity: partial ? "MEDIUM" : "HIGH",
      companyId,
      paymentId: payment.id,
      storeId: payment.payables[0]?.storeId ?? null,
      amountCents: payment.amountCents - payment.verifiedCents,
      title: partial ? "Payment only partially matched in bank" : "Marked as paid but not found in bank",
      description: `Payment ${formatCents(payment.amountCents)} dated ${payment.paymentDate.toISOString().slice(0, 10)} remains unverified by ${formatCents(payment.amountCents - payment.verifiedCents)} despite statement coverage. This payment has NOT been marked as bank verified.`,
    });
    await notifyPaymentNotInBank({
      companyId,
      paymentId: payment.id,
      payableId: payment.payables[0]?.id ?? "",
      storeIds: payment.payables.map((payable) => payable.storeId),
      amountCents: payment.amountCents,
      paymentDate: payment.paymentDate,
    });
    count += 1;
  }
  return count;
}

interface PayableCandidate {
  id: string;
  storeId: string;
  storeCode: string;
  storeName: string;
  description: string;
  dueDate: Date;
  outstanding: number;
  vendorNames: string[];
  categoryName: string;
  accountNumbers: string[];
}

async function loadUnpaidPayables(user: AuthUser, companyId: string): Promise<PayableCandidate[]> {
  const scope = accessibleStoreFilter(user);
  const rows = await prisma.payable.findMany({
    where: {
      companyId,
      ...(scope.id ? { storeId: scope.id } : {}),
      cancelledAt: null,
      hasAmount: true,
      paymentStatus: { in: ["UNPAID", "PARTIALLY_PAID"] },
    },
    include: {
      store: true,
      category: true,
      vendor: { include: { aliases: true } },
    },
  });
  return rows
    .map((p) => ({
      id: p.id,
      storeId: p.storeId,
      storeCode: p.store.code,
      storeName: p.store.name,
      description: p.description,
      dueDate: p.dueDate,
      outstanding: outstandingCents(p),
      vendorNames: p.vendor ? [p.vendor.name, ...p.vendor.aliases.map((a) => a.alias)] : [],
      categoryName: p.category.name,
      accountNumbers: p.vendor?.accountNumber ? [p.vendor.accountNumber] : [],
    }))
    .filter((p) => p.outstanding > 0);
}

function scorePayableAgainstTransaction(
  payable: PayableCandidate,
  tx: ScoringTransaction,
  toleranceDays: number,
): number {
  let score = 0;
  if (payable.outstanding === tx.debitCents) score += 40;
  if (containsToken(tx.description, payable.storeCode, 4)) score += 25;
  if (payable.vendorNames.some((v) => containsToken(tx.description, v, 4))) score += 15;
  if (payable.accountNumbers.some((a) => containsToken(tx.description, a, 5))) score += 15;
  const keyword = CATEGORY_KEYWORDS[payable.categoryName.toLowerCase()];
  if (keyword && keyword.test(tx.description)) score += 8;
  const diff = Math.abs(daysBetween(payable.dueDate, tx.transactionDate));
  if (diff <= 10) score += 10;
  else if (diff <= toleranceDays) score += 4;
  return score;
}

async function detectBankOnlyExceptions(
  user: AuthUser,
  companyId: string,
  transactions: ScoringTransaction[],
  toleranceDays: number,
) {
  let count = 0;
  const payables = await loadUnpaidPayables(user, companyId);
  for (const tx of transactions) {
    if (tx.reconciledCents >= tx.debitCents) continue;
    const remaining = tx.debitCents - tx.reconciledCents;
    const scored = payables
      .filter((payable) => !tx.accountStoreId || payable.storeId === tx.accountStoreId)
      .map((p) => ({ p, score: scorePayableAgainstTransaction(p, tx, toleranceDays) }))
      .sort((a, b) => b.score - a.score);
    const top = scored[0];
    const second = scored[1];
    const ambiguous = Boolean(second && top && top.score - second.score <= 3 && top.score >= 50);

    if (top && top.score >= 50) {
      const candidates = scored.filter((s) => s.score >= 40).slice(0, 4);
      await upsertException({
        dedupeKey: `bank-not-recorded:${tx.id}`,
        type: "BANK_PAYMENT_NOT_RECORDED",
        severity: ambiguous ? "MEDIUM" : "HIGH",
        companyId,
        storeId: top.p.storeId,
        payableId: ambiguous ? null : top.p.id,
        bankTransactionId: tx.id,
        amountCents: remaining,
        title: ambiguous
          ? "Bank payment found - multiple possible obligations"
          : "Bank payment found - internal payment record missing",
        description: ambiguous
          ? `A bank debit of ${formatCents(remaining)} dated ${tx.transactionDate.toISOString().slice(0, 10)} could match several obligations with equal evidence. Provide additional evidence or confirm manually. Candidates: ${candidates.map((c) => `${c.p.storeName} ${c.p.description} (${formatCents(c.p.outstanding)})`).join("; ")}`
          : `A bank debit of ${formatCents(remaining)} ("${tx.description}") appears to correspond to ${top.p.storeName} ${top.p.description} (${formatCents(top.p.outstanding)}), but no payment has been recorded internally. Review and create the missing payment record.`,
      });
      count += 1;
      continue;
    }

    await upsertException({
      dedupeKey: `unidentified:${tx.id}`,
      type: "UNIDENTIFIED_BANK_TRANSACTION",
      severity: "MEDIUM",
      companyId,
      bankTransactionId: tx.id,
      amountCents: remaining,
      title: "Unidentified bank transaction",
      description: `Bank debit of ${formatCents(remaining)} dated ${tx.transactionDate.toISOString().slice(0, 10)} ("${tx.description}") has not been matched to any payable.`,
    });
    count += 1;
  }
  return count;
}

async function detectDuplicatePayments(companyId: string, payments: LoadedPayment[], year?: number, month?: number) {
  let count = 0;
  const start = year && month ? new Date(year, month - 1, 1) : null;
  const end = year && month ? new Date(year, month, 0, 23, 59, 59) : null;
  const groups = new Map<string, LoadedPayment[]>();
  for (const p of payments) {
    if (start && end && (p.paymentDate < start || p.paymentDate > end)) continue;
    const payee = p.employeeName ?? p.vendorNames[0] ?? "other";
    const key = `${payee}|${p.amountCents}|${p.payables.map((x) => x.id).sort().join(",")}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  for (const [, group] of groups) {
    if (group.length < 2) continue;
    for (let i = 0; i < group.length; i += 1) {
      for (let j = i + 1; j < group.length; j += 1) {
        if (Math.abs(daysBetween(group[i].paymentDate, group[j].paymentDate)) > 3) continue;
        await upsertException({
          dedupeKey: `duplicate-payment:${[group[i].id, group[j].id].sort().join(":")}`,
          type: "DUPLICATE_PAYMENT",
          severity: "HIGH",
          companyId,
          paymentId: group[i].id,
          amountCents: group[i].amountCents,
          title: "Possible duplicate payment",
          description: `Two payments of ${formatCents(group[i].amountCents)} to the same payee were recorded within ${Math.abs(daysBetween(group[i].paymentDate, group[j].paymentDate))} day(s). Review before treating both as valid.`,
        });
        await prisma.payable.updateMany({
          where: { id: { in: group[i].payables.map((p) => p.id) } },
          data: { duplicateSuspected: true },
        });
        count += 1;
      }
    }
  }
  return count;
}

async function processReversals(
  user: AuthUser,
  companyId: string,
  transactions: ScoringTransaction[],
) {
  let count = 0;
  const canReverse = hasPermission(user, PERMISSIONS.RECONCILIATION_REVERSE) && hasPermission(user, PERMISSIONS.PAYMENT_REVERSE);
  for (const tx of transactions) {
    if (!/return|nsf|reversal|reversed|ach return|chargeback/i.test(tx.description)) continue;
    const payment = await prisma.payment.findFirst({
      where: {
        companyId,
        state: { not: "REVERSED" },
        allocations: {
          some: { payable: { store: accessibleStoreFilter(user) as never } },
          every: { payable: { store: accessibleStoreFilter(user) as never, ...(tx.accountStoreId ? { storeId: tx.accountStoreId } : {}) } },
        },
        AND: [
          {
            OR: [
              tx.checkNumber ? { checkNumber: tx.checkNumber } : undefined,
              tx.reference ? { transactionRef: tx.reference } : undefined,
              { amountCents: tx.debitCents, paymentDate: { gte: new Date(tx.transactionDate.getTime() - 45 * 86400000) } },
            ].filter(Boolean) as never,
          },
          { OR: [{ bankAccountId: null }, { bankAccountId: { in: tx.sourceAccountIds ?? [tx.bankAccountId] } }] },
        ],
        reconciliations: { some: { status: "CONFIRMED" } },
      },
      orderBy: { paymentDate: "desc" },
    });
    const isReturnedCheck = /returned check|check returned|nsf/i.test(tx.description);
    await upsertException({
      dedupeKey: `reversal:${tx.id}`,
      type: isReturnedCheck ? "RETURNED_CHECK" : "REVERSED_ACH",
      severity: "CRITICAL",
      companyId,
      bankTransactionId: tx.id,
      paymentId: payment?.id ?? null,
      amountCents: tx.debitCents,
      title: isReturnedCheck ? "Returned check detected" : "Reversed payment detected",
      description: `Bank transaction "${tx.description}" indicates a returned or reversed payment.${payment ? ` Linked payment ${payment.reference} has been reversed and its obligation reopened.` : " No matching payment was found; review manually."}`,
    });
    if (payment && canReverse) {
      await reversePayment(user, payment.id, `Bank reversal: ${tx.description}`);
      count += 1;
    } else if (payment) {
      count += 1;
    }
  }
  return count;
}

export async function runReconciliation(
  user: AuthUser,
  options: { companyId: string; bankAccountId?: string; year?: number; month?: number; autoConfirm?: boolean } = {
    companyId: "",
  },
): Promise<ReconciliationRunResult> {
  if (!options.companyId) throw new ApiError(400, "companyId is required", "invalid");
  if (!hasPermission(user, PERMISSIONS.RECONCILIATION_RUN)) {
    throw new ApiError(403, "You do not have permission to run reconciliation", "forbidden");
  }
  assertCompanyAccess(user, options.companyId);
  if ((options.year === undefined) !== (options.month === undefined)) {
    throw new ApiError(400, "Provide both year and month, or neither", "invalid_period");
  }
  if (options.year !== undefined && (!Number.isInteger(options.year) || options.year < 2000 || options.year > 2100)) {
    throw new ApiError(400, "Reconciliation year is invalid", "invalid_period");
  }
  if (options.month !== undefined && (!Number.isInteger(options.month) || options.month < 1 || options.month > 12)) {
    throw new ApiError(400, "Reconciliation month is invalid", "invalid_period");
  }
  if (options.autoConfirm !== undefined && typeof options.autoConfirm !== "boolean") {
    throw new ApiError(400, "autoConfirm must be a boolean", "invalid");
  }
  if (options.bankAccountId) {
    const account = await prisma.bankAccount.findUnique({ where: { id: options.bankAccountId } });
    if (!account) throw new ApiError(404, "Bank account not found", "not_found");
    if (account.companyId !== options.companyId) throw new ApiError(400, "Bank account belongs to a different company", "wrong_company");
    assertBankAccountAccess(user, account);
  }
  // Retire stale suggestions whose bank transaction is already reconciled/excluded or whose payment was reversed/failed.
  await prisma.reconciliationMatch.updateMany({
    where: {
      status: "SUGGESTED",
      bankTransaction: { bankAccount: { companyId: options.companyId } },
      OR: [
        { bankTransaction: { status: { in: ["RECONCILED", "EXCLUDED"] } } },
        { payment: { state: { in: ["REVERSED", "FAILED"] } } },
      ],
    },
    data: { status: "REJECTED" },
  });

  const toleranceDays = await getNumberSetting("reconciliation.paymentToPostingToleranceDays");
  const high = await getNumberSetting("reconciliation.highConfidence");
  const medium = await getNumberSetting("reconciliation.mediumConfidence");
  const uniqueEvidenceRequired = await getBooleanSetting("reconciliation.requireUniqueEvidence");
  const autoEnabled = options.autoConfirm !== false && (await getBooleanSetting("reconciliation.autoConfirmHigh"));
  const canApprove = hasPermission(user, PERMISSIONS.RECONCILIATION_APPROVE);

  const payments = await loadPayments(user, options.companyId, options.year, options.month);
  const transactions = await loadTransactions(user, options.companyId, options.bankAccountId, options.year, options.month);

  const scopedAccountIds = options.bankAccountId
    ? new Set([options.bankAccountId, ...transactions.flatMap((t) => t.sourceAccountIds ?? [t.bankAccountId])])
    : null;
  const filteredPayments = scopedAccountIds
    ? payments.filter((p) => p.bankAccountId === null || scopedAccountIds.has(p.bankAccountId))
    : payments;

  // Build all plausible pairs.
  type CandidatePair = {
    payment: LoadedPayment;
    tx: ScoringTransaction;
    score: CandidateScore;
    band: "HIGH" | "MEDIUM" | "LOW";
  };
  const pairs: CandidatePair[] = [];
  const aiCandidatePairs: CandidatePair[] = [];
  for (const payment of filteredPayments) {
    const unverified = payment.amountCents - payment.verifiedCents;
    for (const tx of transactions) {
      const txAccounts = tx.sourceAccountIds ?? [tx.bankAccountId];
      if (payment.bankAccountId && !txAccounts.includes(payment.bankAccountId)) continue;
      if (tx.accountStoreId && payment.payables.some((payable) => payable.storeId !== tx.accountStoreId)) continue;
      const txRemaining = tx.debitCents - tx.reconciledCents;
      if (txRemaining <= 0) continue;
      // A transaction smaller than 25% of the payment is unlikely to be a useful match.
      if (txRemaining < unverified * 0.25) continue;
      const score = scoreCandidate(payment, tx, { toleranceDays });
      if (score.dateDiff > toleranceDays && !score.strongEvidence) continue;
      const band: "HIGH" | "MEDIUM" | "LOW" = score.score >= high ? "HIGH" : score.score >= medium ? "MEDIUM" : "LOW";
      if (score.score >= medium - 15) aiCandidatePairs.push({ payment, tx, score, band });
      if (score.score < medium) continue;
      pairs.push({ payment, tx, score, band });
    }
  }
  pairs.sort((a, b) => b.score.score - a.score.score);

  // Only keep a payment's best transaction(s) and a transaction's best
  // payment(s). This prevents a single bank debit generating dozens of
  // irrelevant suggestions from similar historical payments.
  const keep = new Set<string>();
  const keyOf = (p: { payment: { id: string }; tx: { id: string } }) => `${p.payment.id}|${p.tx.id}`;
  const byPayment = new Map<string, typeof pairs>();
  const byTransaction = new Map<string, typeof pairs>();
  for (const pair of pairs) {
    byPayment.set(pair.payment.id, [...(byPayment.get(pair.payment.id) ?? []), pair]);
    byTransaction.set(pair.tx.id, [...(byTransaction.get(pair.tx.id) ?? []), pair]);
  }
  for (const group of [...byPayment.values(), ...byTransaction.values()]) {
    const top = group[0]?.score.score ?? 0;
    group
      .filter((p) => p.score.score >= top - 3)
      .slice(0, 5)
      .forEach((p) => keep.add(keyOf(p)));
  }
  let selectedPairs = pairs.filter((p) => keep.has(keyOf(p)));

  // Detect ambiguity per transaction and per payment.
  const txTopScores = new Map<string, number[]>();
  const paymentTopScores = new Map<string, number[]>();
  for (const pair of pairs) {
    txTopScores.set(pair.tx.id, [...(txTopScores.get(pair.tx.id) ?? []), pair.score.score]);
    paymentTopScores.set(pair.payment.id, [...(paymentTopScores.get(pair.payment.id) ?? []), pair.score.score]);
  }
  const isAmbiguous = (scores: number[] | undefined, top: number) => {
    if (!scores) return false;
    const close = scores.filter((s) => s >= top - 3 && s >= medium).length;
    return close > 1;
  };

  const reviewCandidatePairs = [...new Map([...pairs, ...aiCandidatePairs].map((pair) => [keyOf(pair), pair])).values()]
    .sort((a, b) => b.score.score - a.score.score);
  const reviewCandidatesByPayment = new Map<string, CandidatePair[]>();
  for (const candidate of reviewCandidatePairs) {
    reviewCandidatesByPayment.set(candidate.payment.id, [...(reviewCandidatesByPayment.get(candidate.payment.id) ?? []), candidate]);
  }
  const reviewGroups: ReconciliationReviewGroup[] = [];
  for (const [paymentId, candidates] of reviewCandidatesByPayment) {
    const top = Math.max(...candidates.map((candidate) => candidate.score.score));
    const close = candidates.filter((candidate) => candidate.score.score >= Math.max(medium - 15, top - 15)).slice(0, 5);
    const deterministicAmbiguity = candidates.filter((candidate) => candidate.score.score >= top - 3 && candidate.score.score >= medium).length > 1;
    const includesAiOnlyCandidate = close.some((candidate) => candidate.score.score < medium);
    if (!close.length || (!deterministicAmbiguity && !includesAiOnlyCandidate)) continue;
    const payment = close[0].payment;
    reviewGroups.push({
      paymentId,
      payment: {
        paymentDate: payment.paymentDate.toISOString().slice(0, 10),
        amountCents: Math.max(0, payment.amountCents - payment.verifiedCents),
        method: payment.method,
        payee: payment.employeeName ?? (payment.vendorNames.slice(0, 5).join(" / ") || payment.storeNames.slice(0, 3).join(" / ") || "Unspecified payee"),
        references: [payment.transactionRef, payment.achReference].filter((value): value is string => Boolean(value)).slice(0, 5),
        checkNumber: payment.checkNumber,
      },
      candidates: close.map(({ tx }) => ({
        transactionId: tx.id,
        transactionDate: tx.transactionDate.toISOString().slice(0, 10),
        postingDate: tx.postingDate?.toISOString().slice(0, 10) ?? null,
        debitCents: tx.debitCents,
        remainingCents: Math.max(0, tx.debitCents - tx.reconciledCents),
        description: tx.description.slice(0, 240),
        reference: tx.reference,
        checkNumber: tx.checkNumber,
      })),
    });
    if (reviewGroups.length >= 30) break;
  }

  const openAIConfigured = await openAIIsConfigured();
  let aiReviewStatus: ReconciliationRunResult["aiReviewStatus"] = openAIConfigured ? "not_needed" : "not_configured";
  let aiReviews: Awaited<ReturnType<typeof reviewAmbiguousReconciliationCandidates>> = new Map();
  if (openAIConfigured && reviewGroups.length) {
    try {
      aiReviews = await reviewAmbiguousReconciliationCandidates(reviewGroups);
      aiReviewStatus = aiReviews.size ? "reviewed" : "no_recommendation";
    } catch {
      // A failed AI review must never block ordinary matching.
      aiReviewStatus = "unavailable";
    }
  }

  // AI may surface a near-threshold candidate as a low-confidence manual
  // suggestion. It never raises the deterministic score or confirms a match.
  const selectedKeys = new Set(selectedPairs.map(keyOf));
  const aiAddedTransactions = new Set<string>();
  for (const review of [...aiReviews.values()].sort((a, b) => b.confidence - a.confidence)) {
    if (review.confidence < 85) continue;
    const candidate = reviewCandidatePairs.find((pair) => pair.payment.id === review.paymentId && pair.tx.id === review.bestTransactionId);
    if (!candidate || candidate.score.score >= medium || selectedKeys.has(keyOf(candidate)) || aiAddedTransactions.has(candidate.tx.id)) continue;
    if (selectedPairs.some((pair) => pair.tx.id === candidate.tx.id && pair.payment.id !== candidate.payment.id)) continue;
    selectedPairs = [...selectedPairs, candidate];
    selectedKeys.add(keyOf(candidate));
    aiAddedTransactions.add(candidate.tx.id);
  }

  let autoConfirmed = 0;
  let suggested = 0;
  let ambiguous = 0;
  const confirmations: ReconciliationRunResult["confirmations"] = [];

  for (const pair of selectedPairs) {
    const { payment, tx, score, band } = pair;
    const existing = await prisma.reconciliationMatch.findFirst({
      where: { paymentId: payment.id, bankTransactionId: tx.id, status: { in: ["SUGGESTED", "CONFIRMED"] } },
    });
    if (existing) continue;

    const txAmbiguous = isAmbiguous(txTopScores.get(tx.id), score.score);
    const paymentAmbiguous = isAmbiguous(paymentTopScores.get(payment.id), score.score);
    const aiReview = aiReviews.get(`${payment.id}|${tx.id}`);
    const canAuto =
      band === "HIGH" &&
      score.amountExact &&
      (!uniqueEvidenceRequired || score.strongEvidence) &&
      !txAmbiguous &&
      !paymentAmbiguous &&
      !tx.aiAssisted &&
      !aiReview &&
      autoEnabled &&
      canApprove;

    const amount = Math.min(payment.amountCents - payment.verifiedCents, tx.debitCents - tx.reconciledCents);
    const crossMonth =
      new Date(payment.paymentDate).getMonth() !== new Date(tx.postingDate ?? tx.transactionDate).getMonth() ||
      new Date(payment.paymentDate).getFullYear() !== new Date(tx.postingDate ?? tx.transactionDate).getFullYear();

    const match = await createSuggestedMatch({
      paymentId: payment.id,
      payableId: payment.payables[0]?.id ?? null,
      bankTransactionId: tx.id,
      amountCents: amount,
      confidence: score.score,
      band,
      reasons: [
        ...(aiReview ? [`OpenAI review suggestion: ${aiReview.reason} (manual confirmation required)`] : []),
        ...score.reasons,
        ...(txAmbiguous || paymentAmbiguous ? ["Ambiguous: multiple similar candidates"] : []),
      ],
      type: crossMonth ? "CROSS_MONTH" : score.amountExact ? "ONE_TO_ONE" : "PARTIAL",
    });

    if (canAuto) {
      try {
        await confirmMatch(user, match.id, { auto: true });
        autoConfirmed += 1;
        // Keep local scoring inputs consistent for later exception detection.
        tx.reconciledCents += amount;
        payment.verifiedCents += amount;
        confirmations.push({ paymentId: payment.id, bankTransactionId: tx.id, amountCents: amount });
      } catch {
        // Another concurrent confirmation won; leave the suggestion for review.
        suggested += 1;
      }
    } else {
      suggested += 1;
      if (txAmbiguous || paymentAmbiguous) ambiguous += 1;
    }
  }

  // Cap noisy suggestions: one transaction can have many identical-amount candidates.
  const suggestionGroups = await prisma.reconciliationMatch.groupBy({
    by: ["bankTransactionId"],
    where: {
      status: "SUGGESTED",
      bankTransaction: { bankAccount: { companyId: options.companyId } },
    },
    _count: { _all: true },
  });
  for (const group of suggestionGroups) {
    if (group._count._all <= 4) continue;
    const extras = await prisma.reconciliationMatch.findMany({
      where: { bankTransactionId: group.bankTransactionId, status: "SUGGESTED" },
      orderBy: { confidence: "desc" },
      skip: 4,
    });
    if (extras.length) {
      await prisma.reconciliationMatch.updateMany({
        where: { id: { in: extras.map((e) => e.id) } },
        data: { status: "REJECTED" },
      });
      suggested = Math.max(0, suggested - extras.length);
    }
  }

  const exceptionCount =
    (await detectPaymentExceptions(options.companyId, filteredPayments, options.year, options.month)) +
    (await detectBankOnlyExceptions(user, options.companyId, transactions, toleranceDays)) +
    (await detectDuplicatePayments(options.companyId, filteredPayments, options.year, options.month)) +
    (await processReversals(user, options.companyId, transactions));

  const unmatchedPayments = await prisma.payment.count({
    where: {
      companyId: options.companyId,
      state: { notIn: ["REVERSED", "FAILED"] },
      method: { not: "CASH" },
      allocations: {
        some: {
          payable: {
            companyId: options.companyId,
            store: accessibleStoreFilter(user) as never,
            OR: [
              { paymentStatus: { in: ["UNPAID", "PARTIALLY_PAID"] } },
              { bankStatus: { in: ["UNRECONCILED", "PARTIALLY_RECONCILED"] } },
            ],
          },
        },
        every: { payable: { store: accessibleStoreFilter(user) as never } },
      },
      OR: [
        { bankAccountId: null },
        { bankAccount: {
          companyId: options.companyId,
          ...(user.roleKey === "STORE_MANAGER" || user.storeIds.length > 0
            ? { storeId: { in: user.storeIds.length ? user.storeIds : ["__none__"] } }
            : {}),
        } },
      ],
    },
  });

  await writeAudit({
    userId: user.id,
    userEmail: user.email,
    action: "RECONCILIATION_RUN",
    entityType: "ReconciliationMatch",
    entityId: null,
    after: {
      companyId: options.companyId,
      bankAccountId: options.bankAccountId ?? null,
      year: options.year ?? null,
      month: options.month ?? null,
      autoConfirmed,
      suggested,
      ambiguous,
      aiReviewed: aiReviews.size,
      aiReviewStatus,
    },
  });

  return {
    paymentsScanned: filteredPayments.length,
    transactionsScanned: transactions.length,
    autoConfirmed,
    suggested,
    ambiguous,
    unmatchedPayments,
    unmatchedTransactions: transactions.filter((t) => t.reconciledCents >= t.debitCents).length === transactions.length ? 0 : transactions.filter((t) => t.reconciledCents < t.debitCents).length,
    exceptionsCreated: exceptionCount,
    aiReviewed: aiReviews.size,
    aiReviewStatus,
    confirmations,
  };
}

/**
 * Create the missing internal payment for a bank transaction and reconcile it.
 * Used to resolve "bank payment found but not recorded internally".
 */
export async function recordMissingBankPayment(
  user: AuthUser,
  input: {
    payableId: string;
    bankTransactionId: string;
    amountCents?: number;
    method?: "CHECK" | "ACH" | "ZELLE" | "CREDIT_CARD" | "DEBIT_CARD" | "WIRE" | "CASH" | "ONLINE" | "OTHER";
    notes: string;
  },
) {
  if (!hasPermission(user, PERMISSIONS.RECONCILIATION_APPROVE) || !hasPermission(user, PERMISSIONS.PAYMENT_CREATE)) {
    throw new ApiError(403, "You need reconciliation approval and payment creation access", "forbidden");
  }
  if (!input.notes.trim()) throw new ApiError(400, "Review notes are required", "invalid");
  const [payable, tx] = await Promise.all([
    prisma.payable.findUnique({ where: { id: input.payableId }, include: { store: true } }),
    prisma.bankTransaction.findUnique({
      where: { id: input.bankTransactionId },
      include: { bankAccount: true, statement: { select: { meta: true } } },
    }),
  ]);
  if (!payable) throw new ApiError(404, "Payable not found", "not_found");
  if (!tx) throw new ApiError(404, "Bank transaction not found", "not_found");
  assertCompanyAccess(user, payable.companyId);
  assertStoreAccess(user, payable.storeId);
  assertBankAccountAccess(user, tx.bankAccount);
  if (tx.bankAccount.companyId !== payable.companyId) throw new ApiError(400, "Payable and bank transaction belong to different companies", "wrong_company");
  if (tx.debitCents <= 0) throw new ApiError(400, "Only bank debits can be recorded as payments", "invalid");
  if (!payable.hasAmount || payable.cancelledAt) throw new ApiError(409, "This payable cannot accept a payment", "invalid_payable");

  const previousMatch = await prisma.reconciliationMatch.findFirst({
    where: {
      bankTransactionId: tx.id,
      status: "CONFIRMED",
      payment: { allocations: { some: { payableId: payable.id } } },
    },
    include: {
      payment: { include: { allocations: { include: { payable: { select: { storeId: true, companyId: true } } } } } },
    },
  });
  if (previousMatch?.payment) {
    assertCompanyAccess(user, previousMatch.payment.companyId);
    for (const allocation of previousMatch.payment.allocations) {
      if (allocation.payable.companyId !== previousMatch.payment.companyId) {
        throw new ApiError(409, "Payment contains a payable from a different company", "wrong_company");
      }
      assertStoreAccess(user, allocation.payable.storeId);
    }
    return { payment: previousMatch.payment, match: previousMatch, duplicate: true };
  }

  const amount = input.amountCents ?? Math.min(tx.debitCents - tx.reconciledCents, outstandingCents(payable));
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new ApiError(400, "No outstanding amount to pay", "invalid");
  if (amount > tx.debitCents - tx.reconciledCents || amount > outstandingCents(payable)) {
    throw new ApiError(409, "Payment exceeds the current bank or payable balance", "overpayment");
  }
  if ((input.method ?? "ACH") === "CASH") throw new ApiError(400, "A bank transaction cannot be recorded as a cash payment", "invalid_method");

  // The bank transaction ID acts as an idempotency key if a prior attempt
  // created the payment but failed before it could save the reconciliation.
  const transactionRef = tx.id;
  let payment = await prisma.payment.findFirst({
    where: {
      companyId: payable.companyId,
      bankAccountId: tx.bankAccountId,
      transactionRef,
      state: { notIn: ["REVERSED", "FAILED"] },
    },
    include: { allocations: true },
  });
  if (payment) {
    if (!payment.allocations.some((allocation) => allocation.payableId === payable.id)) {
      throw new ApiError(409, "This bank transaction is already linked to a different payable", "duplicate_transaction_ref");
    }
    if (input.amountCents !== undefined && input.amountCents !== payment.amountCents) {
      throw new ApiError(409, "This bank transaction already has a payment with a different amount", "duplicate_transaction_ref");
    }
  } else {
    const { recordPayment } = await import("@/server/services/payments");
    payment = await recordPayment(user, {
      payableIds: [payable.id],
      allocations: [{ payableId: payable.id, amountCents: amount }],
      amountCents: amount,
      paymentDate: tx.transactionDate,
      method: input.method ?? "ACH",
      bankAccountId: tx.bankAccountId,
      transactionRef,
      achReference: tx.reference,
      checkNumber: tx.checkNumber,
      memo: `Created from bank statement: ${tx.description}. ${input.notes}`,
      overrideDuplicate: false,
    });
  }
  const matchAmount = Math.min(amount, payment.amountCents - payment.verifiedCents, tx.debitCents - tx.reconciledCents);
  if (matchAmount <= 0) throw new ApiError(409, "This payment has no remaining balance to match", "over_allocated");

  const match = await createSuggestedMatch({
    paymentId: payment.id,
    payableId: payable.id,
    bankTransactionId: tx.id,
    amountCents: matchAmount,
    confidence: 95,
    band: "HIGH",
    reasons: ["Missing internal payment created from bank evidence", input.notes],
    type: "MISSING_PAYMENT",
  });
  const confirmedMatch = await confirmMatch(user, match.id);

  await prisma.reconciliationException.updateMany({
    where: {
      bankTransactionId: tx.id,
      type: "BANK_PAYMENT_NOT_RECORDED",
      status: { in: ["OPEN", "IN_REVIEW", "REOPENED"] },
    },
    data: {
      status: "RESOLVED",
      resolvedById: user.id,
      resolvedAt: new Date(),
      resolutionNotes: input.notes,
      resolutionAction: `Created payment ${payment.reference}`,
    },
  });

  return { payment, match: confirmedMatch };
}
