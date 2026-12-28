import { NextResponse } from "next/server";
import { ApiError, readJson, withApi } from "@/lib/api";
import { canAccessCompany } from "@/lib/auth/access";
import { parseAssistantMessages, runAssistant } from "@/server/ai/assistant";
import { runLocalAgentFallback } from "@/server/ai/local-agent";
import { requireWhatsAppUser } from "@/server/integrations/whatsapp";

export const runtime = "nodejs";
export const POST = withApi(async (req) => {
  const user = await requireWhatsAppUser(req);
  const body = await readJson<{ companyId?: unknown; messages?: unknown }>(req);
  if (typeof body.companyId !== "string" || !canAccessCompany(user, body.companyId)) {
    throw new ApiError(403, "Workspace access required", "company_forbidden");
  }
  const messages = parseAssistantMessages(body.messages);
  let data;
  try {
    data = await runAssistant(user, body.companyId, messages);
  } catch (error) {
    if (!(error instanceof ApiError) || !["ai_not_configured", "ai_unavailable", "ai_incomplete", "ai_empty_result", "ai_invalid_result"].includes(error.code)) throw error;
    data = await runLocalAgentFallback(user, body.companyId, messages[messages.length - 1].content);
  }
  return NextResponse.json({ data }, { headers: { "Cache-Control": "private, no-store" } });
});
