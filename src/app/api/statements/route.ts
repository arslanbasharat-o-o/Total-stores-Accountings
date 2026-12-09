import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, searchParams, intParam, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { resolveDateBounds } from "@/lib/dates";
import { createManualStatement, type ManualStatementTransactionInput } from "@/server/services/statements";
import { listStatements, statementCoverage, statementSummary } from "@/server/services/statementsQuery";

export const runtime = "nodejs";

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.STATEMENT_VIEW);
  const params = searchParams(req);
  if (!params.companyId) throw new ApiError(400, "companyId is required", "invalid");
  const { from, to } = resolveDateBounds(params.from, params.to);
  const year = params.year ? intParam(params.year, 0) : new Date().getFullYear();
  const month = params.month ? intParam(params.month, 0) : new Date().getMonth() + 1;
  const [statements, coverage, summary] = await Promise.all([
    listStatements(user, params.companyId, from, to),
    statementCoverage(user, params.companyId, year, month, from, to),
    statementSummary(user, params.companyId),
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
