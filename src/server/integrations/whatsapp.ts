import "server-only";

import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { ApiError } from "@/lib/errors";
import { prisma } from "@/lib/db";
import { loadAuthUser } from "@/lib/auth/session";

const prefix = "integration.whatsapp.";
const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");

export async function rotateWhatsAppKey(userId: string) {
  const secret = randomBytes(32).toString("base64url");
  await prisma.systemSetting.upsert({
    where: { key: prefix + userId },
    create: { key: prefix + userId, value: hash(secret), updatedById: userId },
    update: { value: hash(secret), updatedById: userId },
  });
  return `${userId}.${secret}`;
}

export async function revokeWhatsAppKey(userId: string) {
  await prisma.systemSetting.deleteMany({ where: { key: prefix + userId } });
}

export async function hasWhatsAppKey(userId: string) {
  return Boolean(await prisma.systemSetting.findUnique({ where: { key: prefix + userId }, select: { id: true } }));
}

export async function requireWhatsAppUser(request: Request) {
  const match = /^Bearer (c[a-z0-9]{20,40})\.([A-Za-z0-9_-]{43})$/.exec(request.headers.get("authorization") ?? "");
  const unauthorized = () => new ApiError(401, "Invalid integration credential", "unauthorized");
  if (!match) throw unauthorized();
  const row = await prisma.systemSetting.findUnique({ where: { key: prefix + match[1] }, select: { value: true } });
  const expected = typeof row?.value === "string" ? row.value : "";
  const actual = hash(match[2]);
  if (!/^[a-f0-9]{64}$/.test(expected) || !timingSafeEqual(Buffer.from(expected), Buffer.from(actual))) throw unauthorized();
  const user = await loadAuthUser(match[1]);
  if (!user || user.mustChangePassword) throw unauthorized();
  return user;
}
