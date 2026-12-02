import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { cancelPayable } from "@/server/services/payables";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withApi<Ctx>(async (req: NextRequest, ctx) => {
  const user = await requireApiUser(PERMISSIONS.PAYABLE_CANCEL);
  const { id } = await ctx.params;
  const body = await readJson<{ reason?: string }>(req);
  if (!body.reason || body.reason.trim().length < 3) throw new ApiError(400, "A cancellation reason is required", "invalid");
  return NextResponse.json({ data: await cancelPayable(user, id, body.reason) });
});