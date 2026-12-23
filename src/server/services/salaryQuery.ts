import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { accessibleStoreFilter, canAccessStore, canViewColumn, type AuthUser } from "@/lib/auth/access";
import { ApiError } from "@/lib/errors";
import { assertCompanyAccess } from "@/server/access";
import { salaryPeriodDates, type SalaryPeriodIndex } from "@/lib/salary-periods";
import { stateNamesForFilter } from "@/lib/us-states";
import { storeIsAvailableForPeriod } from "@/server/services/store-period";

export interface StoreAssignmentHistoryItem {
  id: string;
  storeId: string;
  storeName: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  isCurrent: boolean;
}

interface DraftSalaryRow {
  id: string;
  isDraft: true;
  employeeId: string;
  storeId: string;
  periodYear: number;
  periodMonth: number;
  periodIndex: SalaryPeriodIndex;
  workingHours: null;
  regularCents: null;
  overtimeCents: null;
  bonusCents: null;
  commissionCents: null;
  chargebackCents: null;
  deductionsCents: null;
  netSalaryCents: number;
  cashSplitCents: null;
  bankSplitCents: null;
  bankSplitMethod: null;
  dueDate: Date;
  status: "PENDING";
  notes: null;
  employee: {
    id: string;
    name: string;
    status: string;
    salaryType: "FIXED" | "HOURLY";
    fixedSalaryCents: number | null;
    hourlyRateCents: number | null;
    paymentMethod?: string | null;
    secondaryPaymentMethod?: string | null;
    assignedStores?: { id: string; name: string }[];
    storeHistory?: StoreAssignmentHistoryItem[];
  };
  store: { id: string; name: string } | null;
  payable: null;
  payables: [];
}

