import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { updateStoreRent } from "@/server/services/store-business-profile";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = withApi<Ctx>(async (req: NextRequest, ctx) => {
  const user = await requireApiUser(PERMISSIONS.PAYABLE_EDIT);
  const { id } = await ctx.params;
  const body = await readJson<{ rentAmount?: unknown }>(req);
  return NextResponse.json({ data: await updateStoreRent(user, id, body.rentAmount) });
});
