import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { authenticateUser, requestPasswordReset, resetPassword } from "@/server/services/auth";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";

let fixture: BaseFixture;

beforeEach(async () => {
  await resetDb();
  fixture = await seedBase();
});

describe("authentication concurrency", () => {
  it("counts concurrent failed logins atomically and locks at the configured threshold", async () => {
    const passwordHash = await hashPassword("Valid!Password2026");
    await prisma.user.update({ where: { id: fixture.users.admin.id }, data: { passwordHash } });

    await Promise.allSettled(
      Array.from({ length: 10 }, () => authenticateUser("admin@test.local", "Wrong!Password2026", {})),
    );

    const user = await prisma.user.findUniqueOrThrow({ where: { id: fixture.users.admin.id } });
    expect(user.failedAttempts).toBe(5);
    expect(user.lockedUntil).not.toBeNull();
    expect(user.lockedUntil!.getTime()).toBeGreaterThan(Date.now());
  });

  it("allows a password reset token to be consumed only once under concurrent requests", async () => {
    const reset = await requestPasswordReset("admin@test.local", {});
    expect(reset.resetUrl).toBeDefined();
    const token = new URL(reset.resetUrl!).searchParams.get("token");
    expect(token).toBeTruthy();

    const results = await Promise.allSettled([
      resetPassword(token!, "First!Password2026", {}),
      resetPassword(token!, "Second!Password2026", {}),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);

    const user = await prisma.user.findUniqueOrThrow({ where: { id: fixture.users.admin.id } });
    expect(
      await verifyPassword("First!Password2026", user.passwordHash) ||
      await verifyPassword("Second!Password2026", user.passwordHash),
    ).toBe(true);
  });
});
