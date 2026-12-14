import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { accessibleStoreFilter, canAccessStore, type AuthUser } from "@/lib/auth/access";
import { ApiError } from "@/lib/errors";
import { assertCompanyAccess } from "@/server/access";
import { periodEnd, periodStart } from "@/lib/dates";
import { stateNamesForFilter } from "@/lib/us-states";
import { storeIsAvailableForPeriod } from "@/server/services/store-period";

interface DraftSalaryRow {
  id: string;
  isDraft: true;
  employeeId: string;
  storeId: string;
  periodYear: number;
  periodMonth: number;
  workingHours: null;
  regularCents: null;
  overtimeCents: null;
  bonusCents: null;
  commissionCents: null;
  chargebackCents: null;
  deductionsCents: null;
  netSalaryCents: number;
  dueDate: Date;
  status: "PENDING";
  notes: null;
  employee: { id: string; name: string; status: string };
  store: { id: string; name: string };
  payable: null;
}

export async function listSalaryImports(user: AuthUser, companyId: string, limit = 50) {
  assertCompanyAccess(user, companyId);
  const scope = accessibleStoreFilter(user);
  const storeFilter = scope.id ? { in: scope.id.in } : undefined;
  return prisma.salaryImport.findMany({
    where: {
      companyId,
      ...(storeFilter
        ? {
            OR: [
              { storeId: storeFilter },
              { salaryRecords: { some: { storeId: { in: storeFilter.in } } } },
            ],
          }
        : {}),
    },
    include: {
      uploadedBy: { select: { name: true, email: true } },
      _count: {
        select: {
          ...(storeFilter ? {} : { rows: true }),
          salaryRecords: storeFilter ? { where: { storeId: { in: storeFilter.in } } } : true,
        },
      },
    },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
}

export async function listSalaryRecords(
  user: AuthUser,
  filters: {
    companyId: string;
    year?: number;
    month?: number;
    from?: Date;
    to?: Date;
    storeState?: string;
    storeId?: string;
    status?: string;
    search?: string;
  },
) {
  assertCompanyAccess(user, filters.companyId);
  if (filters.storeId && !canAccessStore(user, filters.storeId)) {
    throw new ApiError(403, "You do not have access to this store", "store_forbidden");
  }
  const scope = filters.storeId ? { id: filters.storeId } : accessibleStoreFilter(user);
  const scopedStoreIds = typeof scope.id === "string" ? [scope.id] : scope.id?.in;
  const requestedPeriods = salaryPeriods(filters);
  const stateClause = filters.storeState === "__unassigned__"
    ? { OR: [{ state: null }, { state: "" }] }
    : filters.storeState?.trim()
      ? { OR: stateNamesForFilter(filters.storeState).map((name) => ({ state: { equals: name, mode: "insensitive" as const } })) }
      : {};
  const hasDateRange = Boolean(filters.from || filters.to);
  const records = await prisma.salaryRecord.findMany({
    where: {
      store: { companyId: filters.companyId, ...(scope.id ? { id: scope.id } : {}), ...stateClause },
      ...(hasDateRange
        ? {
            dueDate: {
              ...(filters.from ? { gte: filters.from } : {}),
              ...(filters.to ? { lte: filters.to } : {}),
            },
          }
        : {
            ...(filters.year ? { periodYear: filters.year } : {}),
            ...(filters.month ? { periodMonth: filters.month } : {}),
          }),
      ...(filters.status ? { status: filters.status as never } : {}),
      ...(filters.search
        ? {
            employee: {
              is: {
                OR: [
                  { name: { contains: filters.search, mode: "insensitive" } },
                  { employeeNumber: { contains: filters.search, mode: "insensitive" } },
                  { store: { is: { name: { contains: filters.search, mode: "insensitive" } } } },
                ],
              },
            },
          }
        : {}),
    },
    include: {
      employee: { select: { id: true, name: true, status: true } },
      store: { select: { id: true, name: true } },
      payable: { select: { id: true, paymentStatus: true, bankStatus: true, totalAmountCents: true, paidCents: true, verifiedCents: true, cashVerifiedCents: true } },
    },
    orderBy: [{ periodYear: "desc" }, { periodMonth: "desc" }, { employee: { name: "asc" } }],
    take: 2000,
  });

  const mappedRecords = records.map(({ workingHours, workingHoursHundredths, ...record }) => ({
    ...record,
    isDraft: false,
    workingHours: workingHoursHundredths === null
      ? workingHours
      : workingHoursHundredths / 100,
  }));

  if (requestedPeriods.length === 0) return mappedRecords;

  const firstPeriod = requestedPeriods[0];
  const lastPeriod = requestedPeriods[requestedPeriods.length - 1];
  const employeeAnd: Prisma.EmployeeWhereInput[] = [
    {
      OR: [
        { companyId: filters.companyId },
        { store: { companyId: filters.companyId } },
        { storeAssignments: { some: { store: { companyId: filters.companyId } } } },
      ],
    },
    { status: { not: "TERMINATED" } },
    { employmentStartDate: { lte: lastPeriod.end } },
    { OR: [{ employmentEndDate: null }, { employmentEndDate: { gte: firstPeriod.start } }] },
  ];
  const storeRelation = scopedStoreIds ? { id: { in: scopedStoreIds } } : {};
  if (scopedStoreIds) {
    employeeAnd.push({
      OR: [
        { store: storeRelation },
        { storeAssignments: { some: { store: storeRelation } } },
      ],
    });
  }
  if (filters.storeState === "__unassigned__") {
    employeeAnd.push({
      OR: [
        { state: null },
        { state: "" },
        { store: { state: null } },
        { storeAssignments: { some: { store: { state: null } } } },
      ],
    });
  } else if (filters.storeState?.trim()) {
    const states = stateNamesForFilter(filters.storeState);
    employeeAnd.push({
      OR: [
        { state: { in: states } },
        { store: { state: { in: states } } },
        { storeAssignments: { some: { store: { state: { in: states } } } } },
      ],
    });
  }
  if (filters.search) {
    employeeAnd.push({
      OR: [
        { name: { contains: filters.search, mode: "insensitive" } },
        { employeeNumber: { contains: filters.search, mode: "insensitive" } },
        { store: { name: { contains: filters.search, mode: "insensitive" } } },
        { storeAssignments: { some: { store: { name: { contains: filters.search, mode: "insensitive" } } } } },
      ],
    });
  }

  const [employees, draftStores] = await Promise.all([
    prisma.employee.findMany({
      where: { AND: employeeAnd },
      include: {
        store: { select: { id: true, name: true, state: true } },
        storeAssignments: {
          where: {
            effectiveFrom: { lte: lastPeriod.end },
            OR: [{ effectiveTo: null }, { effectiveTo: { gte: firstPeriod.start } }],
          },
          include: { store: { select: { id: true, name: true, state: true } } },
          orderBy: { effectiveFrom: "asc" },
        },
      },
      orderBy: [{ status: "asc" }, { name: "asc" }],
    }),
    prisma.store.findMany({
      where: {
        companyId: filters.companyId,
        status: { in: ["ACTIVE", "CLOSED"] },
        ...(scopedStoreIds ? { id: { in: scopedStoreIds } } : {}),
      },
      select: { id: true, name: true, state: true, status: true, openingDate: true, closingDate: true, createdAt: true },
      orderBy: { name: "asc" },
    }),
  ]);

  const draftStoresById = new Map(draftStores.map((store) => [store.id, store]));
  const existingKeys = new Set(records.map((record) => `${record.employeeId}:${record.storeId}:${record.periodYear}:${record.periodMonth}`));
  const draftRows: DraftSalaryRow[] = [];
  for (const employee of employees) {
    for (const period of requestedPeriods) {
      const employeeStarted = employee.employmentStartDate <= period.end;
      const employeeEnded = employee.employmentEndDate ? employee.employmentEndDate < period.start : false;
      if (!employeeStarted || employeeEnded) continue;

      const candidateStores = new Map<string, (typeof draftStores)[number]>();
      if (employee.store) {
        const store = draftStoresById.get(employee.store.id);
        if (store) candidateStores.set(store.id, store);
      }
      for (const assignment of employee.storeAssignments) {
        const assignmentActive = assignment.effectiveFrom <= period.end && (!assignment.effectiveTo || assignment.effectiveTo >= period.start);
        const store = draftStoresById.get(assignment.store.id);
        if (assignmentActive && store) candidateStores.set(store.id, store);
      }
      if (candidateStores.size === 0 && !employee.storeId && employee.state) {
        for (const store of draftStores) {
          if (store.state && store.state.toLowerCase() === employee.state.toLowerCase()) candidateStores.set(store.id, store);
        }
      }

      for (const store of candidateStores.values()) {
        if (!storeIsAvailableForPeriod(store, period)) continue;
        const key = `${employee.id}:${store.id}:${period.year}:${period.month}`;
        if (existingKeys.has(key)) continue;
        if (filters.status && filters.status !== "PENDING") continue;
        if (filters.storeId && store.id !== filters.storeId) continue;
        if (filters.storeState === "__unassigned__" && store.state) continue;
        if (filters.storeState && filters.storeState !== "__unassigned__" && !stateNamesForFilter(filters.storeState).some((state) => state.toLowerCase() === (store.state ?? "").toLowerCase())) continue;
        draftRows.push({
          id: `draft:${key}`,
          isDraft: true,
          employeeId: employee.id,
          storeId: store.id,
          periodYear: period.year,
          periodMonth: period.month,
          workingHours: null,
          regularCents: null,
          overtimeCents: null,
          bonusCents: null,
          commissionCents: null,
          chargebackCents: null,
          deductionsCents: null,
          netSalaryCents: 0,
          dueDate: periodEnd(period.year, period.month),
          status: "PENDING",
          notes: null,
          employee: { id: employee.id, name: employee.name, status: employee.status },
          store: { id: store.id, name: store.name },
          payable: null,
        });
      }
    }
  }

  return [...mappedRecords, ...draftRows]
    .sort((a, b) => {
      if (a.periodYear !== b.periodYear) return b.periodYear - a.periodYear;
      if (a.periodMonth !== b.periodMonth) return b.periodMonth - a.periodMonth;
      const employeeCompare = String(a.employee.name).localeCompare(String(b.employee.name));
      if (employeeCompare !== 0) return employeeCompare;
      return String(a.store.name).localeCompare(String(b.store.name));
    })
    .slice(0, 2000);
}

function salaryPeriods(filters: { year?: number; month?: number; from?: Date; to?: Date }) {
  if (filters.from || filters.to) {
    const from = filters.from ?? filters.to!;
    const to = filters.to ?? filters.from!;
    const cursor = new Date(from.getFullYear(), from.getMonth(), 1);
    const end = new Date(to.getFullYear(), to.getMonth(), 1);
    const periods: { year: number; month: number; start: Date; end: Date }[] = [];
    while (cursor <= end && periods.length < 120) {
      const year = cursor.getFullYear();
      const month = cursor.getMonth() + 1;
      periods.push({ year, month, start: periodStart(year, month), end: periodEnd(year, month) });
      cursor.setMonth(cursor.getMonth() + 1);
    }
    return periods;
  }
  if (filters.year && filters.month) {
    return [{ year: filters.year, month: filters.month, start: periodStart(filters.year, filters.month), end: periodEnd(filters.year, filters.month) }];
  }
  return [];
}
