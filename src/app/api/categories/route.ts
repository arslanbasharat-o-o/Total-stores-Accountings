import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson } from "@/lib/api";
import { parseBoolean } from "@/lib/utils";
import { PERMISSIONS } from "@/lib/constants";
import { createCategory, listCategories } from "@/server/services/masterData";

export const runtime = "nodejs";

export const GET = withApi(async (req: NextRequest) => {
  await requireApiUser(PERMISSIONS.CATEGORY_VIEW);
  return NextResponse.json({ data: await listCategories(parseBoolean(req.nextUrl.searchParams.get("active"))) });
});

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.CATEGORY_MANAGE);
  const body = await readJson<Record<string, unknown>>(req);
  return NextResponse.json({ data: await createCategory(user, body) }, { status: 201 });
});
