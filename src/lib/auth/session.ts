import "server-only";

import { createHash, randomBytes } from "crypto";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { prisma } from "@/lib/db";
import type { RoleKey } from "@/lib/constants";
import { type AuthUser } from "@/lib/auth/access";
import { getNumberSetting } from "@/lib/settings";
import { mergeColumnPermissions, sanitizeColumnPermissions } from "@/lib/table-columns";

interface PermissionOverrides {
  allow?: string[];
  deny?: string[];
}

function parsePermissionOverrides(raw: unknown): PermissionOverrides {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const allow = Array.isArray(obj.allow) ? obj.allow.filter((k): k is string => typeof k === "string") : undefined;
  const deny = Array.isArray(obj.deny) ? obj.deny.filter((k): k is string => typeof k === "string") : undefined;
  return { allow, deny };
}

const SESSION_COOKIE = "tsm_session";

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

export async function createSession(userId: string): Promise<string> {
  const token = generateToken();
  const hdrs = await headers();
  const sessionTtlHours = await getNumberSetting("security.sessionTtlHours");
  const expiresAt = new Date(Date.now() + sessionTtlHours * 60 * 60 * 1000);

  await prisma.session.create({
    data: {
      tokenHash: hashToken(token),
      userId,
      expiresAt,
      ip: hdrs.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
      userAgent: hdrs.get("user-agent")?.slice(0, 500) ?? null,
    },
  });

  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
  return token;
}

export async function destroySession(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) {
    await prisma.session
      .updateMany({ where: { tokenHash: hashToken(token) }, data: { revokedAt: new Date() } })
      .catch(() => undefined);
  }
  store.delete(SESSION_COOKIE);
}

export const getCurrentUser = cache(async (): Promise<AuthUser | null> => {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: {
      user: {
        include: {
          role: { include: { permissions: { include: { permission: true } } } },
          storeAssignments: true,
          employee: { select: { id: true } },
        },
      },
    },
  });

  if (!session) return null;
  if (session.revokedAt || session.expiresAt.getTime() < Date.now()) return null;
  if (!session.user.isActive) return null;

  return loadAuthUser(session.user.id);
});

/** Resolve current permissions for a session or an integration credential. */
export async function loadAuthUser(userId: string): Promise<AuthUser | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      role: { include: { permissions: { include: { permission: true } } } },
      storeAssignments: true,
      employee: { select: { id: true } },
    },
  });
  if (!user?.isActive) return null;

  const overrides = parsePermissionOverrides(user.permissionOverrides);
  const denied = new Set(overrides.deny ?? []);
  const permissionSet = new Set(user.role.permissions.map((rp) => rp.permission.key));
  for (const extra of overrides.allow ?? []) permissionSet.add(extra);
  for (const blocked of denied) permissionSet.delete(blocked);

  const allowedColumns = mergeColumnPermissions(
    sanitizeColumnPermissions(user.role.allowedColumns),
    sanitizeColumnPermissions(user.columnOverrides),
  );

  const storeIds = user.storeAssignments.map((s) => s.storeId);
  const companyIds = (
    await prisma.store.findMany({
      where: storeIds.length ? { id: { in: storeIds } } : undefined,
      select: { companyId: true },
      distinct: ["companyId"],
    })
  ).map((s) => s.companyId);

  if (companyIds.length === 0) {
    const defaultWorkspace = await prisma.company.findFirst({ select: { id: true } });
    if (defaultWorkspace) companyIds.push(defaultWorkspace.id);
  }

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    roleKey: user.role.key as RoleKey,
    roleName: user.role.name,
    permissions: [...permissionSet],
    allowedColumns,
    storeIds,
    companyIds,
    employeeId: user.employee?.id ?? null,
    mustChangePassword: user.mustChangePassword,
    twoFactorEnabled: user.twoFactorEnabled,
  };
}

export async function requireUser(): Promise<AuthUser> {
  const user = await getCurrentUser();
  if (!user) {
    const { redirect } = await import("next/navigation");
    redirect("/login");
    throw new Error("Redirecting to login");
  }
  return user;
}
