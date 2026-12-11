import { NextResponse } from "next/server";
import { withApi, requireApiUser } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { markAllNotificationsRead } from "@/server/services/notifications";

export const runtime = "nodejs";

export const POST = withApi(async () => {
  const user = await requireApiUser(PERMISSIONS.NOTIFICATION_VIEW);
  return NextResponse.json({ data: await markAllNotificationsRead(user) });
});
