import { NextResponse } from "next/server";
import { withApi, requireApiUser, readJson, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { cleanCompanyData } from "@/server/services/admin";

export const runtime = "nodejs";

export const POST = withApi(async (req) => {
  const user = await requireApiUser(PERMISSIONS.SETTINGS_MANAGE);
  const body = await readJson<{ companyId?: string; confirmation?: string }>(req);
  if (!body.companyId || typeof body.confirmation !== "string") {
    throw new ApiError(400, "Company and confirmation are required", "invalid");
  }
  if (!user.companyIds.includes(body.companyId) && user.roleKey !== "SUPER_ADMIN") {
    throw new ApiError(403, "You cannot manage this company", "forbidden");
  }
  return NextResponse.json({ data: await cleanCompanyData(user, body.companyId, body.confirmation) });
});
