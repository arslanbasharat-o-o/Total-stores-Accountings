import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { markNotificationRead } from "@/server/services/notifications";

export const runtime = "nodejs";

export const PATCH = withApi<{ params: Promise<{ id: string }> }>(async (_req: NextRequest, ctx) => {
  const user = await requireApiUser(PERMISSIONS.NOTIFICATION_VIEW);
  const { id } = await ctx.params;
  return NextResponse.json({ data: await markNotificationRead(user, id) });
});
