import { NextResponse } from "next/server";
import { readJson, withApi } from "@/lib/api";
import { requireWhatsAppUser } from "@/server/integrations/whatsapp";
import { describeWhatsAppTools, invokeWhatsAppTool } from "@/server/integrations/whatsapp-tools";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const respond = (data: unknown) => NextResponse.json({ data }, {
  headers: { "Cache-Control": "private, no-store", Vary: "Authorization" },
});

export const GET = withApi(async (req) => {
  const user = await requireWhatsAppUser(req);
  return respond(describeWhatsAppTools(user, req.nextUrl.searchParams.get("companyId") ?? ""));
});

export const POST = withApi(async (req) => {
  const user = await requireWhatsAppUser(req);
  const body = await readJson<{ companyId?: unknown; tool?: unknown; arguments?: unknown }>(req);
  const companyId = typeof body.companyId === "string" ? body.companyId : "";
  return respond(await invokeWhatsAppTool(user, companyId, body.tool, body.arguments));
});
