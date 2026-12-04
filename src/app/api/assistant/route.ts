import { NextResponse } from "next/server";
import { ApiError, readJson, requireApiUser, withApi } from "@/lib/api";
import { canAccessCompany } from "@/lib/auth/access";
import { parseAssistantMessages, runAssistant, type AssistantMessage } from "@/server/ai/assistant";
import { runLocalAgentFallback } from "@/server/ai/local-agent";

export const runtime = "nodejs";

const FALLBACK_CODES = new Set([
  "ai_not_configured",
  "ai_unavailable",
  "ai_incomplete",
  "ai_empty_result",
  "ai_invalid_result",
]);

export const POST = withApi(async (req) => {
  const user = await requireApiUser();
  const body = await readJson<{
    companyId?: unknown;
    messages?: unknown;
    depth?: unknown;
    attachments?: unknown;
  }>(req);
  if (typeof body?.companyId !== "string" || !body.companyId) {
    throw new ApiError(400, "Choose a workspace", "invalid");
  }
  if (!canAccessCompany(user, body.companyId)) {
    throw new ApiError(403, "You do not have access to this workspace", "company_forbidden");
  }
  const messages: AssistantMessage[] = parseAssistantMessages(body.messages);
  const lastUser = messages[messages.length - 1];
  try {
    const data = await runAssistant(user, body.companyId, messages, {
      depth: body.depth,
      attachments: body.attachments,
    });
    return NextResponse.json({ data }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    // Keep live read tools and structured quick actions working when an API key
    // is not configured or the upstream service is temporarily unavailable.
    if (error instanceof ApiError && FALLBACK_CODES.has(error.code)) {
      const data = await runLocalAgentFallback(user, body.companyId, lastUser.content);
      return NextResponse.json({ data }, { headers: { "Cache-Control": "private, no-store" } });
    }
    throw error;
  }
});
