import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { assertCompanyAccess } from "@/server/access";
import { updateManagedUser } from "@/server/services/users";

type Context = { params: Promise<{ id: string }> };

export const PATCH = withApi<Context>(async (req: NextRequest, context) => {
  const user = await requireApiUser(PERMISSIONS.USER_MANAGE);
  const { id } = await context.params;
  const body = await readJson<Record<string, unknown>>(req);
  if (typeof body.companyId !== "string" || !body.companyId) throw new ApiError(400, "companyId is required", "invalid");
  assertCompanyAccess(user, body.companyId);
  return NextResponse.json({ data: await updateManagedUser(user, body.companyId, id, body) });
});
