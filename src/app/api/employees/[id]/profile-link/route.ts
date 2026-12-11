import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { createEmployeeProfileLink } from "@/server/services/employee-profile-links";

export const runtime = "nodejs";

export const POST = withApi<{ params: Promise<{ id: string }> }>(async (req: NextRequest, ctx) => {
  const user = await requireApiUser(PERMISSIONS.EMPLOYEE_MANAGE);
  const { id } = await ctx.params;
  const link = await createEmployeeProfileLink(user, id);
  const base = process.env.APP_URL ?? req.nextUrl.origin;
  return NextResponse.json({ data: { ...link, url: new URL(`/employee-onboarding/${link.token}`, base).toString() } });
});
