import { prisma } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import type { AuthUser } from "@/lib/auth/access";
import { accessibleStoreFilter } from "@/lib/auth/access";
import {
  AGING_LABELS,
  agingBucket,
  daysOverdue,
  formatDateRangeLabel,
  monthName,
  periodEnd,
  periodLabel,
  periodStart,
} from "@/lib/dates";
import { awaitingClearanceCents, outstandingCents } from "@/server/services/payables";
import { derivePayableStatus, type DisplayStatus } from "@/lib/status";
import { assertBankAccountAccess, assertCompanyAccess } from "@/server/access";
import { ApiError } from "@/lib/errors";
import { stateNamesForFilter } from "@/lib/us-states";

export interface ReportFilters {
  companyId: string;
  state?: string;
  storeId?: string;
  year?: number;
  month?: number;
  from?: Date;
  to?: Date;
  categoryId?: string;
  status?: string;
  method?: string;
  bankAccountId?: string;
  search?: string;
  yearToDate?: boolean;
}

interface DashboardPaymentStageEntry {
  hasAmount: boolean;
  totalAmountCents: number;
  paidCents: number;
  verifiedCents: number;
  cashVerifiedCents?: number;
}

export function dashboardPaymentAmounts(p: DashboardPaymentStageEntry) {
  const recordedCents = Math.max(0, p.paidCents);
  const appliedCents = p.hasAmount && p.totalAmountCents > 0
    ? Math.min(recordedCents, p.totalAmountCents)
    : recordedCents;
  const confirmedCents = Math.min(
    appliedCents,
    Math.max(0, p.verifiedCents + (p.cashVerifiedCents ?? 0)),
  );
  return { recordedCents: appliedCents, confirmedCents, waitingCents: appliedCents - confirmedCents };
}

export function dashboardPaymentStageCounts(list: readonly DashboardPaymentStageEntry[]) {
  return {
    total: list.length,
    notPaid: list.filter((p) => p.paidCents <= 0).length,
    waiting: list.filter((p) => p.paidCents > 0 && dashboardPaymentAmounts(p).waitingCents > 0).length,
    confirmed: list.filter(
      (p) => p.paidCents > 0 && dashboardPaymentAmounts(p).waitingCents === 0,
    ).length,
  };
}

function scopedStore(user: AuthUser, storeId?: string, state?: string) {
  const accessible = accessibleStoreFilter(user);
  const clauses: Prisma.StoreWhereInput[] = [];
  if (accessible.id) clauses.push({ id: accessible.id });
  if (storeId) clauses.push({ id: storeId });
  if (state === "__unassigned__") clauses.push({ OR: [{ state: null }, { state: "" }] });
  else if (state?.trim()) {
    clauses.push({ OR: stateNamesForFilter(state).map((name) => ({ state: { equals: name, mode: "insensitive" } })) });
  }
  return clauses.length ? { AND: clauses } : {};
}

function formatReportPeriodLabel(filters: Pick<ReportFilters, "year" | "month" | "from" | "to">): string {
  if (filters.from && filters.to) return formatDateRangeLabel(filters.from, filters.to);
  if (filters.from || filters.to) {
    const boundary = filters.from ?? filters.to!;
    return formatDateRangeLabel(boundary, filters.to ?? boundary);
  }
  if (filters.year !== undefined && filters.month !== undefined) return periodLabel(filters.year, filters.month);
  if (filters.year !== undefined) return String(filters.year);
  return "All periods";
}

function periodWhere(filters: ReportFilters, user: AuthUser) {
  assertCompanyAccess(user, filters.companyId);
  if (filters.from && Number.isNaN(filters.from.getTime())) throw new ApiError(400, "Invalid report start date", "invalid_date");
  if (filters.to && Number.isNaN(filters.to.getTime())) throw new ApiError(400, "Invalid report end date", "invalid_date");
  if (filters.from && filters.to && filters.from > filters.to) throw new ApiError(400, "Report start date must be before end date", "invalid_date");
  if (filters.year !== undefined && (!Number.isInteger(filters.year) || filters.year < 2000 || filters.year > 2100)) {
    throw new ApiError(400, "Invalid report period", "invalid_period");
  }
  if (filters.month !== undefined && (!Number.isInteger(filters.month) || filters.month < 1 || filters.month > 12)) {
    throw new ApiError(400, "Invalid report period", "invalid_period");
  }
  const dateFilter =
    filters.from || filters.to
      ? {
          dueDate: {
            ...(filters.from ? { gte: filters.from } : {}),
            ...(filters.to ? { lte: filters.to } : {}),
          },
        }
      : filters.year !== undefined && filters.month !== undefined
        ? {
            billingYear: filters.year,
            billingMonth: filters.month,
          }
        : filters.year !== undefined
          ? { billingYear: filters.year }
          : {};
  return {
    companyId: filters.companyId,
    cancelledAt: null,
    ...dateFilter,
    store: scopedStore(user, filters.storeId, filters.state),
    ...(filters.categoryId ? { categoryId: filters.categoryId } : {}),
    ...(filters.search?.trim()
      ? {
          OR: [
            { description: { contains: filters.search.trim(), mode: "insensitive" as const } },
            { invoiceNumber: { contains: filters.search.trim(), mode: "insensitive" as const } },
            { store: { is: { name: { contains: filters.search.trim(), mode: "insensitive" as const } } } },
            { category: { is: { name: { contains: filters.search.trim(), mode: "insensitive" as const } } } },
            { vendor: { is: { name: { contains: filters.search.trim(), mode: "insensitive" as const } } } },
            { employee: { is: { name: { contains: filters.search.trim(), mode: "insensitive" as const } } } },
          ],
        }
      : {}),
  };
}

