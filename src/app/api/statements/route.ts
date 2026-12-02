import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, searchParams, intParam, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { resolveDateBounds } from "@/lib/dates";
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
