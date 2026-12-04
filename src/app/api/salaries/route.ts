import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, searchParams, intParam, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { resolveDateBounds } from "@/lib/dates";
import { listSalaryImports, listSalaryRecords, salaryOverview } from "@/server/services/salaryQuery";

export const runtime = "nodejs";

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.SALARY_VIEW);
  const params = searchParams(req);
  if (!params.companyId) throw new ApiError(400, "companyId is required", "invalid");
  const { from, to } = resolveDateBounds(params.from, params.to);
  const [imports, records, overview] = await Promise.all([
    listSalaryImports(user, params.companyId),
    listSalaryRecords(user, {
      companyId: params.companyId,
      year: params.year ? intParam(params.year, 0) : undefined,
      month: params.month ? intParam(params.month, 0) : undefined,
      from,
      to,
      storeState: params.storeState,
      storeId: params.storeId,
      status: params.status,
      search: params.search,
    }),
    salaryOverview(user, params.companyId),
  ]);
  return NextResponse.json({ data: { imports, records, overview } });
});
