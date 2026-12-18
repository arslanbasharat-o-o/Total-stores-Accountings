import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { accessibleStoreFilter, canAccessStore, canViewColumn, hasCategoryPermission, hasPermission, hasSalaryPermission, type AuthUser } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { dueDateFor, periodEnd, periodLabel, periodStart } from "@/lib/dates";
import { derivePayableStatus } from "@/lib/status";
import { createPayable, awaitingClearanceCents, outstandingCents } from "@/server/services/payables";
import { assertCompanyAccess } from "@/server/access";
import { stateNamesForFilter } from "@/lib/us-states";
import { decryptPrivateField, privateFieldEncryptionAvailable } from "@/server/security/private-fields";
import { storeIsAvailableForPeriod } from "@/server/services/store-period";
import { normalizeFinancialInstitutionName } from "@/lib/financial-institution";

interface StorePayeeSummary {
  landlordCompany: string | null;
  landlordName: string | null;
  landlordInfo: string | null;
  landlordBankName: string | null;
  landlordBankAccount: string | null;
  landlordBankRouting: string | null;
  landlordBank: string | null;
  electricityProvider: string | null;
  electricityAccount: string | null;
  electricityLogin: string | null;
  internetProvider: string | null;
  internetAccount: string | null;
  internetUsername: string | null;
  securityProvider: string | null;
  securityAccount: string | null;
  operatingBankName: string | null;
  operatingBankAccount: string | null;
  operatingBankRouting: string | null;
}

function cleanStr(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const t = value.trim();
  return t || null;
}

function parseStorePayeeSummary(storeId: string, dataEncrypted: string | null | undefined): StorePayeeSummary | null {
  if (!dataEncrypted || !privateFieldEncryptionAvailable()) return null;
  try {
    const json = decryptPrivateField(dataEncrypted, `store:${storeId}:business-details`);
    if (!json) return null;
    const raw = JSON.parse(json) as Record<string, unknown>;
    const bankNameValue = cleanStr(raw.landlordBankName);
    const bankName = bankNameValue ? normalizeFinancialInstitutionName(bankNameValue) : null;
    const bankAcc = cleanStr(raw.landlordBankAccount);
    const bankRouting = cleanStr(raw.landlordBankRouting);
    const operatingBankName = cleanStr(raw.operatingBankName);
    const landlordBank = [bankName, bankAcc].filter(Boolean).join(" ") || null;
    const electricityAccount = cleanStr(raw.electricityAccount);
    const internetAccount = cleanStr(raw.internetAccount) ?? cleanStr(raw.spectrumAccount);
    const securityAccount = cleanStr(raw.securityAccount);
    return {
      landlordCompany: cleanStr(raw.landlordPayee),
      landlordName: cleanStr(raw.landlordContact) ?? cleanStr(raw.landlordInfo),
      landlordInfo: cleanStr(raw.landlordInfo),
      landlordBankName: bankName,
      landlordBankAccount: bankAcc,
      landlordBankRouting: bankRouting,
      landlordBank,
      electricityProvider: cleanStr(raw.electricityProvider),
      electricityAccount,
      electricityLogin: cleanStr(raw.electricityLogin),
      internetProvider: cleanStr(raw.internetProvider),
      internetAccount,
      internetUsername: cleanStr(raw.internetUsername),
      securityProvider: cleanStr(raw.securityProvider),
      securityAccount,
      operatingBankName: operatingBankName ? normalizeFinancialInstitutionName(operatingBankName) : null,
      operatingBankAccount: cleanStr(raw.operatingBankAccount),
      operatingBankRouting: cleanStr(raw.operatingBankRouting),
    };
  } catch {
    return null;
  }
}

