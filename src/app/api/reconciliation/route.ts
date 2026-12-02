import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, searchParams, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { getReconciliationOverview } from "@/server/services/reports";

export const runtime = "nodejs";

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.RECONCILIATION_VIEW);
  const params = searchParams(req);
  if (!params.companyId) throw new ApiError(400, "companyId is required", "invalid");
  return NextResponse.json({ data: await getReconciliationOverview(user, params.companyId) });
});
