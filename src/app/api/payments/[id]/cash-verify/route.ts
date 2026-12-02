import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { verifyCashPayment } from "@/server/services/payments";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withApi<Ctx>(async (req: NextRequest, ctx) => {
  const user = await requireApiUser(PERMISSIONS.PAYMENT_APPROVE);
  const { id } = await ctx.params;
  const body = await readJson<{ evidenceNote?: string; attachmentId?: string }>(req);
  if (!body.evidenceNote || body.evidenceNote.trim().length < 5) {
    throw new ApiError(400, "Cash verification requires a description of the supporting evidence", "invalid");
  }
  return NextResponse.json({ data: await verifyCashPayment(user, id, body.evidenceNote, body.attachmentId) });
});