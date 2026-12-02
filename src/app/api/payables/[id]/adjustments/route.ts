import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { applyAdjustment } from "@/server/services/payables";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withApi<Ctx>(async (req: NextRequest, ctx) => {
  const user = await requireApiUser(PERMISSIONS.PAYABLE_EDIT);
  const { id } = await ctx.params;
  const body = await readJson<{ amountCents?: number; reason?: string }>(req);
  if (body.amountCents === undefined || !Number.isInteger(body.amountCents) || body.amountCents === 0) {
    throw new ApiError(400, "A non-zero whole-cent adjustment is required", "invalid_amount");
  }
  if (!body.reason || body.reason.trim().length < 3) throw new ApiError(400, "An adjustment reason is required", "invalid");
  const updated = await applyAdjustment(user, id, body.amountCents, body.reason);
  return NextResponse.json({ data: updated });
});