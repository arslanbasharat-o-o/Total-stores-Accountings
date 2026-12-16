import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { periodEnd, periodStart } from "@/lib/dates";
import { type AuthUser } from "@/lib/auth/access";
import { assertBankAccountAccess, assertCompanyAccess } from "@/server/access";
import { statementAccountIds } from "@/lib/statement-account-scope";

function bankAccountScope(user: AuthUser) {
  if (user.roleKey === "STORE_MANAGER" || user.storeIds.length > 0) {
    return { storeId: { in: user.storeIds.length ? user.storeIds : ["__none__"] } };
  }
  return {};
}

function statementScope(user: AuthUser, companyId: string): Prisma.BankStatementWhereInput {
  if (user.roleKey === "STORE_MANAGER" && !user.storeIds.length) return { id: "__none__" };
  return {
    bankAccount: { companyId },
    ...(user.roleKey === "STORE_MANAGER" || user.storeIds.length > 0 ? {
      OR: [
        { bankAccount: { storeId: { in: user.storeIds } } },
        { uploadedById: user.id, meta: { path: ["accountPending"], equals: true } },
      ],
    } : {}),
  };
}

export async function listStatements(user: AuthUser, companyId: string, from?: Date, to?: Date) {
  assertCompanyAccess(user, companyId);
  return prisma.bankStatement.findMany({
    where: {
      ...statementScope(user, companyId),
      ...(from || to
        ? {
            ...(to ? { periodStart: { lte: to } } : {}),
            ...(from ? { periodEnd: { gte: from } } : {}),
          }
        : {}),
    },
    include: {
      bankAccount: { select: { id: true, nickname: true, institution: true, last4: true, type: true } },
      uploadedBy: { select: { name: true } },
      _count: { select: { transactions: true } },
    },
    orderBy: { periodStart: "desc" },
  });
}

export async function getStatementDetail(user: AuthUser, statementId: string) {
  const statement = await prisma.bankStatement.findUnique({
    where: { id: statementId },
    include: {
      bankAccount: true,
      uploadedBy: { select: { name: true } },
      transactions: {
        orderBy: [{ transactionDate: "asc" }, { createdAt: "asc" }],
        include: {
          matches: {
            include: { payment: { select: { id: true, reference: true, amountCents: true } } },
          },
        },
      },
    },
  });
  if (!statement) throw new ApiError(404, "Statement not found", "not_found");
  assertCompanyAccess(user, statement.bankAccount.companyId);
  if (user.roleKey === "STORE_MANAGER" && !user.storeIds.length) throw new ApiError(403, "No stores are assigned to this user", "store_forbidden");
  const pending = (statement.meta as { accountPending?: boolean } | null)?.accountPending === true;
  if (pending && (user.roleKey === "STORE_MANAGER" || user.storeIds.length > 0)) {
    if (statement.uploadedById !== user.id) throw new ApiError(403, "This unidentified statement belongs to another uploader", "forbidden");
  } else assertBankAccountAccess(user, statement.bankAccount);
  return statement;
}

export async function statementCoverage(
  user: AuthUser,
  companyId: string,
  year: number,
  month: number,
  from?: Date,
  to?: Date,
) {
  assertCompanyAccess(user, companyId);
  const start = from ?? periodStart(year, month);
  const end = to ?? periodEnd(year, month);
  const [accounts, aliasStatements] = await Promise.all([
    prisma.bankAccount.findMany({
      where: {
        companyId,
        ...bankAccountScope(user),
        active: true,
        OR: [
          { statements: { some: { periodStart: { lte: end }, periodEnd: { gte: start } } } },
          { transactions: { some: { transactionDate: { gte: start, lte: end } } } },
          { payments: { some: { paymentDate: { gte: start, lte: end } } } },
        ],
      },
      include: {
        statements: {
          where: { periodStart: { lte: end }, periodEnd: { gte: start } },
          select: { id: true, periodStart: true, periodEnd: true, status: true },
        },
        _count: {
          select: {
            transactions: { where: { transactionDate: { gte: start, lte: end } } },
          },
        },
      },
      orderBy: { nickname: "asc" },
    }),
    prisma.bankStatement.findMany({
      where: {
        bankAccount: { companyId, active: true },
        periodStart: { lte: end },
        periodEnd: { gte: start },
        status: { in: ["IMPORTED", "NEEDS_REVIEW"] },
        meta: { path: ["combinedSource"], equals: true },
      },
      select: { id: true, bankAccountId: true, periodStart: true, periodEnd: true, status: true, meta: true },
    }),
  ]);
  const aliasCovered = new Map<string, { id: string; periodStart: Date; periodEnd: Date; status: string }[]>();
  for (const stmt of aliasStatements) {
    for (const id of statementAccountIds(stmt.bankAccountId, stmt.meta)) {
      if (id === stmt.bankAccountId) continue;
      aliasCovered.set(id, [...(aliasCovered.get(id) ?? []), { id: stmt.id, periodStart: stmt.periodStart, periodEnd: stmt.periodEnd, status: stmt.status }]);
    }
  }
  return accounts.map((a) => {
    const combinedMatches = aliasCovered.get(a.id) ?? [];
    const statements = a.statements.length ? a.statements : combinedMatches;
    return { ...a, statements, covered: statements.length > 0 };
  });
}

export async function statementSummary(user: AuthUser, companyId: string, from?: Date, to?: Date) {
  assertCompanyAccess(user, companyId);
  const accountFilter = { companyId, ...bankAccountScope(user) };
  const hasRange = Boolean(from || to);
  const statementWhere = {
    ...statementScope(user, companyId),
    ...(hasRange
      ? {
          ...(to ? { periodStart: { lte: to } } : {}),
          ...(from ? { periodEnd: { gte: from } } : {}),
        }
      : {}),
  };
  const txRangeFilter = hasRange
    ? {
        transactionDate: {
          ...(from ? { gte: from } : {}),
          ...(to ? { lte: to } : {}),
        },
      }
    : {};
  const [statements, transactions, reconciled, unreconciled, accounts] = await Promise.all([
    prisma.bankStatement.count({ where: statementWhere }),
    prisma.bankTransaction.count({ where: { bankAccount: accountFilter, ...txRangeFilter } }),
    prisma.bankTransaction.count({ where: { bankAccount: accountFilter, status: "RECONCILED", ...txRangeFilter } }),
    prisma.bankTransaction.count({
      where: { bankAccount: accountFilter, status: { in: ["UNRECONCILED", "PARTIALLY_RECONCILED"] }, ...txRangeFilter },
    }),
    prisma.bankAccount.count({
      where: {
        ...accountFilter,
        active: true,
        OR: hasRange
          ? [
              { statements: { some: { ...(to ? { periodStart: { lte: to } } : {}), ...(from ? { periodEnd: { gte: from } } : {}) } } },
              { transactions: { some: txRangeFilter } },
              { payments: { some: { paymentDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } } },
            ]
          : [{ statements: { some: {} } }, { transactions: { some: {} } }, { payments: { some: {} } }],
      },
    }),
  ]);
  return { statements, transactions, reconciled, unreconciled, accounts };
}
