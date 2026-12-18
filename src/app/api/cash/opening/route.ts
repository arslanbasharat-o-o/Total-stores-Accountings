import { NextResponse, type NextRequest } from "next/server";
import { requireApiUser, readJson, withApi } from "@/lib/api";
import { saveCashOpening } from "@/server/services/cash";
export const POST = withApi(async (req: NextRequest) => NextResponse.json({ data: await saveCashOpening(await requireApiUser(), await readJson(req)) }));
