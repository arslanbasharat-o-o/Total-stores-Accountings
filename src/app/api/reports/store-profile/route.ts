import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, searchParams, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { getStoreFinancialProfile } from "@/server/services/reports";

export const runtime = "nodejs";

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.REPORT_VIEW);
  const params = searchParams(req);
  if (!params.storeId) throw new ApiError(400, "storeId is required", "invalid");
  const profile = await getStoreFinancialProfile(user, params.storeId);
  if (!profile) throw new ApiError(404, "Store not found", "not_found");
  return NextResponse.json({ data: profile });
});