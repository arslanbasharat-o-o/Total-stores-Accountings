import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, searchParams, intParam, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { currentPeriod, resolveDateBounds } from "@/lib/dates";
import { getPayableReportRows, summarizeRows } from "@/server/services/reports";

export const runtime = "nodejs";

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.REPORT_VIEW);
  const params = searchParams(req);
  if (!params.companyId) throw new ApiError(400, "companyId is required", "invalid");
  const now = currentPeriod();
  const { from, to } = resolveDateBounds(params.from, params.to);
  const anchor = to ?? from;
  const rows = await getPayableReportRows(user, {
    companyId: params.companyId,
    state: params.state,
    storeId: params.storeId,
    categoryId: params.categoryId,
    search: params.search,
    status: params.status,
    paymentStatus: params.paymentStatus,
    bankStatus: params.bankStatus,
    year: params.year ? intParam(params.year, now.year) : anchor ? anchor.getFullYear() : now.year,
    month: params.month ? intParam(params.month, now.month) : anchor ? anchor.getMonth() + 1 : now.month,
    from,
    to,
  });
  return NextResponse.json({ data: { rows, summary: summarizeRows(rows) } });
});
