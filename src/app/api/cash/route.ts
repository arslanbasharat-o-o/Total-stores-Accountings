import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson } from "@/lib/api";
import { getCash, saveCash } from "@/server/services/cash";
export const dynamic = "force-dynamic";
export const GET = withApi(async (req: NextRequest) => NextResponse.json({ data: await getCash({ user: await requireApiUser() }, req.nextUrl.searchParams.get("companyId") || undefined, req.nextUrl.searchParams.get("month") || undefined) }));
export const POST = withApi(async (req: NextRequest) => NextResponse.json({ data: await saveCash({ user: await requireApiUser() }, await readJson(req)) }));
