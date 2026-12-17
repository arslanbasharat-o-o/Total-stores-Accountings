import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { deleteCustomRole, updateRole } from "@/server/services/users";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = withApi<Ctx>(async (req: NextRequest, ctx) => {
  const user = await requireApiUser(PERMISSIONS.USER_MANAGE);
  const { id } = await ctx.params;
  const body = await readJson<Record<string, unknown>>(req);
  if (!body || typeof body !== "object") throw new ApiError(400, "Invalid role update", "invalid");
  return NextResponse.json({ data: await updateRole(user, id, body) });
});

export const DELETE = withApi<Ctx>(async (_req: NextRequest, ctx) => {
  const user = await requireApiUser(PERMISSIONS.USER_MANAGE);
  const { id } = await ctx.params;
  return NextResponse.json({ data: await deleteCustomRole(user, id) });
});
