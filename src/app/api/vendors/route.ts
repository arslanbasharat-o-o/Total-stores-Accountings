import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, searchParams, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { listVendors } from "@/server/services/masterData";

export const runtime = "nodejs";

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.VENDOR_VIEW);
  const params = searchParams(req);
  if (!params.companyId) throw new ApiError(400, "companyId is required", "invalid");
  return NextResponse.json({
    data: await listVendors(user, {
      companyId: params.companyId,
      search: params.search,
      activeOnly: params.active === "true",
    }),
  });
});
