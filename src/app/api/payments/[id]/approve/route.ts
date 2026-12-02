import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { approvePayment } from "@/server/services/payments";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withApi<Ctx>(async (req: NextRequest, ctx) => {
  const user = await requireApiUser(PERMISSIONS.PAYMENT_APPROVE);
  const { id } = await ctx.params;
  const body = await readJson<{ note?: string }>(req).catch(() => ({ note: undefined }));
  return NextResponse.json({ data: await approvePayment(user, id, body.note) });
});