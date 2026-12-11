import { prisma } from "@/lib/db";
import { accessibleStoreFilter, canAccessStore, hasPermission, type AuthUser } from "@/lib/auth/access";
import { periodEnd, periodStart } from "@/lib/dates";
import { PERMISSIONS } from "@/lib/constants";
import { ApiError } from "@/lib/errors";
import { assertBankAccountAccess, assertCompanyAccess } from "@/server/access";
import { stateNamesForFilter } from "@/lib/us-states";

interface PaymentListFilters {
  companyId: string;
  storeState?: string;
  storeId?: string;
  method?: string;
  state?: string;
  bankAccountId?: string;
  year?: number;
  month?: number;
  from?: Date;
  to?: Date;
  search?: string;
  page?: number;
  pageSize?: number;
  unreconciledOnly?: boolean;
}

export async function listPayments(user: AuthUser, filters: PaymentListFilters) {
  assertCompanyAccess(user, filters.companyId);
  if (filters.storeId && !canAccessStore(user, filters.storeId)) {
    throw new ApiError(403, "You do not have access to this store", "store_forbidden");
  }
  const page = Math.max(1, filters.page ?? 1);
  const maxPageSize = filters.unreconciledOnly ? 500 : 200;
  const pageSize = Math.min(maxPageSize, Math.max(1, filters.pageSize ?? 50));
  const accessible = accessibleStoreFilter(user);
  const scopeClauses: Record<string, unknown>[] = [];
  if (accessible.id) scopeClauses.push({ id: accessible.id });
  if (filters.storeId) scopeClauses.push({ id: filters.storeId });
  if (filters.storeState === "__unassigned__") {
    scopeClauses.push({ OR: [{ state: null }, { state: "" }] });
  } else if (filters.storeState?.trim()) {
    scopeClauses.push({
      OR: stateNamesForFilter(filters.storeState).map((name) => ({ state: { equals: name, mode: "insensitive" as const } })),
    });
  }
  const scope = scopeClauses.length ? { AND: scopeClauses } : {};
  if (filters.bankAccountId) {
    const account = await prisma.bankAccount.findUnique({ where: { id: filters.bankAccountId } });
    if (!account) throw new ApiError(404, "Bank account not found", "not_found");
    if (account.companyId !== filters.companyId) {
      throw new ApiError(400, "Bank account belongs to a different company", "wrong_company");
    }
    assertBankAccountAccess(user, account);
  }
  const hasDateRange = Boolean(filters.from || filters.to);
  const searchClauses = filters.search
    ? [
        { reference: { contains: filters.search, mode: "insensitive" as const } },
        { memo: { contains: filters.search, mode: "insensitive" as const } },
        { checkNumber: { contains: filters.search, mode: "insensitive" as const } },
        { vendor: { is: { name: { contains: filters.search, mode: "insensitive" as const } } } },
        { employee: { is: { name: { contains: filters.search, mode: "insensitive" as const } } } },
      ]
    : [];
  const where = {
    companyId: filters.companyId,
    ...(filters.method ? { method: filters.method as never } : {}),
    ...(filters.state ? { state: filters.state as never } : {}),
    ...(filters.bankAccountId ? { bankAccountId: filters.bankAccountId } : {}),
    ...(hasDateRange
      ? {
          paymentDate: {
            ...(filters.from ? { gte: filters.from } : {}),
            ...(filters.to ? { lte: filters.to } : {}),
          },
        }
      : filters.year && filters.month
        ? { paymentDate: { gte: periodStart(filters.year, filters.month), lte: periodEnd(filters.year, filters.month) } }
        : {}),
    allocations: {
      some: { payable: { store: scope as never } },
      every: { payable: { store: scope as never } },
    },
    ...((filters.unreconciledOnly || searchClauses.length)
      ? {
          AND: [
            ...(filters.unreconciledOnly
              ? [{
                  ...(!filters.state ? { state: { notIn: ["REVERSED" as const, "FAILED" as const] } } : {}),
                  OR: [
                    { method: { not: "CASH" as const }, verifiedCents: { lt: prisma.payment.fields.amountCents } },
                    { method: "CASH" as const, cashVerifiedCents: { lt: prisma.payment.fields.amountCents } },
                  ],
                }]
              : []),
            ...(searchClauses.length ? [{ OR: searchClauses }] : []),
          ] as never,
        }
      : {}),
  };

  const [rows, total, summaryRows] = await Promise.all([
    prisma.payment.findMany({
      where,
      include: {
        vendor: { select: { id: true, name: true } },
        employee: { select: { id: true, name: true } },
        bankAccount: { select: { id: true, nickname: true, last4: true, type: true } },
        allocations: {
          include: { payable: { include: { store: { select: { id: true, name: true } }, category: { select: { name: true } } } } },
        },
        recordedBy: { select: { name: true } },
        attachments: { select: { id: true, fileName: true } },
      },
      orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.payment.count({ where }),
    prisma.payment.findMany({
      where,
      select: {
        state: true,
        method: true,
        amountCents: true,
        verifiedCents: true,
        cashVerifiedCents: true,
      },
    }),
  ]);

  const activeRows = filters.state
    ? summaryRows
    : summaryRows.filter((p) => p.state !== "REVERSED" && p.state !== "FAILED");
  const totals = {
    activeCount: activeRows.length,
    recordedCents: activeRows.reduce((s, p) => s + p.amountCents, 0),
    verifiedCents: activeRows.reduce((s, p) => s + Math.min(p.amountCents, p.verifiedCents + p.cashVerifiedCents), 0),
    cashVerifiedCents: activeRows.reduce((s, p) => s + Math.min(p.amountCents, p.cashVerifiedCents), 0),
    bankVerifiedCents: activeRows.reduce((s, p) => s + Math.min(p.amountCents, p.verifiedCents), 0),
    waitingCents: activeRows
      .filter((p) => p.method !== "CASH")
      .reduce((s, p) => s + Math.max(0, p.amountCents - p.verifiedCents), 0),
  };

  return {
    rows: rows.map((p) => ({
      id: p.id,
      reference: p.reference,
      paymentDate: p.paymentDate,
      method: p.method,
      state: p.state,
      approvalStatus: p.approvalStatus,
      amountCents: p.amountCents,
      verifiedCents: p.verifiedCents,
      cashVerifiedCents: p.cashVerifiedCents,
      unverifiedCents: p.method === "CASH" ? 0 : Math.max(0, p.amountCents - p.verifiedCents),
      checkNumber: p.checkNumber,
      memo: p.memo,
      vendor: p.vendor?.name ?? null,
      employee: p.employee?.name ?? null,
      bankAccountId: p.bankAccountId,
      bankAccount: p.bankAccount ? `${p.bankAccount.nickname} ••••${p.bankAccount.last4}` : null,
      achReference: p.achReference,
      transactionRef: p.transactionRef,
      recordedBy: p.recordedBy?.name ?? null,
      proofs: hasPermission(user, PERMISSIONS.ATTACHMENT_DOWNLOAD) ? p.attachments : [],
      allocations: p.allocations.map((a) => ({
        payableId: a.payableId,
        amountCents: a.amountCents,
        storeName: a.payable.store.name,
        category: a.payable.category.name,
        description: a.payable.description,
      })),
    })),
    total,
    page,
    pageSize,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
    totals,
  };
}