async function loadStorePayeeMap(user: AuthUser, storeIds: string[]) {
  const map = new Map<string, StorePayeeSummary>();
  if (!storeIds.length || !hasPermission(user, PERMISSIONS.STORE_DETAILS_MANAGE) || !privateFieldEncryptionAvailable()) {
    return map;
  }
  const profiles = await prisma.storeBusinessProfile.findMany({
    where: { storeId: { in: Array.from(new Set(storeIds)) } },
    select: { storeId: true, dataEncrypted: true },
  });
  for (const profile of profiles) {
    const summary = parseStorePayeeSummary(profile.storeId, profile.dataEncrypted);
    if (summary) map.set(profile.storeId, summary);
  }
  return map;
}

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
  openOnly?: boolean;
  readyToPayOnly?: boolean;
  page?: number;
  pageSize?: number;
  sort?: string;
  dir?: "asc" | "desc";
}

interface BillingPeriod {
  year: number;
  month: number;
  start: Date;
  end: Date;
}

const MONTHLY_DRAFT_CATEGORY_CODES = new Set(["RENT", "ELECTRICITY", "INTERNET"]);

function requestedBillingPeriods(filters: Pick<PayableListFilters, "year" | "month" | "from" | "to">): BillingPeriod[] {
  if (filters.from || filters.to) {
    const rawFrom = filters.from ?? filters.to!;
    const rawTo = filters.to ?? filters.from!;
    const from = rawFrom.getTime() <= rawTo.getTime() ? rawFrom : rawTo;
    const to = rawFrom.getTime() <= rawTo.getTime() ? rawTo : rawFrom;
    const cursor = new Date(from.getFullYear(), from.getMonth(), 1);
    const end = new Date(to.getFullYear(), to.getMonth(), 1);
    const periods: BillingPeriod[] = [];
    while (cursor <= end && periods.length < 120) {
      const year = cursor.getFullYear();
      const month = cursor.getMonth() + 1;
      periods.push({ year, month, start: periodStart(year, month), end: periodEnd(year, month) });
      cursor.setMonth(cursor.getMonth() + 1);
    }
    return periods;
  }
  if (filters.year && filters.month) {
    return [{
      year: filters.year,
      month: filters.month,
      start: periodStart(filters.year, filters.month),
      end: periodEnd(filters.year, filters.month),
    }];
  }
  return [];
}

function matchesDraftSearch(search: string | undefined, values: (string | null | undefined)[]) {
  if (!search) return true;
  const term = search.trim().toLowerCase();
  if (!term) return true;
  return values.some((value) => value?.toLowerCase().includes(term));
}

function payeeFields(
  code: string | null | undefined,
  storePayee: StorePayeeSummary | null,
  vendorName: string | null,
  employeeName: string | null,
  notes: string | null,
) {
  const landlordCompany = code === "RENT" ? storePayee?.landlordCompany ?? null : null;
  const landlordName = code === "RENT" ? storePayee?.landlordName ?? null : null;
  const landlordInfo = code === "RENT" ? storePayee?.landlordInfo ?? null : null;
  const landlordBankName = code === "RENT" ? storePayee?.landlordBankName ?? null : null;
  const landlordBankAccount = code === "RENT" ? storePayee?.landlordBankAccount ?? null : null;
  const landlordBankRouting = code === "RENT" ? storePayee?.landlordBankRouting ?? null : null;
  const landlordBank = code === "RENT" ? storePayee?.landlordBank ?? null : null;
  const payeeName =
    code === "RENT"
      ? landlordCompany ?? landlordName ?? vendorName
      : code === "ELECTRICITY"
        ? storePayee?.electricityProvider ?? vendorName
        : code === "INTERNET"
          ? storePayee?.internetProvider ?? vendorName
          : code === "ALARM"
            ? storePayee?.securityProvider ?? vendorName
            : code === "SALARIES"
              ? employeeName ?? vendorName
              : vendorName ?? employeeName;
  const payeeAccount =
    code === "RENT"
      ? landlordBank
      : code === "ELECTRICITY"
        ? storePayee?.electricityAccount ?? null
        : code === "INTERNET"
          ? storePayee?.internetAccount ?? null
          : code === "ALARM"
            ? storePayee?.securityAccount ?? null
            : null;
  const payeeOtherInfo =
    code === "RENT"
      ? landlordInfo && landlordInfo !== landlordName ? landlordInfo : notes
      : code === "ELECTRICITY"
        ? storePayee?.electricityLogin ?? notes
        : code === "INTERNET"
          ? storePayee?.internetUsername ?? notes
          : notes;

  return {
    landlordCompany,
    landlordName,
    landlordInfo,
    landlordBankName,
    landlordBankAccount,
    landlordBankRouting,
    landlordBank,
    payeeName,
    payeeAccount,
    payeeOtherInfo,
  };
}

