import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, searchParams, intParam, ApiError } from "@/lib/api";
import { hasPermission } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { currentPeriod, resolveDateBounds } from "@/lib/dates";
import { getDashboardData } from "@/server/services/reports";

export const runtime = "nodejs";

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser();
  if (!hasPermission(user, PERMISSIONS.DASHBOARD_VIEW) && !hasPermission(user, PERMISSIONS.REPORT_VIEW)) {
    throw new ApiError(403, "You do not have permission to view dashboard data", "forbidden");
  }
  const params = searchParams(req);
  if (!params.companyId) throw new ApiError(400, "companyId is required", "invalid");
  const fallback = currentPeriod();
  const { from, to } = resolveDateBounds(params.from, params.to);
  const anchor = to ?? from;
  const hasYear = Boolean(params.year?.trim());
  const hasMonth = Boolean(params.month?.trim());
  const data = await getDashboardData(user, {
    companyId: params.companyId,
    state: params.state,
    storeId: params.storeId,
    categoryId: params.categoryId,
    year: hasYear ? intParam(params.year, fallback.year) : anchor ? anchor.getFullYear() : undefined,
    month: hasMonth ? intParam(params.month, fallback.month) : anchor ? anchor.getMonth() + 1 : undefined,
    from,
    to,
  });
  return NextResponse.json({ data });
});
