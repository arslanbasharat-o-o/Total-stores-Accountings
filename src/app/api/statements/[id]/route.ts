import { NextResponse } from "next/server";
import { withApi, requireApiUser } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { getStatementDetail } from "@/server/services/statementsQuery";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withApi<Ctx>(async (_req, ctx) => {
  const user = await requireApiUser(PERMISSIONS.STATEMENT_VIEW);
  const { id } = await ctx.params;
  return NextResponse.json({ data: await getStatementDetail(user, id) });
});
