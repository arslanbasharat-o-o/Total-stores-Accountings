import { NextResponse } from "next/server";
import { ApiError, readJson, requireApiUser, withApi } from "@/lib/api";
import { confirmAssistantAction } from "@/server/ai/assistant";

export const runtime = "nodejs";

export const POST = withApi(async (req) => {
  const user = await requireApiUser();
  const body = await readJson<{ companyId?: unknown; token?: unknown }>(req);
  if (typeof body?.companyId !== "string" || !body.companyId) {
    throw new ApiError(400, "Choose a workspace", "invalid");
  }
  const data = await confirmAssistantAction(user, body.companyId, body.token);
  return NextResponse.json({ data }, { headers: { "Cache-Control": "private, no-store" } });
});
