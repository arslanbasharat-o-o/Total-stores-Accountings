import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { accessibleStoreFilter, canAccessStore, type AuthUser } from "@/lib/auth/access";
import { periodLabel } from "@/lib/dates";
import { derivePayableStatus } from "@/lib/status";
import { awaitingClearanceCents, outstandingCents } from "@/server/services/payables";
import { assertCompanyAccess } from "@/server/access";
import { stateNamesForFilter } from "@/lib/us-states";

interface PayableListFilters {
  companyId: string;
  storeState?: string;
  storeId?: string;
  categoryId?: string;
  year?: number;
  month?: number;
  from?: Date;
  to?: Date;
  status?: string;
  search?: string;
  page?: number;
  pageSize?: number;
  sort?: string;
  dir?: "asc" | "desc";
}

function storeScope(user: AuthUser, storeId?: string, storeState?: string) {
  const accessible = accessibleStoreFilter(user);
  const clauses: Record<string, unknown>[] = [];
  if (accessible.id) clauses.push({ id: accessible.id });
  if (storeId) {
    if (!canAccessStore(user, storeId)) throw new ApiError(403, "You do not have access to this store", "store_forbidden");
    clauses.push({ id: storeId });
  }
  if (storeState === "__unassigned__") {
    clauses.push({ OR: [{ state: null }, { state: "" }] });
  } else if (storeState?.trim()) {
    clauses.push({ OR: stateNamesForFilter(storeState).map((name) => ({ state: { equals: name, mode: "insensitive" as const } })) });
  }
  return clauses.length ? { AND: clauses } : {};
}

export async function listPayables(user: AuthUser, filters: PayableListFilters) {
  assertCompanyAccess(user, filters.companyId);
  const page = Math.max(1, filters.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, filters.pageSize ?? 50));
  const hasDateRange = Boolean(filters.from || filters.to);
  const where = {
    companyId: filters.companyId,
    cancelledAt: null,
    store: storeScope(user, filters.storeId, filters.storeState),
    ...(filters.categoryId ? { categoryId: filters.categoryId } : {}),
    ...(hasDateRange
      ? {
          dueDate: {
            ...(filters.from ? { gte: filters.from } : {}),
            ...(filters.to ? { lte: filters.to } : {}),
          },
        }
      : {
          ...(filters.year ? { billingYear: filters.year } : {}),
          ...(filters.month ? { billingMonth: filters.month } : {}),
        }),
    ...(filters.search
      ? {
          OR: [
            { description: { contains: filters.search, mode: "insensitive" as const } },
            { invoiceNumber: { contains: filters.search, mode: "insensitive" as const } },
            { store: { is: { code: { contains: filters.search, mode: "insensitive" as const } } } },
            { vendor: { is: { name: { contains: filters.search, mode: "insensitive" as const } } } },
          ],
        }
      : {}),
  };

  const all = await prisma.payable.findMany({
    where,
    include: {
      store: { select: { id: true, name: true } },
      category: { select: { id: true, code: true, name: true } },
      vendor: { select: { id: true, name: true } },
      employee: { select: { id: true, name: true } },
      _count: { select: { allocations: true } },
    },
    orderBy: { dueDate: "asc" },
  });

  const mapped = all.map((p) => ({
    id: p.id,
    storeId: p.storeId,
    storeName: p.store.name,
    categoryId: p.categoryId,
    category: p.category.name,
    categoryCode: p.category.code,
    vendor: p.vendor?.name ?? null,
    employee: p.employee?.name ?? null,
    description: p.description,
    billingPeriod: periodLabel(p.billingYear, p.billingMonth),
    billingYear: p.billingYear,
    billingMonth: p.billingMonth,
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
    hasAmount: p.hasAmount,
    source: p.source,
    duplicateSuspected: p.duplicateSuspected,
    status: derivePayableStatus(p),
    paymentCount: p._count.allocations,
  }));

  const statusFiltered = filters.status ? mapped.filter((row) => row.status === filters.status || row.paymentStatus === filters.status || row.bankStatus === filters.status) : mapped;

  const sortKey = filters.sort ?? "dueDate";
  const dir = filters.dir ?? "asc";
  statusFiltered.sort((a, b) => {
    const av = (a as unknown as Record<string, unknown>)[sortKey];
    const bv = (b as unknown as Record<string, unknown>)[sortKey];
    if (av instanceof Date && bv instanceof Date) return dir === "asc" ? av.getTime() - bv.getTime() : bv.getTime() - av.getTime();
    if (typeof av === "number" && typeof bv === "number") return dir === "asc" ? av - bv : bv - av;
    return dir === "asc" ? String(av ?? "").localeCompare(String(bv ?? "")) : String(bv ?? "").localeCompare(String(av ?? ""));
  });

  const total = statusFiltered.length;
  const start = (page - 1) * pageSize;
  return {
    rows: statusFiltered.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
    totals: {
      total: statusFiltered.reduce((s, r) => s + r.totalAmountCents, 0),
      paid: statusFiltered.reduce((s, r) => s + r.paidCents, 0),
      verified: statusFiltered.reduce((s, r) => s + r.verifiedCents + r.cashVerifiedCents, 0),
      outstanding: statusFiltered.reduce((s, r) => s + r.outstandingCents, 0),
      awaiting: statusFiltered.reduce((s, r) => s + r.awaitingClearanceCents, 0),
    },
  };
}

export async function getPayableDetail(user: AuthUser, payableId: string) {
  const payable = await prisma.payable.findUnique({
    where: { id: payableId },
    include: {
      store: true,
      category: true,
      vendor: { include: { aliases: true } },
      employee: true,
      recurringTemplate: true,
      salaryRecord: true,
      adjustments: { orderBy: { createdAt: "desc" } },
      allocations: {
        include: {
          payment: {
            include: {
              bankAccount: true,
              recordedBy: { select: { name: true } },
              approvedBy: { select: { name: true } },
              reconciliations: { include: { bankTransaction: true } },
            },
          },
        },
        orderBy: { createdAt: "desc" },
      },
      attachments: true,
    },
  });
  if (!payable) throw new ApiError(404, "Payable not found", "not_found");
  assertCompanyAccess(user, payable.companyId);
  if (!canAccessStore(user, payable.storeId)) {
    throw new ApiError(403, "You do not have access to this store", "store_forbidden");
  }
  return {
    ...payable,
    status: derivePayableStatus(payable),
    outstandingCents: outstandingCents(payable),
    awaitingClearanceCents: awaitingClearanceCents(payable),
  };
}
