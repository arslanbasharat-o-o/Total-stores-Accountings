import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { PERMISSIONS, ROLE_DEFAULT_PERMISSIONS, ROLE_KEYS } from "@/lib/constants";
import { createManagedUser, listManagedUsers, updateManagedUser } from "@/server/services/users";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";

let fixture: BaseFixture;

beforeEach(async () => {
  await resetDb();
  fixture = await seedBase();
});

describe("workspace user access", () => {
  it("creates a scoped user with a one-time password change requirement", async () => {
    const created = await createManagedUser(fixture.users.admin.auth, fixture.companyId, {
      name: "Store Lead",
      email: "LEAD@example.com",
      username: "store.lead",
      roleKey: ROLE_KEYS.STORE_MANAGER,
      storeIds: [fixture.storeA.id],
      temporaryPassword: "TemporaryPassword123!",
    });

    expect(created.email).toBe("lead@example.com");
    expect(created.username).toBe("store.lead");
    expect(created.mustChangePassword).toBe(true);
    expect(created.stores).toEqual([{ id: fixture.storeA.id, name: fixture.storeA.name }]);
    expect("passwordHash" in created).toBe(false);

    const stored = await prisma.user.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.passwordHash).not.toBe("TemporaryPassword123!");
    expect(stored.mustChangePassword).toBe(true);

    const result = await listManagedUsers(fixture.users.admin.auth, fixture.companyId);
    expect(result.users.map(({ id }) => id)).toContain(created.id);
    expect(result.stores).toHaveLength(2);
    expect(result.roles.map((r) => r.key).sort()).toEqual([
      "ACCOUNTANT",
      "AUDITOR",
      "EMPLOYEE",
      "FINANCE_MANAGER",
      "STORE_MANAGER",
      "SUPER_ADMIN",
      "SUPPLY_REQUESTER",
    ]);
  });

  it("updates store scope and revokes existing sessions", async () => {
    const target = await createManagedUser(fixture.users.admin.auth, fixture.companyId, {
      name: "Accountant",
      email: "accountant.new@example.com",
      roleKey: ROLE_KEYS.ACCOUNTANT,
      storeIds: [fixture.storeA.id],
      temporaryPassword: "TemporaryPassword123!",
    });
    await prisma.session.create({
      data: {
        tokenHash: "user-access-session-hash",
        userId: target.id,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    const updated = await updateManagedUser(fixture.users.admin.auth, fixture.companyId, target.id, {
      roleKey: ROLE_KEYS.STORE_MANAGER,
      isActive: true,
      storeIds: [fixture.storeB.id],
    });

    expect(updated.role.key).toBe(ROLE_KEYS.STORE_MANAGER);
    expect(updated.stores).toEqual([{ id: fixture.storeB.id, name: fixture.storeB.name }]);
    expect(await prisma.session.findUniqueOrThrow({ where: { tokenHash: "user-access-session-hash" } })).toMatchObject({ revokedAt: expect.any(Date) });
  });

  it("prevents removing the last active super administrator and blocks self-edits", async () => {
    const managerWithUserManagement = {
      ...fixture.users.finance.auth,
      permissions: [...ROLE_DEFAULT_PERMISSIONS.FINANCE_MANAGER, PERMISSIONS.USER_MANAGE],
    };
    await expect(updateManagedUser(managerWithUserManagement, fixture.companyId, fixture.users.admin.id, {
      roleKey: ROLE_KEYS.FINANCE_MANAGER,
    })).rejects.toMatchObject({ code: "last_super_admin" });

    await expect(updateManagedUser(fixture.users.admin.auth, fixture.companyId, fixture.users.admin.id, {
      roleKey: ROLE_KEYS.FINANCE_MANAGER,
    })).rejects.toMatchObject({ code: "self_account_change" });

    await expect(updateManagedUser(fixture.users.admin.auth, fixture.companyId, fixture.users.admin.id, {
      isActive: false,
    })).rejects.toMatchObject({ code: "self_account_change" });
  });

  it("does not let a read-only user create accounts", async () => {
    await expect(createManagedUser(fixture.users.finance.auth, fixture.companyId, {
      name: "Not Allowed",
      email: "no@example.com",
      roleKey: ROLE_KEYS.ACCOUNTANT,
      storeIds: [],
      temporaryPassword: "TemporaryPassword123!",
    })).rejects.toMatchObject({ code: "forbidden" });
  });
});
