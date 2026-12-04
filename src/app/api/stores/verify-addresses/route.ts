import { NextResponse, type NextRequest } from "next/server";
import { ApiError, readJson, requireApiUser, withApi } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { verifyCompanyStoreAddresses } from "@/server/services/masterData";

export const runtime = "nodejs";

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.STORE_MANAGE);
  const body = await readJson<{ companyId?: unknown }>(req);
  const companyId = typeof body.companyId === "string" ? body.companyId.trim() : "";
  if (!companyId) throw new ApiError(400, "companyId is required", "invalid");
  const result = await verifyCompanyStoreAddresses(user, companyId);
  return NextResponse.json({ data: result }, { headers: { "Cache-Control": "private, no-store" } });
});
