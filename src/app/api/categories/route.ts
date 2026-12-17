import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, ApiError } from "@/lib/api";
import { parseBoolean } from "@/lib/utils";
import { PERMISSIONS } from "@/lib/constants";
import { hasAnyPayablePermission, hasPermission } from "@/lib/auth/access";
import { createCategory, listCategories } from "@/server/services/masterData";

export const runtime = "nodejs";

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser();
  if (
    !hasPermission(user, PERMISSIONS.CATEGORY_VIEW) &&
    !hasAnyPayablePermission(user, "view") &&
    !hasPermission(user, PERMISSIONS.PAYMENT_VIEW) &&
    !hasPermission(user, PERMISSIONS.REPORT_VIEW)
  ) {
    throw new ApiError(403, "You do not have permission to view categories", "forbidden");
  }
  return NextResponse.json({ data: await listCategories(parseBoolean(req.nextUrl.searchParams.get("active"))) });
});

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.CATEGORY_MANAGE);
  const body = await readJson<Record<string, unknown>>(req);
  return NextResponse.json({ data: await createCategory(user, body) }, { status: 201 });
});
