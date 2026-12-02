import { NextResponse } from "next/server";
import { withApi } from "@/lib/api";
import { destroySession } from "@/lib/auth/session";

export const runtime = "nodejs";

export const POST = withApi(async () => {
  await destroySession();
  return NextResponse.json({ data: { ok: true } });
});