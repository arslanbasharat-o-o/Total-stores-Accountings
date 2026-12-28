import { NextResponse } from "next/server";
import { ApiError, readJson, withApi } from "@/lib/api";
import { confirmAssistantAction } from "@/server/ai/assistant";
import { requireWhatsAppUser } from "@/server/integrations/whatsapp";

export const runtime = "nodejs";
export const POST = withApi(async (req) => {
  const user = await requireWhatsAppUser(req);
  const body = await readJson<{ companyId?: unknown; token?: unknown; confirmed?: unknown }>(req);
  if (typeof body.companyId !== "string" || body.confirmed !== true) {
    throw new ApiError(400, "Explicit confirmation is required", "invalid");
  }
  const data = await confirmAssistantAction(user, body.companyId, body.token);
  return NextResponse.json({ data }, { headers: { "Cache-Control": "private, no-store" } });
});
