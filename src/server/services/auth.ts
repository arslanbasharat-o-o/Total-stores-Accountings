import { createHash, randomBytes } from "crypto";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { hashPassword, validatePasswordPolicy, verifyPassword } from "@/lib/auth/password";
import { writeAudit } from "@/lib/audit";
import { getNumberSetting } from "@/lib/settings";

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

interface LoginMeta {
  ip?: string | null;
  userAgent?: string | null;
}

export async function authenticateUser(identifier: string, password: string, meta: LoginMeta) {
  const normalized = identifier.trim().toLowerCase();
  const user = await prisma.user.findFirst({
    where: {
      OR: [{ email: normalized }, { username: identifier.trim() }],
    },
    include: { role: true },
  });

  const recordFailure = async (userId: string | null, reason: string) => {
    await prisma.loginActivity.create({
      data: {
        userId,
        email: identifier,
        success: false,
        ip: meta.ip ?? null,
        userAgent: meta.userAgent ?? null,
        reason,
      },
    });
  };

  if (!user) {
    await recordFailure(null, "Unknown account");
    throw new ApiError(401, "Invalid email or password", "invalid_credentials");
  }
  if (!user.isActive) {
    await recordFailure(user.id, "Account deactivated");
    throw new ApiError(403, "This account has been deactivated. Contact an administrator.", "inactive");
  }
  const now = new Date();
  if (user.lockedUntil && user.lockedUntil > now) {
    await recordFailure(user.id, "Account locked");
    throw new ApiError(423, "Too many failed attempts. The account is temporarily locked.", "locked");
  }

  const valid = await verifyPassword(password, user.passwordHash);
  if (!valid) {
    const [configuredMaxAttempts, configuredLockoutMinutes] = await Promise.all([
      getNumberSetting("security.maxLoginAttempts"),
      getNumberSetting("security.lockoutMinutes"),
    ]);
    const maxAttempts = Number.isFinite(configuredMaxAttempts) ? Math.max(1, Math.trunc(configuredMaxAttempts)) : 5;
    const lockoutMinutes = Number.isFinite(configuredLockoutMinutes) ? Math.max(1, Math.trunc(configuredLockoutMinutes)) : 15;
    const now = new Date();
    const lockedUntil = new Date(now.getTime() + lockoutMinutes * 60 * 1000);

    await prisma.$transaction(async (tx) => {
      // Atomic update: concurrent bad logins cannot overwrite one another's counter
      // or continue incrementing after another request has locked the account.
      const updatedUsers = await tx.$queryRaw<{ id: string }[]>`
        UPDATE "User"
        SET "failedAttempts" = "failedAttempts" + 1,
            "lockedUntil" = CASE
              WHEN "failedAttempts" + 1 >= ${maxAttempts} THEN ${lockedUntil}
              ELSE NULL
            END
        WHERE "id" = ${user.id}
          AND "isActive" = true
          AND ("lockedUntil" IS NULL OR "lockedUntil" <= ${now})
        RETURNING "id"
      `;
      await tx.loginActivity.create({
        data: {
          userId: updatedUsers.length ? user.id : null,
          email: identifier,
          success: false,
          ip: meta.ip ?? null,
          userAgent: meta.userAgent ?? null,
          reason: "Incorrect password",
        },
      });
    });
    throw new ApiError(401, "Invalid email or password", "invalid_credentials");
  }

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { failedAttempts: 0, lockedUntil: null, lastLoginAt: now },
    });
    await tx.loginActivity.create({
      data: {
        userId: user.id,
        email: user.email,
        success: true,
        ip: meta.ip ?? null,
        userAgent: meta.userAgent ?? null,
      },
    });
    await writeAudit({
      userId: user.id,
      userEmail: user.email,
      action: "LOGIN",
      entityType: "User",
      entityId: user.id,
      ip: meta.ip,
      userAgent: meta.userAgent,
    }, tx);
  });

  return user;
}

export async function requestPasswordReset(email: string, meta: LoginMeta) {
  const normalized = email.trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email: normalized } });
  const generic = {
    message:
      process.env.NODE_ENV === "production"
        ? "Password reset is unavailable right now. Contact your administrator."
        : "If an account exists, a reset link is ready to use.",
    emailSent: false as boolean,
    resetUrl: undefined as string | undefined,
  };
  if (!user || !user.isActive) return generic;

  await prisma.passwordResetToken.updateMany({
    where: { userId: user.id, usedAt: null },
    data: { usedAt: new Date() },
  });

  const token = randomBytes(32).toString("base64url");
  await prisma.passwordResetToken.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
  });

  await writeAudit({
    userId: user.id,
    userEmail: user.email,
    action: "PASSWORD_RESET_REQUESTED",
    entityType: "User",
    entityId: user.id,
    ip: meta.ip,
  });

  // No SMTP provider is connected by default. Never claim an email was sent.
  const devUrl = `${process.env.APP_URL ?? "http://localhost:3000"}/reset-password?token=${token}`;
  return {
    ...generic,
    resetUrl: process.env.NODE_ENV === "production" ? undefined : devUrl,
  };
}

export async function resetPassword(token: string, newPassword: string, meta: LoginMeta) {
  const policy = validatePasswordPolicy(newPassword);
  if (!policy.valid) throw new ApiError(400, policy.errors.join(" "), "weak_password");

  const record = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true },
  });
  if (!record || record.usedAt || record.expiresAt < new Date()) {
    throw new ApiError(400, "This password reset link is invalid or has expired", "invalid_token");
  }

  const passwordHash = await hashPassword(newPassword);
  const consumedAt = new Date();
  await prisma.$transaction(async (tx) => {
    const consumed = await tx.passwordResetToken.updateMany({
      where: { id: record.id, usedAt: null, expiresAt: { gt: consumedAt } },
      data: { usedAt: consumedAt },
    });
    if (consumed.count !== 1) {
      throw new ApiError(400, "This password reset link is invalid or has expired", "invalid_token");
    }

    await tx.user.update({
      where: { id: record.userId },
      data: { passwordHash, failedAttempts: 0, lockedUntil: null, mustChangePassword: false },
    });
    await tx.session.updateMany({ where: { userId: record.userId }, data: { revokedAt: consumedAt } });
    await writeAudit({
      userId: record.userId,
      userEmail: record.user.email,
      action: "PASSWORD_RESET_COMPLETED",
      entityType: "User",
      entityId: record.userId,
      ip: meta.ip,
    }, tx);
  });
  return { ok: true };
}

export async function changePassword(userId: string, currentPassword: string, newPassword: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new ApiError(404, "User not found", "not_found");
  if (!(await verifyPassword(currentPassword, user.passwordHash))) {
    throw new ApiError(400, "Current password is incorrect", "invalid_password");
  }
  const policy = validatePasswordPolicy(newPassword);
  if (!policy.valid) throw new ApiError(400, policy.errors.join(" "), "weak_password");
  if (currentPassword === newPassword) throw new ApiError(400, "Choose a different password", "invalid_password");

  const passwordHash = await hashPassword(newPassword);
  const changedAt = new Date();
  await prisma.$transaction(async (tx) => {
    const updated = await tx.user.updateMany({
      where: { id: userId, passwordHash: user.passwordHash },
      data: { passwordHash, mustChangePassword: false },
    });
    if (updated.count !== 1) {
      throw new ApiError(409, "The password changed during this request. Sign in again and retry.", "password_changed");
    }
    await tx.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: changedAt },
    });
    await writeAudit({
      userId,
      userEmail: user.email,
      action: "PASSWORD_CHANGED",
      entityType: "User",
      entityId: userId,
    }, tx);
  });
  return { ok: true };
}
