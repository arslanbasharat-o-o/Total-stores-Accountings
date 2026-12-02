import "server-only";

import { createHash, randomBytes } from "crypto";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { prisma } from "@/lib/db";
import type { RoleKey } from "@/lib/constants";
import { type AuthUser } from "@/lib/auth/access";
import { getNumberSetting } from "@/lib/settings";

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
        },
      },
    },
  });

  if (!session) return null;
  if (session.revokedAt || session.expiresAt.getTime() < Date.now()) return null;
  if (!session.user.isActive) return null;

  const user = session.user;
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
    permissions: user.role.permissions.map((rp) => rp.permission.key),
    storeIds,
    companyIds,
    mustChangePassword: user.mustChangePassword,
    twoFactorEnabled: user.twoFactorEnabled,
  };
});

export async function requireUser(): Promise<AuthUser> {
  const user = await getCurrentUser();
  if (!user) {
    const { redirect } = await import("next/navigation");
    redirect("/login");
    throw new Error("Redirecting to login");
  }
  return user;
}
