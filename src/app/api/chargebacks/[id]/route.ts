import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, ApiError } from "@/lib/api";
import { hasSalaryPermission } from "@/lib/auth/access";
import { updateChargebackStatus } from "@/server/services/chargebacks";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = withApi<Ctx>(async (req: NextRequest, ctx) => {
  const user = await requireApiUser();
  if (!hasSalaryPermission(user, "chargeback")) {
    throw new ApiError(403, "You do not have permission to update chargebacks", "forbidden");
  }
  const { id } = await ctx.params;
  const body = await readJson<Record<string, unknown>>(req);
  return NextResponse.json({ data: await updateChargebackStatus(user, id, body) });
});