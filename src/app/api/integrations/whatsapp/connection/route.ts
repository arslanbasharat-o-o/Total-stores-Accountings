import { NextResponse } from "next/server";
import { requireApiUser, withApi } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { hasWhatsAppKey, rotateWhatsAppKey, revokeWhatsAppKey } from "@/server/integrations/whatsapp";

export const runtime = "nodejs";
const respond = (data: unknown) => NextResponse.json({ data }, { headers: { "Cache-Control": "private, no-store" } });

export const GET = withApi(async () => {
  const user = await requireApiUser(PERMISSIONS.SETTINGS_MANAGE);
  return respond({ configured: await hasWhatsAppKey(user.id) });
});
export const POST = withApi(async () => {
  const user = await requireApiUser(PERMISSIONS.SETTINGS_MANAGE);
  return respond({ token: await rotateWhatsAppKey(user.id) });
});
export const DELETE = withApi(async () => {
  const user = await requireApiUser(PERMISSIONS.SETTINGS_MANAGE);
  await revokeWhatsAppKey(user.id);
  return respond({ configured: false });
});
