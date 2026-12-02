import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, searchParams, intParam, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { currentPeriod } from "@/lib/dates";
import { getMonthlyExpenseComparison } from "@/server/services/reports";

export const runtime = "nodejs";

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.REPORT_VIEW);
  const params = searchParams(req);
  if (!params.companyId) throw new ApiError(400, "companyId is required", "invalid");
  const now = currentPeriod();
  return NextResponse.json({
    data: await getMonthlyExpenseComparison(
      user,
      params.companyId,
      params.year ? intParam(params.year, now.year) : now.year,
      params.month ? intParam(params.month, now.month) : now.month,
      { state: params.state, storeId: params.storeId },
    ),
  });
});
