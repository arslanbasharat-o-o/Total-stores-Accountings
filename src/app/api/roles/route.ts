import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { createCustomRole } from "@/server/services/users";
import { prisma } from "@/lib/db";
import { sanitizeColumnPermissions } from "@/lib/table-columns";

export const runtime = "nodejs";

export const GET = withApi(async () => {
  await requireApiUser(PERMISSIONS.USER_VIEW);
  const roles = await prisma.role.findMany({
    include: {
      permissions: { include: { permission: { select: { key: true } } } },
      _count: { select: { users: true } },
    },
    orderBy: [{ isSystem: "desc" }, { name: "asc" }],
  });
  return NextResponse.json({
    data: roles.map((role) => ({
      id: role.id,
      key: role.key,
      name: role.name,
      description: role.description,
      isSystem: role.isSystem,
      permissions: role.permissions.map((rp) => rp.permission.key),
      allowedColumns: sanitizeColumnPermissions(role.allowedColumns),
      userCount: role._count.users,
    })),
  });
});

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.USER_MANAGE);
  const body = await readJson<Record<string, unknown>>(req);
  if (!body || typeof body !== "object") throw new ApiError(400, "Invalid role payload", "invalid");
  return NextResponse.json({ data: await createCustomRole(user, body) }, { status: 201 });
});
