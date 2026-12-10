import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { updateChargebackStatus } from "@/server/services/chargebacks";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = withApi<Ctx>(async (req: NextRequest, ctx) => {
  const user = await requireApiUser(PERMISSIONS.SALARY_IMPORT);
  const { id } = await ctx.params;
  const body = await readJson<Record<string, unknown>>(req);
  return NextResponse.json({ data: await updateChargebackStatus(user, id, body) });
});