import { NextResponse } from "next/server";
import { withApi, requireApiUser } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { listUserNotifications } from "@/server/services/notifications";

export const runtime = "nodejs";

export const GET = withApi(async () => {
  const user = await requireApiUser(PERMISSIONS.NOTIFICATION_VIEW);
  return NextResponse.json({ data: await listUserNotifications(user) });
});
