import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, searchParams, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { getAgingReport } from "@/server/services/reports";

export const runtime = "nodejs";

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.REPORT_VIEW);
  const params = searchParams(req);
  if (!params.companyId) throw new ApiError(400, "companyId is required", "invalid");
  return NextResponse.json({
    data: await getAgingReport(user, {
      companyId: params.companyId,
      state: params.state,
      storeId: params.storeId,
      categoryId: params.categoryId,
    }),
  });
});
