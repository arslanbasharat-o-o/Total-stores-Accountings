import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser } from "@/lib/api";
import { parseBoolean } from "@/lib/utils";
import { PERMISSIONS } from "@/lib/constants";
import { listCategories } from "@/server/services/masterData";

export const runtime = "nodejs";

export const GET = withApi(async (req: NextRequest) => {
  await requireApiUser(PERMISSIONS.CATEGORY_VIEW);
  return NextResponse.json({ data: await listCategories(parseBoolean(req.nextUrl.searchParams.get("active"))) });
});
