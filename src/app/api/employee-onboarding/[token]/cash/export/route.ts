import { type NextRequest } from "next/server";
import { withApi } from "@/lib/api";
import { exportCash } from "@/server/services/cash-export";
export const GET = withApi<{params: Promise<{token:string}>}>(async (req:NextRequest,ctx) => exportCash({token:(await ctx.params).token},req.nextUrl.searchParams));