export async function getDashboardData(user: AuthUser, filters: ReportFilters) {
  const where = periodWhere(filters, user);
  const bankScope = filters.storeId || filters.state
    ? { store: scopedStore(user, filters.storeId, filters.state) }
    : user.roleKey === "STORE_MANAGER" || user.storeIds.length > 0
      ? { storeId: { in: user.storeIds.length ? user.storeIds : ["__none__"] } }
      : {};
  if (filters.bankAccountId) {
    const account = await prisma.bankAccount.findUnique({ where: { id: filters.bankAccountId } });
    if (!account) throw new ApiError(404, "Bank account not found", "not_found");
    if (account.companyId !== filters.companyId) throw new ApiError(400, "Bank account belongs to a different company", "wrong_company");
    assertBankAccountAccess(user, account);
  }
  const payables = await prisma.payable.findMany({
    where,
    include: {
      store: true,
      category: true,
      salaryRecord: { select: { periodIndex: true } },
      splitSalaryRecord: { select: { periodIndex: true } },
    },
    orderBy: { dueDate: "asc" },
  });

  const categories = await prisma.expenseCategory.findMany({ orderBy: { sortOrder: "asc" } });
  const rentCat = categories.find((c) => c.code === "RENT");
  const electricityCat = categories.find((c) => c.code === "ELECTRICITY");
  const internetCat = categories.find((c) => c.code === "INTERNET");
  const salaryCat = categories.find((c) => c.code === "SALARIES");

  let totalPayablesCents = 0;
  let totalPaidCents = 0;
  let totalVerifiedCents = 0;
  let confirmedPaymentsCents = 0;
  let waitingConfirmationCents = 0;
  let notPaidCents = 0;
  let outstandingCentsTotal = 0;
  let awaitingClearanceTotal = 0;
  let overdueCentsTotal = 0;
  let partiallyPaidCents = 0;
  let overpaidCents = 0;
  let awaitingAmountCount = 0;

  for (const p of payables) {
    if (!p.hasAmount) awaitingAmountCount += 1;
    totalPayablesCents += p.totalAmountCents;
    totalPaidCents += p.paidCents;
    totalVerifiedCents += p.verifiedCents + p.cashVerifiedCents;
    const obligationCents = Math.max(0, p.totalAmountCents);
    const paymentAmounts = dashboardPaymentAmounts(p);
    confirmedPaymentsCents += paymentAmounts.confirmedCents;
    waitingConfirmationCents += paymentAmounts.waitingCents;
    notPaidCents += Math.max(0, obligationCents - paymentAmounts.recordedCents);
    outstandingCentsTotal += outstandingCents(p);
    awaitingClearanceTotal += awaitingClearanceCents(p);
    if (p.obligationStatus === "OVERDUE") overdueCentsTotal += outstandingCents(p);
    if (p.paidCents > 0 && p.paidCents < p.totalAmountCents) partiallyPaidCents += p.paidCents;
    if (p.paidCents > p.totalAmountCents) overpaidCents += p.paidCents - p.totalAmountCents;
  }

  const employeeScope = scopedStore(user, filters.storeId, filters.state);
  const [storesCount, employeesCount] = await Promise.all([
    prisma.store.count({ where: { companyId: filters.companyId, ...employeeScope } }),
    prisma.employee.count({
      where: {
        status: "ACTIVE",
        OR: [
          { store: { companyId: filters.companyId, ...employeeScope } },
          { storeAssignments: { some: { effectiveTo: null, store: { companyId: filters.companyId, ...employeeScope } } } },
          ...(!filters.storeId && !filters.state
            ? [{ companyId: filters.companyId }]
            : filters.state === "__unassigned__" && !filters.storeId
              ? [{ companyId: filters.companyId, OR: [{ state: null }, { state: "" }] }]
              : filters.state?.trim() && !filters.storeId
                ? [{ companyId: filters.companyId, OR: stateNamesForFilter(filters.state).map((name) => ({ state: { equals: name, mode: "insensitive" as const } })) }]
                : []),
        ],
      },
    }),
  ]);

  const dateBounds =
    filters.from || filters.to
      ? {
          ...(filters.from ? { gte: filters.from } : {}),
          ...(filters.to ? { lte: filters.to } : {}),
        }
      : filters.year !== undefined && filters.month !== undefined
        ? { gte: periodStart(filters.year, filters.month), lte: periodEnd(filters.year, filters.month) }
        : filters.year !== undefined
          ? { gte: periodStart(filters.year, 1), lte: periodEnd(filters.year, 12) }
          : undefined;

  const bankTx = await prisma.bankTransaction.findMany({
    where: {
      bankAccount: { companyId: filters.companyId, ...bankScope, ...(filters.bankAccountId ? { id: filters.bankAccountId } : {}) },
      ...(dateBounds ? { transactionDate: dateBounds } : {}),
      debitCents: { gt: 0 },
      isInternalTransfer: false,
      status: { not: "EXCLUDED" },
    },
    select: { debitCents: true, reconciledCents: true },
  });
  const unmatchedBank = bankTx.filter((t) => t.reconciledCents < t.debitCents);
  const unmatchedBankValue = unmatchedBank.reduce((s, t) => s + (t.debitCents - t.reconciledCents), 0);

  const periodStoreScope = scopedStore(user, filters.storeId, filters.state);
  const periodPayments = await prisma.payment.findMany({
    where: {
      companyId: filters.companyId,
      state: { notIn: ["REVERSED", "FAILED"] },
      ...(dateBounds ? { paymentDate: dateBounds } : {}),
      ...(filters.bankAccountId ? { bankAccountId: filters.bankAccountId } : {}),
      allocations: {
        some: {
          payable: {
            cancelledAt: null,
            store: periodStoreScope,
            ...(filters.categoryId ? { categoryId: filters.categoryId } : {}),
          },
        },
        every: {
          payable: {
            store: periodStoreScope,
          },
        },
      },
    },
    select: {
      id: true,
      amountCents: true,
      verifiedCents: true,
      cashVerifiedCents: true,
      allocations: {
        select: {
          amountCents: true,
          payable: { select: { categoryId: true } },
        },
      },
    },
  });

  let recordedPaymentsCents = 0;
  let recordedPaymentCount = 0;
  let confirmedRecordedCents = 0;
  let confirmedRecordedCount = 0;
  for (const payment of periodPayments) {
    if (filters.categoryId) {
      const categoryAmount = payment.allocations
        .filter((allocation) => allocation.payable.categoryId === filters.categoryId)
        .reduce((sum, allocation) => sum + allocation.amountCents, 0);
      if (categoryAmount <= 0) continue;
      recordedPaymentCount += 1;
      recordedPaymentsCents += categoryAmount;
      const verified = Math.min(payment.amountCents, payment.verifiedCents + payment.cashVerifiedCents);
      confirmedRecordedCents += payment.amountCents > 0 ? Math.round((verified * categoryAmount) / payment.amountCents) : 0;
      if (verified >= payment.amountCents && payment.amountCents > 0) confirmedRecordedCount += 1;
    } else {
      recordedPaymentCount += 1;
      recordedPaymentsCents += payment.amountCents;
      const verified = Math.min(payment.amountCents, payment.verifiedCents + payment.cashVerifiedCents);
      confirmedRecordedCents += verified;
      if (verified >= payment.amountCents && payment.amountCents > 0) confirmedRecordedCount += 1;
    }
  }

  const rent = payables.filter((p) => p.categoryId === rentCat?.id);
  const electricity = payables.filter((p) => p.categoryId === electricityCat?.id);
  const internet = payables.filter((p) => p.categoryId === internetCat?.id);
  const salaries = payables.filter((p) => p.categoryId === salaryCat?.id);

  const CORE_DASHBOARD_CATEGORIES = new Set(["RENT", "ELECTRICITY", "INTERNET", "SALARIES"]);
  const categorySummaries = categories
    .map((c) => {
      const list = payables.filter((p) => p.categoryId === c.id);
      if (!CORE_DASHBOARD_CATEGORIES.has(c.code) && list.length === 0) return null;
      return {
        categoryId: c.id,
        code: c.code,
        name: c.name,
        totalCents: list.reduce((s, p) => s + p.totalAmountCents, 0),
        paidCents: list.reduce((s, p) => s + p.paidCents, 0),
        confirmedCents: list.reduce(
          (s, p) => s + Math.min(Math.max(0, p.totalAmountCents), Math.max(0, p.verifiedCents + p.cashVerifiedCents)),
          0,
        ),
        pendingCents: list.reduce((s, p) => s + outstandingCents(p), 0),
        totalCount: list.length,
        pendingCount: list.filter((p) => !p.hasAmount || outstandingCents(p) > 0).length,
        awaitingAmountCount: list.filter((p) => !p.hasAmount).length,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  const countStage = (list: typeof payables) => dashboardPaymentStageCounts(list);

  // Six-month trend ending at the selected period (or current month when viewing all periods).
  const now = new Date();
  const anchor = filters.to ?? filters.from;
  const trendAnchorYear = filters.year ?? anchor?.getFullYear() ?? now.getFullYear();
  const trendAnchorMonth = filters.month ?? (anchor ? anchor.getMonth() + 1 : now.getMonth() + 1);
  const trendPeriods: { year: number; month: number }[] = [];
  for (let i = 5; i >= 0; i -= 1) {
    const d = new Date(trendAnchorYear, trendAnchorMonth - 1 - i, 1);
    trendPeriods.push({ year: d.getFullYear(), month: d.getMonth() + 1 });
  }
  const trendPayables = await prisma.payable.findMany({
    where: {
      companyId: filters.companyId,
      cancelledAt: null,
      store: scopedStore(user, filters.storeId, filters.state),
      ...(filters.categoryId ? { categoryId: filters.categoryId } : {}),
      OR: trendPeriods.map((p) => ({ billingYear: p.year, billingMonth: p.month })),
    },
    select: {
      billingYear: true,
      billingMonth: true,
      totalAmountCents: true,
      paidCents: true,
      verifiedCents: true,
      cashVerifiedCents: true,
      hasAmount: true,
      categoryId: true,
    },
  });

  const monthly = trendPeriods.map((p) => {
    const rows = trendPayables.filter((r) => r.billingYear === p.year && r.billingMonth === p.month);
    const total = rows.reduce((s, r) => s + r.totalAmountCents, 0);
    const paid = rows.reduce((s, r) => s + Math.min(r.totalAmountCents, Math.max(0, r.paidCents)), 0);
    const verified = rows.reduce(
      (s, r) =>
        s +
        Math.min(
          r.totalAmountCents,
          Math.max(0, r.paidCents),
          Math.max(0, r.verifiedCents + r.cashVerifiedCents),
        ),
      0,
    );
    const outstanding = rows.reduce((s, r) => s + outstandingCents(r), 0);
    const salary = rows.filter((r) => r.categoryId === salaryCat?.id).reduce((s, r) => s + r.totalAmountCents, 0);
    return {
      year: p.year,
      month: p.month,
      label: `${monthName(p.month).slice(0, 3)} ${String(p.year).slice(2)}`,
      total,
      paid,
      verified,
      outstanding,
      salary,
    };
  });

  const categoryBreakdown = payables.reduce<Record<string, { name: string; total: number; paid: number; verified: number }>>(
    (acc, p) => {
      const key = p.category.name;
      acc[key] = acc[key] ?? { name: key, total: 0, paid: 0, verified: 0 };
      acc[key].total += p.totalAmountCents;
      acc[key].paid += p.paidCents;
      acc[key].verified += p.verifiedCents + p.cashVerifiedCents;
      return acc;
    },
    {},
  );
  const categorySeries = Object.values(categoryBreakdown).sort((a, b) => b.total - a.total);

  const storeBreakdown = payables.reduce<Record<string, { name: string; total: number; paid: number; outstanding: number }>>(
    (acc, p) => {
      const key = p.storeId;
      acc[key] = acc[key] ?? { name: p.store.name, total: 0, paid: 0, outstanding: 0 };
      acc[key].total += p.totalAmountCents;
      acc[key].paid += p.paidCents;
      acc[key].outstanding += outstandingCents(p);
      return acc;
    },
    {},
  );
  const storeSeries = Object.values(storeBreakdown).sort((a, b) => b.total - a.total);

  // Aging across all open balances (not restricted to the selected month).
  const openPayables = await prisma.payable.findMany({
    where: {
      companyId: filters.companyId,
      cancelledAt: null,
      hasAmount: true,
      store: scopedStore(user, filters.storeId, filters.state),
    },
    select: { totalAmountCents: true, paidCents: true, dueDate: true },
  });
  const aging = { NOT_DUE: 0, "1_30": 0, "31_60": 0, "61_90": 0, OVER_90: 0 } as Record<string, number>;
  for (const p of openPayables) {
    const outstanding = outstandingCents(p);
    if (outstanding <= 0) continue;
    aging[agingBucket(p.dueDate)] += outstanding;
  }
  const agingSeries = Object.entries(aging).map(([key, value]) => ({ bucket: AGING_LABELS[key], key, value }));

  const overdueRows = payables
    .filter((p) => p.obligationStatus === "OVERDUE")
    .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime());

  const summarizeTerm = (list: typeof salaries) => ({
    count: list.length,
    totalCents: list.reduce((s, p) => s + p.totalAmountCents, 0),
    paidCents: list.reduce((s, p) => s + p.paidCents, 0),
    pendingCents: list.reduce((s, p) => s + outstandingCents(p), 0),
  });
  const salarySummary = {
    term1: summarizeTerm(salaries.filter((p) => (p.salaryRecord?.periodIndex ?? p.splitSalaryRecord?.periodIndex) === 1)),
    term2: summarizeTerm(salaries.filter((p) => (p.salaryRecord?.periodIndex ?? p.splitSalaryRecord?.periodIndex) === 2)),
    legacy: summarizeTerm(salaries.filter((p) => !(p.salaryRecord ?? p.splitSalaryRecord) || (p.salaryRecord?.periodIndex ?? p.splitSalaryRecord?.periodIndex) === 0)),
    ...summarizeTerm(salaries),
  };

  return {
    period: {
      year: filters.year ?? null,
      month: filters.month ?? null,
      label: formatReportPeriodLabel(filters),
    },
    filters,
    salarySummary,
    metrics: {
      totalPayablesCents,
      totalPaidCents,
      totalVerifiedCents,
      confirmedPaymentsCents,
      waitingConfirmationCents,
      notPaidCents,
      outstandingCents: outstandingCentsTotal,
      awaitingClearanceCents: awaitingClearanceTotal,
      overdueCents: overdueCentsTotal,
      partiallyPaidCents,
      overpaidCents,
      unmatchedBankCount: unmatchedBank.length,
      unmatchedBankValue,
      recordedPaymentsCents,
      recordedPaymentCount,
      confirmedRecordedCents,
      confirmedRecordedCount,
      salaryObligationsCents: salaries.reduce((s, p) => s + p.totalAmountCents, 0),
      rentObligationsCents: rent.reduce((s, p) => s + p.totalAmountCents, 0),
      storesCount,
      employeesCount,
      awaitingAmountCount,
      payableCount: payables.length,
      paidCount: payables.filter((p) => p.paidCents > 0).length,
      verifiedCount: payables.filter(
        (p) => p.paidCents > 0 && dashboardPaymentAmounts(p).waitingCents === 0,
      ).length,
      awaitingCount: payables.filter(
        (p) => p.paidCents > 0 && dashboardPaymentAmounts(p).waitingCents > 0,
      ).length,
      overdueCount: overdueRows.length,
    },
    stageCounts: {
      all: countStage(payables),
      rent: countStage(rent),
      electricity: countStage(electricity),
      internet: countStage(internet),
      salaries: countStage(salaries),
    },
    categorySummaries,
    charts: {
      monthly,
      categorySeries,
      storeSeries,
      agingSeries,
    },
    overdue: overdueRows.slice(0, 8).map((p) => ({
      id: p.id,
      storeName: p.store.name,
      category: p.category.name,
      description: p.description,
      dueDate: p.dueDate,
      outstanding: outstandingCents(p),
      daysOverdue: daysOverdue(p.dueDate),
      status: derivePayableStatus(p),
    })),
  };
}

export interface PayableReportRow {
  id: string;
  storeName: string;
  category: string;
  vendor: string | null;
  employee: string | null;
  description: string;
  billingPeriod: string;
  invoiceNumber: string | null;
  dueDate: Date;
  totalAmountCents: number;
  paidCents: number;
  verifiedCents: number;
  cashVerifiedCents: number;
  outstandingCents: number;
  awaitingClearanceCents: number;
  obligationStatus: string;
  paymentStatus: string;
  bankStatus: string;
  status: DisplayStatus;
  daysOverdue: number;
  source: string;
}

export async function getPayableReportRows(
  user: AuthUser,
  filters: ReportFilters & { paymentStatus?: string; bankStatus?: string },
): Promise<PayableReportRow[]> {
  const where = {
    ...periodWhere(filters, user),
    ...(filters.paymentStatus ? { paymentStatus: filters.paymentStatus as never } : {}),
    ...(filters.bankStatus ? { bankStatus: filters.bankStatus as never } : {}),
  };
  const rows = await prisma.payable.findMany({
    where,
    include: { store: true, category: true, vendor: true, employee: true },
    orderBy: [{ store: { code: "asc" } }, { dueDate: "asc" }],
  });
  const result: PayableReportRow[] = [];
  for (const p of rows) {
    const status = derivePayableStatus(p);
    if (filters.status) {
      if (filters.status === "PAID") {
        if (p.paidCents <= 0) continue;
      } else if (filters.status === "UNPAID") {
        if (outstandingCents(p) <= 0) continue;
      } else if (filters.status !== status) {
        continue;
      }
    }
    result.push({
      id: p.id,
      storeName: p.store.name,
      category: p.category.name,
      vendor: p.vendor?.name ?? null,
      employee: p.employee?.name ?? null,
      description: p.description,
      billingPeriod: periodLabel(p.billingYear, p.billingMonth),
      invoiceNumber: p.invoiceNumber,
      dueDate: p.dueDate,
      totalAmountCents: p.totalAmountCents,
      paidCents: p.paidCents,
      verifiedCents: p.verifiedCents,
      cashVerifiedCents: p.cashVerifiedCents,
      outstandingCents: outstandingCents(p),
      awaitingClearanceCents: awaitingClearanceCents(p),
      obligationStatus: p.obligationStatus,
      paymentStatus: p.paymentStatus,
      bankStatus: p.bankStatus,
      status,
      daysOverdue: p.obligationStatus === "OVERDUE" ? daysOverdue(p.dueDate) : 0,
      source: p.source,
    });
  }
  return result;
}

export function summarizeRows(rows: PayableReportRow[]) {
  return {
    count: rows.length,
    total: rows.reduce((s, r) => s + r.totalAmountCents, 0),
    paid: rows.reduce((s, r) => s + r.paidCents, 0),
    verified: rows.reduce((s, r) => s + r.verifiedCents + r.cashVerifiedCents, 0),
    outstanding: rows.reduce((s, r) => s + r.outstandingCents, 0),
    awaiting: rows.reduce((s, r) => s + r.awaitingClearanceCents, 0),
  };
}

export async function getAgingReport(
  user: AuthUser,
  filters: Pick<ReportFilters, "companyId" | "state" | "storeId" | "categoryId">,
) {
  assertCompanyAccess(user, filters.companyId);
  const payables = await prisma.payable.findMany({
    where: {
      companyId: filters.companyId,
      cancelledAt: null,
      hasAmount: true,
      store: scopedStore(user, filters.storeId, filters.state),
      ...(filters.categoryId ? { categoryId: filters.categoryId } : {}),
    },
    include: { store: true, category: true },
  });
  const buckets = ["NOT_DUE", "1_30", "31_60", "61_90", "OVER_90"] as const;
  const byStore = new Map<
    string,
    { storeName: string; buckets: Record<string, number>; total: number; months: number }
  >();
  for (const p of payables) {
    const outstanding = outstandingCents(p);
    if (outstanding <= 0) continue;
    const bucket = agingBucket(p.dueDate);
    const entry =
      byStore.get(p.storeId) ??
      { storeName: p.store.name, buckets: { NOT_DUE: 0, "1_30": 0, "31_60": 0, "61_90": 0, OVER_90: 0 }, total: 0, months: 0 };
    entry.buckets[bucket] += outstanding;
    entry.total += outstanding;
    if (bucket !== "NOT_DUE") entry.months += 1;
    byStore.set(p.storeId, entry);
  }
  const rows = [...byStore.values()].sort((a, b) => b.total - a.total);
  const totals = { NOT_DUE: 0, "1_30": 0, "31_60": 0, "61_90": 0, OVER_90: 0, total: 0 };
  for (const row of rows) {
    for (const b of buckets) totals[b] += row.buckets[b];
    totals.total += row.total;
  }
  return { rows, totals, buckets: buckets.map((b) => ({ key: b, label: AGING_LABELS[b] })) };
}

export interface MatrixCell {
  total: number;
  paid: number;
  verified: number;
  awaiting: number;
  outstanding: number;
  count: number;
  status: DisplayStatus | "NONE";
}

export interface MatrixRow {
  storeId: string;
  storeName: string;
  cells: Record<string, MatrixCell>;
  totals: MatrixCell;
}

const MATRIX_COLUMNS = [
  { key: "rent", label: "Rent", code: "RENT" },
  { key: "electricity", label: "Electricity", code: "ELECTRICITY" },
  { key: "internet", label: "Internet", code: "INTERNET" },
  { key: "alarm", label: "Alarm", code: "ALARM" },
  { key: "salaries", label: "Salaries", code: "SALARIES" },
  { key: "other", label: "Other Expenses", code: null },
];

function emptyCell(): MatrixCell {
  return { total: 0, paid: 0, verified: 0, awaiting: 0, outstanding: 0, count: 0, status: "NONE" };
}

export async function getExpenseMatrix(user: AuthUser, filters: ReportFilters) {
  const payables = await prisma.payable.findMany({
    where: periodWhere({ ...filters, categoryId: undefined }, user),
    include: { store: true, category: true },
  });
  const categories = await prisma.expenseCategory.findMany({ orderBy: { sortOrder: "asc" } });
  const codeByCategoryId = new Map(categories.map((c) => [c.id, c.code]));
  const stores = await prisma.store.findMany({
    where: { companyId: filters.companyId, ...scopedStore(user, filters.storeId, filters.state) },
    orderBy: { code: "asc" },
  });

  const activeStoreIds = new Set(stores.filter((s) => s.status === "ACTIVE").map((s) => s.id));
  const rows: MatrixRow[] = stores.map((store) => ({
    storeId: store.id,
    storeName: store.name,
    cells: Object.fromEntries(MATRIX_COLUMNS.map((c) => [c.key, emptyCell()])),
    totals: emptyCell(),
  }));
  const rowByStore = new Map(rows.map((r) => [r.storeId, r]));
  const cellUrgency = new WeakMap<MatrixCell, { overdue: boolean; due: boolean }>();

  for (const p of payables) {
    const row = rowByStore.get(p.storeId);
    if (!row) continue;
    const code = codeByCategoryId.get(p.categoryId) ?? "OTHER";
    const column = MATRIX_COLUMNS.find((c) => c.code === code) ?? MATRIX_COLUMNS.find((c) => c.key === "other")!;
    const target = row.cells[column.key];
    const add = (cell: MatrixCell) => {
      cell.total += p.totalAmountCents;
      cell.paid += p.paidCents;
      cell.verified += p.verifiedCents + p.cashVerifiedCents;
      cell.awaiting += awaitingClearanceCents(p);
      cell.outstanding += outstandingCents(p);
      cell.count += 1;
      if (outstandingCents(p) > 0) {
        const current = cellUrgency.get(cell) ?? { overdue: false, due: false };
        if (p.obligationStatus === "OVERDUE") current.overdue = true;
        if (p.obligationStatus === "DUE") current.due = true;
        cellUrgency.set(cell, current);
      }
    };
    add(target);
    add(row.totals);
  }

  const statusFor = (cell: MatrixCell): DisplayStatus | "NONE" => {
    if (cell.count === 0) return "NONE";
    if (cell.total === 0 && cell.count > 0) return "AWAITING_AMOUNT";
    if (cell.verified >= cell.total && cell.total > 0) return "BANK_VERIFIED";
    if (cell.paid >= cell.total && cell.total > 0) return "MARKED_PAID";
    if (cell.paid > 0) return "PARTIALLY_PAID";
    const flags = cellUrgency.get(cell);
    if (flags?.overdue) return "OVERDUE";
    if (flags?.due) return "DUE";
    return cell.outstanding > 0 ? "UPCOMING" : "NONE";
  };
  const visibleRows = rows.filter((row) => row.totals.count > 0 || activeStoreIds.has(row.storeId));
  for (const row of visibleRows) {
    for (const key of Object.keys(row.cells)) row.cells[key].status = statusFor(row.cells[key]);
    row.totals.status = statusFor(row.totals);
  }

  const columnTotals = Object.fromEntries(MATRIX_COLUMNS.map((c) => [c.key, emptyCell()]));
  const grand = emptyCell();
  for (const row of visibleRows) {
    for (const column of MATRIX_COLUMNS) {
      const source = row.cells[column.key];
      const target = columnTotals[column.key];
      target.total += source.total;
      target.paid += source.paid;
      target.verified += source.verified;
      target.awaiting += source.awaiting;
      target.outstanding += source.outstanding;
      target.count += source.count;
    }
    grand.total += row.totals.total;
    grand.paid += row.totals.paid;
    grand.verified += row.totals.verified;
    grand.awaiting += row.totals.awaiting;
    grand.outstanding += row.totals.outstanding;
    grand.count += row.totals.count;
  }

  return {
    columns: MATRIX_COLUMNS,
    rows: visibleRows,
    columnTotals,
    grand,
    period: {
      year: filters.year ?? null,
      month: filters.month ?? null,
      label: formatReportPeriodLabel(filters),
    },
  };
}

export async function getStoreFinancialProfile(user: AuthUser, storeId: string) {
  const store = await prisma.store.findFirst({
    where: { id: storeId, ...accessibleStoreFilter(user) },
    select: {
      id: true,
      companyId: true,
      name: true,
      city: true,
      state: true,
      status: true,
      manager: { select: { name: true } },
      employees: { where: { status: "ACTIVE" }, select: { id: true, name: true } },
      employeeAssignments: {
        where: { effectiveTo: null, employee: { status: "ACTIVE" } },
        select: { employee: { select: { id: true, name: true } } },
      },
      recurring: {
        where: { active: true },
        select: { id: true, name: true, category: { select: { name: true } }, vendor: { select: { name: true } } },
      },
      payables: {
        where: { cancelledAt: null },
        orderBy: { dueDate: "desc" },
        select: {
          id: true,
          totalAmountCents: true,
          paidCents: true,
          verifiedCents: true,
          cashVerifiedCents: true,
          dueDate: true,
          obligationStatus: true,
          billingYear: true,
          billingMonth: true,
        },
      },
    },
  });
  if (!store) return null;
  assertCompanyAccess(user, store.companyId);
  const employeeMap = new Map<string, { id: string; name: string }>();
  for (const emp of store.employees) employeeMap.set(emp.id, emp);
  for (const assignment of store.employeeAssignments) employeeMap.set(assignment.employee.id, assignment.employee);
  const uniqueEmployees = [...employeeMap.values()].sort((a, b) => a.name.localeCompare(b.name));
  const outstanding = store.payables.reduce((s, p) => s + outstandingCents(p), 0);
  const overdue = store.payables.filter((p) => p.obligationStatus === "OVERDUE");
  const verified = store.payables.reduce((s, p) => s + p.verifiedCents + p.cashVerifiedCents, 0);
  const monthly = new Map<string, number>();
  for (const p of store.payables) {
    const key = `${p.billingYear}-${String(p.billingMonth).padStart(2, "0")}`;
    monthly.set(key, (monthly.get(key) ?? 0) + p.totalAmountCents);
  }

  const allocations = await prisma.paymentAllocation.aggregate({
    where: {
      payable: { storeId, cancelledAt: null },
      payment: { state: { notIn: ["REVERSED", "FAILED"] } },
    },
    _sum: { amountCents: true },
  });

  return {
    store: {
      id: store.id,
      companyId: store.companyId,
      name: store.name,
      city: store.city,
      state: store.state,
      status: store.status,
      manager: store.manager,
      employees: uniqueEmployees,
      recurring: store.recurring,
    },
    summary: {
      outstandingCents: outstanding,
      overdueCents: overdue.reduce((s, p) => s + outstandingCents(p), 0),
      overdueCount: overdue.length,
      verifiedCents: verified,
      recordedCents: allocations._sum.amountCents ?? 0,
      payableCount: store.payables.length,
    },
    monthly: [...monthly.entries()]
      .sort()
      .slice(-12)
      .map(([key, value]) => ({ key, value })),
  };
}

export async function getMonthlyExpenseComparison(
  user: AuthUser,
  companyId: string,
  year: number,
  month: number,
  filters: Pick<ReportFilters, "state" | "storeId"> = {},
) {
  assertCompanyAccess(user, companyId);
  if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new ApiError(400, "Invalid comparison period", "invalid_period");
  }
  const periods = [0, 1, 2, 3].map((i) => {
    const d = new Date(year, month - 1 - i, 1);
    return { year: d.getFullYear(), month: d.getMonth() + 1 };
  });
  const payables = await prisma.payable.findMany({
    where: {
      companyId,
      cancelledAt: null,
      store: scopedStore(user, filters.storeId, filters.state),
      OR: periods.map((p) => ({ billingYear: p.year, billingMonth: p.month })),
    },
    include: { category: true, store: true },
  });
  const rows = periods.map((p) => {
    const list = payables.filter((x) => x.billingYear === p.year && x.billingMonth === p.month);
    return {
      ...p,
      label: periodLabel(p.year, p.month),
      total: list.reduce((s, x) => s + x.totalAmountCents, 0),
      paid: list.reduce((s, x) => s + x.paidCents, 0),
      verified: list.reduce((s, x) => s + x.verifiedCents + x.cashVerifiedCents, 0),
      outstanding: list.reduce((s, x) => s + outstandingCents(x), 0),
    };
  });
  return { rows, categories: [...new Set(payables.map((p) => p.category.name))] };
}

export async function getReconciliationOverview(user: AuthUser, companyId: string) {
  assertCompanyAccess(user, companyId);
  const scopedBanks = user.roleKey === "STORE_MANAGER" || user.storeIds.length > 0
    ? { storeId: { in: user.storeIds.length ? user.storeIds : ["__none__"] } }
    : {};
  const scopedStores = scopedStore(user);
  const restrictedByStore = user.roleKey === "STORE_MANAGER" || user.storeIds.length > 0;
  const [matches, exceptions, unmatched, statements] = await Promise.all([
    prisma.reconciliationMatch.findMany({
      where: {
        bankTransaction: { bankAccount: { companyId, ...scopedBanks } },
        NOT: {
          status: "SUGGESTED",
          OR: [
            { bankTransaction: { status: { in: ["RECONCILED", "EXCLUDED"] } } },
            { payment: { state: { in: ["REVERSED", "FAILED"] } } },
          ],
        },
        ...(restrictedByStore
          ? {
              OR: [
                {
                  payment: {
                    allocations: {
                      some: { payable: { store: scopedStores } },
                      every: { payable: { store: scopedStores } },
                    },
                  },
                },
                { paymentId: null },
              ],
            }
          : {}),
      },
      include: {
        payment: true,
        bankTransaction: { include: { bankAccount: true, statement: { select: { id: true, meta: true } } } },
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.reconciliationException.findMany({
      where: {
        companyId,
        status: { in: ["OPEN", "IN_REVIEW", "REOPENED"] },
        ...(restrictedByStore ? { OR: [{ storeId: { in: user.storeIds } }] } : {}),
      },
      include: {
        store: true,
        payable: true,
        payment: true,
        bankTransaction: { include: { bankAccount: true, statement: { select: { id: true, meta: true } } } },
      },
      orderBy: [{ severity: "desc" }, { identifiedAt: "desc" }],
    }),
    prisma.bankTransaction.findMany({
      where: {
        bankAccount: { companyId, ...scopedBanks },
        status: { in: ["UNRECONCILED", "PARTIALLY_RECONCILED"] },
        debitCents: { gt: 0 },
        isInternalTransfer: false,
      },
      include: { bankAccount: true, statement: { select: { id: true, meta: true } } },
      orderBy: { transactionDate: "desc" },
    }),
    prisma.bankStatement.findMany({
      where: { bankAccount: { companyId, ...scopedBanks } },
      include: { bankAccount: true, _count: { select: { transactions: true } } },
      orderBy: { periodStart: "desc" },
    }),
  ]);
  return { matches, exceptions, unmatched, statements };
}
