import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { getStoreBusinessDetails, updateStoreBusinessDetails } from "@/server/services/store-business-profile";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withApi<Ctx>(async (_req: NextRequest, ctx) => {
  const user = await requireApiUser(PERMISSIONS.STORE_DETAILS_MANAGE);
  const { id } = await ctx.params;
  return NextResponse.json(
    { data: await getStoreBusinessDetails(user, id) },
    { headers: { "Cache-Control": "private, no-store" } },
  );
});

export const PATCH = withApi<Ctx>(async (req: NextRequest, ctx) => {
  const user = await requireApiUser(PERMISSIONS.STORE_DETAILS_MANAGE);
  const { id } = await ctx.params;
  const body = await readJson<Record<string, unknown>>(req);
  return NextResponse.json(
    { data: await updateStoreBusinessDetails(user, id, body) },
    { headers: { "Cache-Control": "private, no-store" } },
  );
});