export async function listSalaryImports(
  user: AuthUser,
  companyId: string,
  options: { limit?: number; year?: number; month?: number; periodIndex?: number } = {},
) {
  assertCompanyAccess(user, companyId);
  const scope = accessibleStoreFilter(user);
  const storeFilter = scope.id ? { in: scope.id.in } : undefined;
  const limit = options.limit ?? 50;
  return prisma.salaryImport.findMany({
    where: {
      companyId,
      ...(options.year ? { periodYear: options.year } : {}),
      ...(options.month ? { periodMonth: options.month } : {}),
      ...(options.periodIndex ? { periodIndex: options.periodIndex } : {}),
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
    periodIndex?: number;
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
  const statusFilter = filters.status === "PENDING" ? "UNPAID" : filters.status;
  const statusClause: Prisma.SalaryRecordWhereInput = statusFilter === "UNPAID"
    ? {
        status: { not: "CANCELLED" },
        OR: [
          { payable: { is: { paymentStatus: { in: ["UNPAID", "PARTIALLY_PAID"] } } } },
          { splitPayables: { some: { paymentStatus: { in: ["UNPAID", "PARTIALLY_PAID"] } } } },
          { payable: { is: null } },
        ],
      }
    : statusFilter === "PAID"
      ? {
          OR: [
            {
              AND: [
                { payable: { is: { paymentStatus: { in: ["PAID", "OVERPAID"] } } } },
                { splitPayables: { none: { paymentStatus: { in: ["UNPAID", "PARTIALLY_PAID", "REVERSED"] } } } },
              ],
            },
            { payable: { is: null }, status: "PAID" },
          ],
        }
      : statusFilter === "REVERSED"
        ? {
            OR: [
              { payable: { is: { paymentStatus: "REVERSED" } } },
              { splitPayables: { some: { paymentStatus: "REVERSED" } } },
            ],
          }
        : statusFilter === "CANCELLED"
          ? { status: "CANCELLED" }
          : {};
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
      ...statusClause,
      ...(filters.periodIndex !== undefined ? { periodIndex: { in: [filters.periodIndex, 0] } } : {}),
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
      employee: {
        select: {
          id: true,
          name: true,
          status: true,
          salaryType: true,
          fixedSalaryCents: true,
          hourlyRateCents: true,
          paymentMethod: true,
          secondaryPaymentMethod: true,
          store: { select: { id: true, name: true } },
          storeAssignments: {
            include: { store: { select: { id: true, name: true } } },
            orderBy: { effectiveFrom: "desc" },
          },
        },
      },
      store: { select: { id: true, name: true } },
      payable: {
        select: {
          id: true,
          description: true,
          preferredMethod: true,
          cancelledAt: true,
          paymentStatus: true,
          bankStatus: true,
          totalAmountCents: true,
          paidCents: true,
          verifiedCents: true,
          cashVerifiedCents: true,
          allocations: {
            where: { payment: { state: { notIn: ["REVERSED", "FAILED"] } } },
            select: { payment: { select: { method: true } } },
          },
        },
      },
      splitPayables: {
        where: { cancelledAt: null },
        select: {
          id: true,
          description: true,
          preferredMethod: true,
          paymentStatus: true,
          bankStatus: true,
          totalAmountCents: true,
          paidCents: true,
          verifiedCents: true,
          cashVerifiedCents: true,
          allocations: {
            where: { payment: { state: { notIn: ["REVERSED", "FAILED"] } } },
            select: { payment: { select: { method: true } } },
          },
        },
        orderBy: { createdAt: "asc" },
      },
    },
    orderBy: [{ periodYear: "desc" }, { periodMonth: "desc" }, { periodIndex: "asc" }, { employee: { name: "asc" } }],
    take: 2000,
  });

  const mappedRecords = records.map(({ workingHours, workingHoursHundredths, employee, splitPayables, ...record }) => {
    const activeById = new Map<string, { id: string; name: string }>();
    if (employee.store) activeById.set(employee.store.id, employee.store);
    for (const assignment of employee.storeAssignments) {
      if (!assignment.effectiveTo) activeById.set(assignment.store.id, assignment.store);
    }
    const storeHistory: StoreAssignmentHistoryItem[] = employee.storeAssignments.map((assignment) => ({
      id: assignment.id,
      storeId: assignment.storeId,
      storeName: assignment.store.name,
      effectiveFrom: assignment.effectiveFrom,
      effectiveTo: assignment.effectiveTo,
      isCurrent: assignment.effectiveTo === null,
    }));
    const { store: _empStore, storeAssignments: _empAssignments, ...publicEmployee } = employee;
    void _empStore;
    void _empAssignments;
    const payablesList = [
      ...(record.payable && !record.payable.cancelledAt ? [record.payable] : []),
      ...splitPayables,
    ].map(({ allocations, ...payable }) => ({
      ...payable,
      recordedMethods: [...new Set(allocations.map(({ payment }) => payment.method))],
    })).map((payable) => ({
      ...payable,
      bankStatus: payable.recordedMethods.length > 0 && payable.recordedMethods.every((method) => method === "CASH")
        ? (payable.cashVerifiedCents >= payable.totalAmountCents ? "CASH_EVIDENCE_VERIFIED" : "CASH_RECORDED")
        : payable.bankStatus,
    }));
    const payableSummary = payablesList.length > 1
      ? (() => {
          const totalAmountCents = payablesList.reduce((sum, item) => sum + item.totalAmountCents, 0);
          const paidCents = payablesList.reduce((sum, item) => sum + item.paidCents, 0);
          const verifiedCents = payablesList.reduce((sum, item) => sum + item.verifiedCents, 0);
          const cashVerifiedCents = payablesList.reduce((sum, item) => sum + item.cashVerifiedCents, 0);
          const paymentStatus = payablesList.some((item) => item.paymentStatus === "REVERSED")
            ? "REVERSED"
            : paidCents >= totalAmountCents && totalAmountCents > 0
              ? (paidCents > totalAmountCents ? "OVERPAID" : "PAID")
              : paidCents > 0
                ? "PARTIALLY_PAID"
                : "UNPAID";
          const allCash = payablesList.every((item) => item.recordedMethods.length > 0 && item.recordedMethods.every((method) => method === "CASH"));
          const bankStatus = allCash
            ? (cashVerifiedCents >= totalAmountCents ? "CASH_EVIDENCE_VERIFIED" : "CASH_RECORDED")
            : payablesList.every((item) => item.bankStatus === "RECONCILED")
            ? "RECONCILED"
            : payablesList.some((item) => item.bankStatus === "RECONCILED" || item.bankStatus === "PARTIALLY_RECONCILED")
              ? "PARTIALLY_RECONCILED"
              : "UNRECONCILED";
          return {
            id: payablesList[0].id,
            description: payablesList[0].description,
            preferredMethod: payablesList[0].preferredMethod,
            paymentStatus,
            bankStatus,
            totalAmountCents,
            paidCents,
            verifiedCents,
            cashVerifiedCents,
            recordedMethods: [...new Set(payablesList.flatMap((item) => item.recordedMethods))],
          };
        })()
      : payablesList[0] ?? null;
    return {
      ...record,
      payable: payableSummary,
      payables: payablesList,
      employee: {
        ...publicEmployee,
        assignedStores: [...activeById.values()],
        storeHistory,
      },
      isDraft: false,
      workingHours: workingHoursHundredths === null
        ? workingHours
        : workingHoursHundredths / 100,
    };
  });

  if (statusFilter === "UNPAID") return mappedRecords.filter(row =>
    row.payable ? row.payable.totalAmountCents > row.payable.paidCents : row.status !== "PAID" && row.netSalaryCents > 0);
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
    { status: "ACTIVE" },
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
          include: { store: { select: { id: true, name: true, state: true } } },
          orderBy: { effectiveFrom: "desc" },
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
  const periodMonths = [...new Set(requestedPeriods.map((period) => `${period.year}-${period.month}`))];
  const periodMonthClauses = periodMonths.map((value) => {
    const [periodYear, periodMonth] = value.split("-").map(Number);
    return { periodYear, periodMonth };
  });
  const existingPeriodRecords = periodMonthClauses.length
    ? await prisma.salaryRecord.findMany({
        where: {
          OR: periodMonthClauses,
          store: { companyId: filters.companyId, ...(scope.id ? { id: scope.id } : {}) },
        },
        select: { employeeId: true, storeId: true, periodYear: true, periodMonth: true, periodIndex: true },
      })
    : [];
  // Fetch existence independently of payment status so a paid salary is never
  // replaced by a zero draft when the user filters to Unpaid, and rotating
  // multi-store employees always have one salary entity per pay period.
  const existingPeriodKeys = new Set(existingPeriodRecords.map((record) => `${record.employeeId}:${record.periodYear}:${record.periodMonth}:${record.periodIndex}`));
  const legacyEmployeeMonthKeys = new Set(existingPeriodRecords.filter((record) => record.periodIndex === 0).map((record) => `${record.employeeId}:${record.periodYear}:${record.periodMonth}`));
  const draftRows: DraftSalaryRow[] = [];
  for (const employee of employees) {
    for (const period of requestedPeriods) {
      const employeeStarted = employee.employmentStartDate <= period.end;
      const employeeEnded = employee.employmentEndDate ? employee.employmentEndDate < period.start : false;
      if (!employeeStarted || employeeEnded) continue;

      const activeById = new Map<string, { id: string; name: string }>();
      if (employee.store) activeById.set(employee.store.id, { id: employee.store.id, name: employee.store.name });
      for (const a of employee.storeAssignments) {
        if (!a.effectiveTo) activeById.set(a.store.id, { id: a.store.id, name: a.store.name });
      }
      const storeHistory: StoreAssignmentHistoryItem[] = employee.storeAssignments.map((a) => ({
        id: a.id,
        storeId: a.storeId,
        storeName: a.store.name,
        effectiveFrom: a.effectiveFrom,
        effectiveTo: a.effectiveTo,
        isCurrent: a.effectiveTo === null,
      }));
      const buildDraftRow = (draftId: string, store: { id: string; name: string } | null): DraftSalaryRow => ({
        id: draftId,
        isDraft: true,
        employeeId: employee.id,
        storeId: store?.id ?? "",
        periodYear: period.year,
        periodMonth: period.month,
        periodIndex: period.periodIndex,
        workingHours: null,
        regularCents: null,
        overtimeCents: null,
        bonusCents: null,
        commissionCents: null,
        chargebackCents: null,
        deductionsCents: null,
        netSalaryCents: 0,
        cashSplitCents: null,
        bankSplitCents: null,
        bankSplitMethod: null,
        dueDate: period.dueDate,
        status: "PENDING",
        notes: null,
        employee: {
          id: employee.id,
          name: employee.name,
          status: employee.status,
          salaryType: employee.salaryType,
          fixedSalaryCents: employee.fixedSalaryCents,
          hourlyRateCents: employee.hourlyRateCents,
          paymentMethod: employee.paymentMethod,
          secondaryPaymentMethod: employee.secondaryPaymentMethod,
          assignedStores: [...activeById.values()],
          storeHistory,
        },
        store,
        payable: null,
        payables: [],
      });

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

      if (statusFilter) continue;
      if (
        existingPeriodKeys.has(`${employee.id}:${period.year}:${period.month}:${period.periodIndex}`) ||
        legacyEmployeeMonthKeys.has(`${employee.id}:${period.year}:${period.month}`)
      ) {
        continue;
      }

      if (candidateStores.size === 0 && !employee.storeId) {
        if (filters.storeId || scopedStoreIds) continue;
        const empState = employee.state ?? "";
        if (filters.storeState === "__unassigned__" && empState) continue;
        if (
          filters.storeState &&
          filters.storeState !== "__unassigned__" &&
          !stateNamesForFilter(filters.storeState).some((state) => state.toLowerCase() === empState.toLowerCase())
        ) {
          continue;
        }
        draftRows.push(buildDraftRow(`draft:${employee.id}:unassigned:${period.year}:${period.month}:${period.periodIndex}`, null));
        continue;
      }

      const matchingStore = [...candidateStores.values()].find((store) => {
        if (!storeIsAvailableForPeriod(store, period)) return false;
        if (filters.storeId && store.id !== filters.storeId) return false;
        if (filters.storeState === "__unassigned__" && store.state) return false;
        if (
          filters.storeState &&
          filters.storeState !== "__unassigned__" &&
          !stateNamesForFilter(filters.storeState).some((state) => state.toLowerCase() === (store.state ?? "").toLowerCase())
        ) {
          return false;
        }
        return true;
      });
      if (matchingStore) {
        const key = `${employee.id}:${matchingStore.id}:${period.year}:${period.month}:${period.periodIndex}`;
        draftRows.push(buildDraftRow(`draft:${key}`, { id: matchingStore.id, name: matchingStore.name }));
      }
    }
  }

  const rows = [...mappedRecords, ...draftRows]
    .sort((a, b) => {
      if (a.periodYear !== b.periodYear) return b.periodYear - a.periodYear;
      if (a.periodMonth !== b.periodMonth) return b.periodMonth - a.periodMonth;
      if (a.periodIndex !== b.periodIndex) return a.periodIndex - b.periodIndex;
      const employeeCompare = String(a.employee.name).localeCompare(String(b.employee.name));
      if (employeeCompare !== 0) return employeeCompare;
      return String(a.store?.name ?? "").localeCompare(String(b.store?.name ?? ""));
    })
    .slice(0, 2000);

  if (!user.allowedColumns || Object.keys(user.allowedColumns).length === 0) {
    return rows;
  }

  const showRate = canViewColumn(user, "salaries", "Rate");
  const showHours = canViewColumn(user, "salaries", "Hours");
  const showRegular = canViewColumn(user, "salaries", "Regular");
  const showOvertime = canViewColumn(user, "salaries", "Overtime");
  const showBonus = canViewColumn(user, "salaries", "Bonus");
  const showCommission = canViewColumn(user, "salaries", "Commission");
  const showChargeback = canViewColumn(user, "salaries", "Chargeback");
  const showDeductions = canViewColumn(user, "salaries", "Deductions");
  const showNet = canViewColumn(user, "salaries", "Net payable");

  return rows.map((row) => ({
    ...row,
    employee: showRate
      ? row.employee
      : { ...row.employee, fixedSalaryCents: null, hourlyRateCents: null },
    workingHours: showHours ? row.workingHours : null,
    regularCents: showRegular ? row.regularCents : null,
    overtimeCents: showOvertime ? row.overtimeCents : null,
    bonusCents: showBonus ? row.bonusCents : null,
    commissionCents: showCommission ? row.commissionCents : null,
    chargebackCents: showChargeback ? row.chargebackCents : null,
    deductionsCents: showDeductions ? row.deductionsCents : null,
    netSalaryCents: showNet ? row.netSalaryCents : 0,
    cashSplitCents: showNet ? row.cashSplitCents : null,
    bankSplitCents: showNet ? row.bankSplitCents : null,
  }));
}

