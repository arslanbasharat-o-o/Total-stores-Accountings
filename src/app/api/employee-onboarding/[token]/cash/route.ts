import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson } from "@/lib/api";
import { getCash, saveCash } from "@/server/services/cash";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ token: string }> };
export const GET = withApi<Ctx>(async (req: NextRequest, ctx) => NextResponse.json({ data: await getCash({ token: (await ctx.params).token }, undefined, req.nextUrl.searchParams.get("month") || undefined) }, { headers: { "Cache-Control": "no-store, private" } }));
export const POST = withApi<Ctx>(async (req: NextRequest, ctx) => NextResponse.json({ data: await saveCash({ token: (await ctx.params).token }, await readJson(req)) }, { headers: { "Cache-Control": "no-store, private" } }));
