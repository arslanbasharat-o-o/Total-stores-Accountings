import { NextResponse, type NextRequest } from "next/server";
import { withApi, readJson, ApiError } from "@/lib/api";
import { requestPasswordReset } from "@/server/services/auth";

export const runtime = "nodejs";

export const POST = withApi(async (req: NextRequest) => {
  const body = await readJson<{ email?: string }>(req);
  if (!body.email) throw new ApiError(400, "Email is required", "invalid");
  const result = await requestPasswordReset(body.email, {
    ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    userAgent: req.headers.get("user-agent")?.slice(0, 500) ?? null,
  });
  return NextResponse.json({ data: result });
});