function salaryPeriods(filters: { year?: number; month?: number; from?: Date; to?: Date; periodIndex?: number }) {
  const selectedIndexes: SalaryPeriodIndex[] = filters.periodIndex === 1 || filters.periodIndex === 2
    ? [filters.periodIndex]
    : [1, 2];
  if (filters.from || filters.to) {
    const from = filters.from ?? filters.to!;
    const to = filters.to ?? filters.from!;
    const cursor = new Date(from.getFullYear(), from.getMonth() - 1, 1);
    const end = new Date(to.getFullYear(), to.getMonth(), 1);
    const periods: { year: number; month: number; periodIndex: SalaryPeriodIndex; start: Date; end: Date; dueDate: Date }[] = [];
    while (cursor <= end && periods.length < 120) {
      const year = cursor.getFullYear();
      const month = cursor.getMonth() + 1;
      for (const periodIndex of selectedIndexes) {
        const dates = salaryPeriodDates(year, month, periodIndex);
        if (dates.dueDate >= from && dates.dueDate <= to) periods.push({ year, month, periodIndex, start: dates.start, end: dates.end, dueDate: dates.dueDate });
      }
      cursor.setMonth(cursor.getMonth() + 1);
    }
    return periods;
  }
  if (filters.year && filters.month) {
    return selectedIndexes.map((periodIndex) => {
      const dates = salaryPeriodDates(filters.year!, filters.month!, periodIndex);
      return { year: filters.year!, month: filters.month!, periodIndex, start: dates.start, end: dates.end, dueDate: dates.dueDate };
    });
  }
  return [];
}
