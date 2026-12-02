import { NextResponse } from "next/server";
import { withApi, requireApiUser } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { confirmMatch } from "@/server/services/reconciliation";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withApi<Ctx>(async (_req, ctx) => {
  const user = await requireApiUser(PERMISSIONS.RECONCILIATION_APPROVE);
  const { id } = await ctx.params;
  return NextResponse.json({ data: await confirmMatch(user, id) });
});