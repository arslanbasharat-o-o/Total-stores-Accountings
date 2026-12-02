import { NextResponse, type NextRequest } from "next/server";
import { withApi, readJson, requireApiUser, ApiError } from "@/lib/api";
import { changePassword } from "@/server/services/auth";

export const runtime = "nodejs";

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser();
  const body = await readJson<{ currentPassword?: string; newPassword?: string }>(req);
  if (!body.currentPassword || !body.newPassword) {
    throw new ApiError(400, "Current and new passwords are required", "invalid");
  }
  await changePassword(user.id, body.currentPassword, body.newPassword);
  return NextResponse.json({ data: { ok: true } });
});