import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, searchParams, intParam, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { currentPeriod, periodEnd, periodStart, resolveDateBounds } from "@/lib/dates";
import { createManualStatement, type ManualStatementTransactionInput } from "@/server/services/statements";
import { listStatements, statementCoverage, statementSummary } from "@/server/services/statementsQuery";

export const runtime = "nodejs";

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.STATEMENT_VIEW);
  const params = searchParams(req);
  if (!params.companyId) throw new ApiError(400, "companyId is required", "invalid");
  const { from, to } = resolveDateBounds(params.from, params.to);
  const year = params.year ? intParam(params.year, 0) : 0;
  const month = params.month ? intParam(params.month, 0) : 0;
  const hasMonth = year >= 2000 && year <= 2100 && month >= 1 && month <= 12;
  const filterFrom = from ?? (hasMonth ? periodStart(year, month) : undefined);
  const filterTo = to ?? (hasMonth ? periodEnd(year, month) : undefined);
  const coveragePeriod = hasMonth ? { year, month } : currentPeriod();
  const [statements, coverage, summary] = await Promise.all([
    listStatements(user, params.companyId, filterFrom, filterTo),
    statementCoverage(user, params.companyId, coveragePeriod.year, coveragePeriod.month, from, to),
    statementSummary(user, params.companyId, filterFrom, filterTo),
  ]);
  return NextResponse.json({ data: { statements, coverage, summary } });
});

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.STATEMENT_UPLOAD);
  const body = await readJson<{
    bankAccountId?: string;
    periodStart?: string;
    periodEnd?: string;
    openingBalanceCents?: number | null;
    closingBalanceCents?: number | null;
    fileName?: string | null;
    notes?: string | null;
    transactions?: ManualStatementTransactionInput[];
  }>(req);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ApiError(400, "Enter valid statement details", "invalid");
  }
  const result = await createManualStatement(user, {
    bankAccountId: String(body.bankAccountId ?? ""),
    periodStart: String(body.periodStart ?? ""),
    periodEnd: String(body.periodEnd ?? ""),
    openingBalanceCents: body.openingBalanceCents ?? null,
    closingBalanceCents: body.closingBalanceCents ?? null,
    fileName: body.fileName ?? null,
    notes: body.notes ?? null,
    transactions: Array.isArray(body.transactions) ? body.transactions : [],
  });
  return NextResponse.json({ data: result }, { status: 201 });
});