function storeScope(user: AuthUser, storeId?: string, storeState?: string): Prisma.StoreWhereInput {
  const accessible = accessibleStoreFilter(user);
  const clauses: Prisma.StoreWhereInput[] = [];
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
  const maxPageSize = filters.openOnly ? 500 : 200;
  const pageSize = Math.min(maxPageSize, Math.max(1, filters.pageSize ?? 50));
  const hasDateRange = Boolean(filters.from || filters.to);
  const requestedCategory = filters.categoryId
    ? await prisma.expenseCategory.findUnique({ where: { id: filters.categoryId }, select: { id: true, code: true, name: true } })
    : null;
  const canPayOpenSalaries = Boolean(filters.openOnly && hasPermission(user, "payment.create") && hasSalaryPermission(user, "view"));
  if (
    requestedCategory &&
    !hasCategoryPermission(user, requestedCategory.code, "view") &&
    !hasPermission(user, "payment.view") &&
    !(canPayOpenSalaries && requestedCategory.code === "SALARIES")
  ) {
    throw new ApiError(403, `You do not have permission to view ${requestedCategory.name}`, "forbidden");
  }
  let categoryFilter: Prisma.PayableWhereInput = filters.categoryId ? { categoryId: filters.categoryId } : {};
  if (!filters.categoryId && !hasPermission(user, "payable.view") && !hasPermission(user, "payment.view")) {
    const allowedCats = await prisma.expenseCategory.findMany({ select: { id: true, code: true } });
    const ids = allowedCats
      .filter((c) => hasCategoryPermission(user, c.code, "view") || (canPayOpenSalaries && c.code === "SALARIES"))
      .map((c) => c.id);
    categoryFilter = { categoryId: { in: ids.length ? ids : ["__none__"] } };
  }
  const requestedPeriods =
    !filters.openOnly && !filters.readyToPayOnly && requestedCategory?.code && MONTHLY_DRAFT_CATEGORY_CODES.has(requestedCategory.code)
      ? requestedBillingPeriods(filters)
      : [];
  const where = {
    companyId: filters.companyId,
    cancelledAt: null,
    store: storeScope(user, filters.storeId, filters.storeState),
    ...categoryFilter,
    // A fully reversed payment has no paid balance, but it still represents an
    // open obligation that must return to Expenses to pay.
    ...(filters.openOnly ? { paymentStatus: { in: ["UNPAID" as const, "PARTIALLY_PAID" as const, "REVERSED" as const] } } : {}),
    ...(filters.readyToPayOnly ? { hasAmount: true } : {}),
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
            { store: { is: { name: { contains: filters.search, mode: "insensitive" as const } } } },
            { category: { is: { name: { contains: filters.search, mode: "insensitive" as const } } } },
            { vendor: { is: { name: { contains: filters.search, mode: "insensitive" as const } } } },
            { employee: { is: { name: { contains: filters.search, mode: "insensitive" as const } } } },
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

  const draftStores = requestedPeriods.length
    ? await prisma.store.findMany({
        where: {
          companyId: filters.companyId,
          status: { in: ["ACTIVE", "CLOSED"] },
          ...storeScope(user, filters.storeId, filters.storeState),
        },
        select: { id: true, code: true, name: true, status: true, openingDate: true, closingDate: true, createdAt: true },
        orderBy: { code: "asc" },
      })
    : [];
  const payeeMap = await loadStorePayeeMap(user, [
    ...all.map((p) => p.storeId),
    ...draftStores.map((store) => store.id),
  ]);

  const mapped = all.map((p) => {
    const storePayee = payeeMap.get(p.storeId) ?? null;
    const code = p.category.code;
    const rawFields = payeeFields(code, storePayee, p.vendor?.name ?? null, p.employee?.name ?? null, p.notes);
    const tblKey = code === "RENT" ? "payables.rent" : "payables.utilities";
    const fields = {
      ...rawFields,
      landlordInfo: canViewColumn(user, tblKey, "Landlord contact") ? rawFields.landlordInfo : null,
      landlordBank: canViewColumn(user, tblKey, "Landlord bank") ? rawFields.landlordBank : null,
      landlordBankName: canViewColumn(user, tblKey, "Landlord bank") ? rawFields.landlordBankName : null,
      landlordBankAccount: canViewColumn(user, tblKey, "Landlord bank account") ? rawFields.landlordBankAccount : null,
      landlordBankRouting: canViewColumn(user, tblKey, "Routing") ? rawFields.landlordBankRouting : null,
      payeeAccount: canViewColumn(user, tblKey, "Account #") && canViewColumn(user, tblKey, "Bank / Account") ? rawFields.payeeAccount : null,
      payeeOtherInfo: canViewColumn(user, tblKey, "Login / Info") && canViewColumn(user, tblKey, "Other info") ? rawFields.payeeOtherInfo : null,
    };

    return {
      id: p.id,
      storeId: p.storeId,
      storeName: p.store.name,
      categoryId: p.categoryId,
      category: p.category.name,
      categoryCode: p.category.code,
      vendor: p.vendor?.name ?? null,
      employee: p.employee?.name ?? null,
      ...fields,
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
      preferredMethod: p.preferredMethod,
      duplicateSuspected: p.duplicateSuspected,
      status: derivePayableStatus(p),
      paymentCount: p._count.allocations,
      isDraft: false,
    };
  });

  const existingKeys = new Set(all.map((payable) => `${payable.storeId}:${payable.categoryId}:${payable.billingYear}:${payable.billingMonth}`));
  const draftRows = requestedCategory && requestedPeriods.length
    ? draftStores.flatMap((store) => requestedPeriods.flatMap((period) => {
        if (!storeIsAvailableForPeriod(store, period)) return [];
        const key = `${store.id}:${requestedCategory.id}:${period.year}:${period.month}`;
        if (existingKeys.has(key)) return [];
        const fields = payeeFields(requestedCategory.code, payeeMap.get(store.id) ?? null, null, null, null);
        const description = `${periodLabel(period.year, period.month)} ${requestedCategory.name.toLowerCase()} - ${store.name}`;
        if (!matchesDraftSearch(filters.search, [store.code, store.name, requestedCategory.name, fields.payeeName, fields.payeeAccount, fields.payeeOtherInfo, description])) return [];
        return [{
          id: `draft:${key}`,
          storeId: store.id,
          storeName: store.name,
          categoryId: requestedCategory.id,
          category: requestedCategory.name,
          categoryCode: requestedCategory.code,
          vendor: null,
          employee: null,
          ...fields,
          description,
          billingPeriod: periodLabel(period.year, period.month),
          billingYear: period.year,
          billingMonth: period.month,
          invoiceNumber: null,
          dueDate: period.end,
          totalAmountCents: 0,
          paidCents: 0,
          verifiedCents: 0,
          cashVerifiedCents: 0,
          outstandingCents: 0,
          awaitingClearanceCents: 0,
          obligationStatus: "AWAITING_AMOUNT",
          paymentStatus: "UNPAID",
          bankStatus: "UNRECONCILED",
          hasAmount: false,
          source: "MONTHLY_DRAFT",
          duplicateSuspected: false,
          status: "AWAITING_AMOUNT" as const,
          paymentCount: 0,
          isDraft: true as const,
        }];
      }))
    : [];
  const rows = [...mapped, ...draftRows];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const statusFiltered = filters.status === "UPCOMING"
    ? rows.filter(row => row.outstandingCents > 0 && row.dueDate >= today)
    : filters.status === "UNPAID"
    ? rows.filter(row => row.outstandingCents > 0 && row.status !== "CANCELLED")
    : filters.status
    ? rows.filter((row) => row.status === filters.status || row.paymentStatus === filters.status || row.bankStatus === filters.status)
    : rows;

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
  const canViewForPayment = hasPermission(user, "payment.create") &&
    (payable.category.code === "SALARIES" ? hasSalaryPermission(user, "view") : hasCategoryPermission(user, payable.category.code, "view"));
  if (!hasCategoryPermission(user, payable.category.code, "view") && !hasPermission(user, "payment.view") && !canViewForPayment) {
    throw new ApiError(403, "You do not have permission to view this expense", "forbidden");
  }
  if (!canAccessStore(user, payable.storeId)) {
    throw new ApiError(403, "You do not have access to this store", "store_forbidden");
  }
  const profileMap = await loadStorePayeeMap(user, [payable.storeId]);
  const storeDetails = profileMap.get(payable.storeId) ?? null;

  return {
    ...payable,
    storeDetails,
    status: derivePayableStatus(payable),
    outstandingCents: outstandingCents(payable),
    awaitingClearanceCents: awaitingClearanceCents(payable),
  };
}

export async function ensureMonthlyRent(user: AuthUser, companyId: string, year: number, month: number) {
  assertCompanyAccess(user, companyId);
  const now = new Date();
  const offset = (year - now.getFullYear()) * 12 + month - now.getMonth() - 1;
  if (offset < 0) return;
  const category = await prisma.expenseCategory.findFirst({ where: { code: "RENT", active: true } });
  if (!category) return;
  const categoryId = category.id;
  const start = periodStart(year, month);
  const end = periodEnd(year, month);
  const stores = await prisma.store.findMany({
    where: { companyId, ...storeScope(user), status: "ACTIVE",
      payables: { none: { categoryId, billingYear: year, billingMonth: month } } },
    select: { id: true, name: true, openingDate: true, closingDate: true, status: true, createdAt: true,
      businessProfile: { select: { rentAmountCents: true } },
      recurring: { where: { categoryId, active: true, startDate: { lte: end }, OR: [{ endDate: null }, { endDate: { gte: start } }] },
        select: { dueDay: true, defaultAmountCents: true, frequency: true } },
      payables: { where: { categoryId, cancelledAt: null, hasAmount: true,
        OR: [{ billingYear: { lt: year } }, { billingYear: year, billingMonth: { lt: month } }] },
        orderBy: [{ billingYear: "desc" }, { billingMonth: "desc" }], take: 1,
        select: { dueDate: true, originalAmountCents: true } },
    },
  });
  for (const store of stores) {
    if (!storeIsAvailableForPeriod(store, { start, end })) continue;
    const schedule = store.recurring[0];
    if (schedule && schedule.frequency !== "MONTHLY") continue;
    const previous = store.payables[0];
    const amountCents = store.businessProfile?.rentAmountCents ?? schedule?.defaultAmountCents ?? previous?.originalAmountCents;
    if (!amountCents) continue;
    try {
      await createPayable(user, { companyId, storeId: store.id, categoryId, billingYear: year, billingMonth: month,
        amountCents, dueDate: dueDateFor(year, month, schedule?.dueDay ?? previous?.dueDate.getDate() ?? 1),
        description: `${periodLabel(year, month)} rent - ${store.name}` });
    } catch (error) {
      if (!(error instanceof ApiError && error.code === "duplicate_rent")) throw error;
    }
  }
}
