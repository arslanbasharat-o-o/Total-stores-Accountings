import { NextResponse, type NextRequest } from "next/server";
import { withApi, readJson } from "@/lib/api";
import { getEmployeeProfileLink, submitEmployeeProfileLink } from "@/server/services/employee-profile-links";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const privateHeaders = { "Cache-Control": "no-store, private" };

type Ctx = { params: Promise<{ token: string }> };

export const GET = withApi<Ctx>(async (_req, ctx) => {
  const { token } = await ctx.params;
  return NextResponse.json({ data: await getEmployeeProfileLink(token) }, { headers: privateHeaders });
});

export const POST = withApi<Ctx>(async (req: NextRequest, ctx) => {
  const { token } = await ctx.params;
  const body = await readJson<Record<string, unknown>>(req);
  return NextResponse.json({ data: await submitEmployeeProfileLink(token, body) }, { headers: privateHeaders });
});
