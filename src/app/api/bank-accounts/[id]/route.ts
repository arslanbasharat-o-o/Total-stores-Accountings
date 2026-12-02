import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { updateBankAccount } from "@/server/services/masterData";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = withApi<Ctx>(async (req: NextRequest, ctx) => {
  const user = await requireApiUser(PERMISSIONS.BANKACCOUNT_MANAGE);
  const { id } = await ctx.params;
  const body = await readJson<Record<string, unknown>>(req);
  return NextResponse.json({ data: await updateBankAccount(user, id, body) });
});