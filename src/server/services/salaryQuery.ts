import { prisma } from "@/lib/db";
import { accessibleStoreFilter, canAccessStore, type AuthUser } from "@/lib/auth/access";
import { ApiError } from "@/lib/errors";
import { assertCompanyAccess } from "@/server/access";
import { stateNamesForFilter } from "@/lib/us-states";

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
                ],
              },
            },
          }
        : {}),
    },
    include: {
      employee: { select: { id: true, name: true, status: true } },
      store: { select: { id: true, name: true } },
      payable: { select: { id: true, paymentStatus: true, bankStatus: true, totalAmountCents: true, paidCents: true, verifiedCents: true } },
    },
    orderBy: [{ periodYear: "desc" }, { periodMonth: "desc" }, { employee: { name: "asc" } }],
    take: 1000,
  });
  return records.map(({ workingHours, workingHoursHundredths, ...record }) => ({
    ...record,
    workingHours: workingHoursHundredths === null
      ? workingHours
      : workingHoursHundredths / 100,
  }));
}

export async function salaryOverview(user: AuthUser, companyId: string) {
  assertCompanyAccess(user, companyId);
  const scope = accessibleStoreFilter(user);
  const storeScope = scope.id ? { id: scope.id } : {};
  const salaryStoreWhere = { companyId, ...storeScope };
  const [imports, records, totals] = await Promise.all([
    prisma.salaryImport.count({
      where: {
        companyId,
        ...(scope.id
          ? {
              OR: [
                { storeId: { in: scope.id.in } },
                { salaryRecords: { some: { storeId: { in: scope.id.in } } } },
              ],
            }
          : {}),
      },
    }),
    prisma.salaryRecord.count({ where: { store: salaryStoreWhere } }),
    prisma.salaryRecord.aggregate({ where: { store: salaryStoreWhere }, _sum: { netSalaryCents: true } }),
  ]);
  return { imports, records, totalNetSalaryCents: totals._sum.netSalaryCents ?? 0 };
}
