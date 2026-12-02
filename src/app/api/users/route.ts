import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, searchParams, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { assertCompanyAccess } from "@/server/access";
import { createManagedUser, listManagedUsers } from "@/server/services/users";

export const runtime = "nodejs";

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.USER_VIEW);
  const { companyId } = searchParams(req);
  if (!companyId) throw new ApiError(400, "companyId is required", "invalid");
  assertCompanyAccess(user, companyId);
  return NextResponse.json({ data: await listManagedUsers(user, companyId) });
});

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.USER_MANAGE);
  const body = await readJson<Record<string, unknown>>(req);
  if (typeof body.companyId !== "string" || !body.companyId) throw new ApiError(400, "companyId is required", "invalid");
  assertCompanyAccess(user, body.companyId);
  return NextResponse.json({ data: await createManagedUser(user, body.companyId, body) }, { status: 201 });
});
