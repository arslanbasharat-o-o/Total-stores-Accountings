import { NextResponse, type NextRequest } from "next/server";
import { withApi, readJson, ApiError } from "@/lib/api";
import { createSession } from "@/lib/auth/session";
import { authenticateUser } from "@/server/services/auth";

export const runtime = "nodejs";

export const POST = withApi(async (req: NextRequest) => {
  const body = await readJson<{ email?: string; password?: string }>(req);
  if (!body.email || !body.password) {
    throw new ApiError(400, "Email and password are required", "invalid");
  }
  const user = await authenticateUser(body.email, body.password, {
    ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    userAgent: req.headers.get("user-agent")?.slice(0, 500) ?? null,
  });
  await createSession(user.id);
  return NextResponse.json({
    data: {
      id: user.id,
      name: user.name,
      email: user.email,
      mustChangePassword: user.mustChangePassword,
    },
  });
});