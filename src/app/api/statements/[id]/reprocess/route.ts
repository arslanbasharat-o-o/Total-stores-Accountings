import { NextResponse } from "next/server";
import { withApi, requireApiUser } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { reprocessPendingStatement } from "@/server/services/combined-statements";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withApi<Ctx>(async (_req, ctx) => {
  const user = await requireApiUser(PERMISSIONS.STATEMENT_UPLOAD);
  const { id } = await ctx.params;
  return NextResponse.json({ data: await reprocessPendingStatement(user, id) });
});
