import { NextResponse, type NextRequest } from "next/server";
import { withApi, readJson, ApiError } from "@/lib/api";
import { resetPassword } from "@/server/services/auth";

export const runtime = "nodejs";

export const POST = withApi(async (req: NextRequest) => {
  const body = await readJson<{ token?: string; password?: string }>(req);
  if (!body.token || !body.password) throw new ApiError(400, "Token and new password are required", "invalid");
  await resetPassword(body.token, body.password, {
    ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    userAgent: req.headers.get("user-agent")?.slice(0, 500) ?? null,
  });
  return NextResponse.json({ data: { ok: true } });
});