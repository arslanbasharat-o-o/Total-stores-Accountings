import type { Prisma } from "@prisma/client";
import { requiresStoreAssignment } from "@/lib/auth/access";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import { hasPermission, type AuthUser } from "@/lib/auth/access";
import { ACTIVE_ROLE_KEYS, PERMISSIONS, ROLE_DEFINITIONS, ROLE_KEYS, type RoleKey } from "@/lib/constants";
import { hashPassword, validatePasswordPolicy } from "@/lib/auth/password";
import { assertCompanyAccess } from "@/server/access";

interface UserRecord {
  id: string;
  name: string;
  email: string;
  username: string | null;
  isActive: boolean;
  mustChangePassword: boolean;
  twoFactorEnabled: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  role: { key: string; name: string; description: string | null };
  storeAssignments: { store: { id: string; name: string } }[];
}

function requireUserManagement(auth: AuthUser, permission: string) {
  if (!hasPermission(auth, permission)) {
    throw new ApiError(403, "You do not have permission to manage users", "forbidden");
  }
}

function cleanText(value: unknown, label: string, max: number): string {
  if (typeof value !== "string") throw new ApiError(400, `${label} is required`, "invalid");
  const result = value.trim();
  if (!result || result.length > max) throw new ApiError(400, `${label} must be between 1 and ${max} characters`, "invalid");
  return result;
}

function parseStoreIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((id) => typeof id !== "string" || !id.trim())) {
    throw new ApiError(400, "Store access is invalid", "invalid_store_scope");
  }
  const storeIds = value.map((id) => (id as string).trim());
  if (new Set(storeIds).size !== storeIds.length) throw new ApiError(400, "A store can only be selected once", "invalid_store_scope");
  return storeIds;
}

function parseRoleKey(value: unknown, auth: AuthUser): RoleKey {
  if (typeof value !== "string" || !ROLE_DEFINITIONS.some((role) => role.key === value)) {
    throw new ApiError(400, "Choose a valid role", "invalid_role");
  }
  if (value === ROLE_KEYS.SUPER_ADMIN && auth.roleKey !== ROLE_KEYS.SUPER_ADMIN) {
    throw new ApiError(403, "Only a super administrator can grant administrator access", "role_escalation");
  }
  return value as RoleKey;
}

function validateTemporaryPassword(value: unknown): string {
  if (typeof value !== "string" || value.length < 12 || value.length > 256) {
    throw new ApiError(400, "Temporary password must be between 12 and 256 characters", "weak_password");
  }
  const password = value;
  const policy = validatePasswordPolicy(password);
  if (!policy.valid) throw new ApiError(400, policy.errors.join(" "), "weak_password");
  return password;
}

async function assertWorkspaceExists(client: Pick<typeof prisma, "company"> | Prisma.TransactionClient, companyId: string) {
  const workspace = await client.company.findUnique({ where: { id: companyId }, select: { id: true } });
  if (!workspace) throw new ApiError(404, "Workspace not found", "not_found");
}

async function validateStores(
  client: Pick<typeof prisma, "store"> | Prisma.TransactionClient,
  companyId: string,
  storeIds: string[],
  roleKey: RoleKey,
) {
  if (requiresStoreAssignment(roleKey) && storeIds.length === 0) {
    throw new ApiError(400, "Choose at least one store for this role", "store_scope_required");
  }
  if (!storeIds.length) return;
  const stores = await client.store.findMany({ where: { id: { in: storeIds }, companyId }, select: { id: true } });
  if (stores.length !== storeIds.length) throw new ApiError(400, "One or more selected stores do not belong to this workspace", "invalid_store_scope");
}

function shapeUser(user: UserRecord) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    username: user.username,
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
    twoFactorEnabled: user.twoFactorEnabled,
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
    role: user.role,
    stores: user.storeAssignments.map(({ store }) => store),
  };
}

const userInclude = (companyId: string) => ({
  role: { select: { key: true, name: true, description: true } },
  storeAssignments: {
    where: { store: { companyId } },
    include: { store: { select: { id: true, name: true } } },
  },
});

export async function listManagedUsers(auth: AuthUser, companyId: string) {
  requireUserManagement(auth, PERMISSIONS.USER_VIEW);
  assertCompanyAccess(auth, companyId);
  await assertWorkspaceExists(prisma, companyId);
  const storeIds = (await prisma.store.findMany({ where: { companyId }, select: { id: true } })).map(({ id }) => id);
  const users = await prisma.user.findMany({
    where: {
      OR: [
        { storeAssignments: { some: { storeId: { in: storeIds } } } },
        { storeAssignments: { none: {} } },
      ],
    },
    include: userInclude(companyId),
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
  });
  const stores = await prisma.store.findMany({
    where: { companyId, status: "ACTIVE" },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  for (const definition of ROLE_DEFINITIONS) {
    if (!ACTIVE_ROLE_KEYS.includes(definition.key)) continue;
    await prisma.role.updateMany({
      where: {
        key: definition.key,
        OR: [{ name: { not: definition.name } }, { description: { not: definition.description } }],
      },
      data: { name: definition.name, description: definition.description },
    });
  }
  const availableRoles = await prisma.role.findMany({
    where: { key: { in: [...ACTIVE_ROLE_KEYS] } },
    select: { key: true, name: true, description: true },
    orderBy: { name: "asc" },
  });
  const roles = availableRoles.filter((role) => auth.roleKey === ROLE_KEYS.SUPER_ADMIN || role.key !== ROLE_KEYS.SUPER_ADMIN);
  return { users: users.map(shapeUser), stores, roles };
}

export async function createManagedUser(auth: AuthUser, companyId: string, input: Record<string, unknown>) {
  requireUserManagement(auth, PERMISSIONS.USER_MANAGE);
  assertCompanyAccess(auth, companyId);
  await assertWorkspaceExists(prisma, companyId);
  const name = cleanText(input.name, "Name", 120);
  const email = cleanText(input.email, "Email", 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(400, "Enter a valid email address", "invalid_email");
  const usernameInput = input.username === undefined || input.username === null || input.username === "" ? null : cleanText(input.username, "Username", 32).toLowerCase();
  if (usernameInput && !/^[a-z0-9._-]{3,32}$/.test(usernameInput)) {
    throw new ApiError(400, "Username must be 3 to 32 characters and use letters, numbers, dots, underscores or hyphens", "invalid_username");
  }
  const roleKey = parseRoleKey(input.roleKey, auth);
  const storeIds = parseStoreIds(input.storeIds ?? []);
  const temporaryPassword = validateTemporaryPassword(input.temporaryPassword);
  const role = await prisma.role.findUnique({ where: { key: roleKey }, select: { id: true } });
  if (!role) throw new ApiError(409, "Roles are not initialized. Run the application setup first.", "roles_unavailable");
  await validateStores(prisma, companyId, storeIds, roleKey);

  const passwordHash = await hashPassword(temporaryPassword);
  const created = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        name,
        email,
        username: usernameInput,
        passwordHash,
        roleId: role.id,
        mustChangePassword: true,
        storeAssignments: { create: storeIds.map((storeId) => ({ storeId })) },
      },
      include: userInclude(companyId),
    });
    await writeAudit({
      userId: auth.id,
      userEmail: auth.email,
      action: "USER_CREATED",
      entityType: "User",
      entityId: user.id,
      after: { id: user.id, name, email, username: usernameInput, roleKey, storeIds, mustChangePassword: true },
    }, tx);
    return user;
  });
  return shapeUser(created);
}

export async function updateManagedUser(
  auth: AuthUser,
  companyId: string,
  userId: string,
  input: Record<string, unknown>,
) {
  requireUserManagement(auth, PERMISSIONS.USER_MANAGE);
  assertCompanyAccess(auth, companyId);
  const hasRole = Object.hasOwn(input, "roleKey");
  const hasActive = Object.hasOwn(input, "isActive");
  const hasStores = Object.hasOwn(input, "storeIds");
  const hasPassword = Object.hasOwn(input, "temporaryPassword") && input.temporaryPassword !== "";
  if (!hasRole && !hasActive && !hasStores && !hasPassword) {
    throw new ApiError(400, "Choose a user change to save", "invalid");
  }
  if (hasActive && typeof input.isActive !== "boolean") throw new ApiError(400, "Account status is invalid", "invalid");
  const requestedRole = hasRole ? parseRoleKey(input.roleKey, auth) : undefined;
  const requestedStores = hasStores ? parseStoreIds(input.storeIds) : undefined;
  const temporaryPassword = hasPassword ? validateTemporaryPassword(input.temporaryPassword) : undefined;
  const passwordHash = temporaryPassword ? await hashPassword(temporaryPassword) : undefined;

  return prisma.$transaction(async (tx) => {
    // Serialize administrator changes so concurrent requests cannot remove the last active administrator.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('last-active-super-admin'))::text AS lock_acquired`;
    await assertWorkspaceExists(tx, companyId);
    const before = await tx.user.findUnique({
      where: { id: userId },
      include: { role: { select: { id: true, key: true, name: true } }, storeAssignments: { include: { store: { select: { companyId: true } } } } },
    });
    if (!before || (before.storeAssignments.length > 0 && !before.storeAssignments.some(({ store }) => store.companyId === companyId))) {
      throw new ApiError(404, "User not found", "not_found");
    }
    if (userId === auth.id) {
      throw new ApiError(400, "Manage your own account from Profile", "self_account_change");
    }
    const nextRoleKey = requestedRole ?? (before.role.key as RoleKey);
    const nextActive = hasActive ? input.isActive as boolean : before.isActive;
    const currentWorkspaceStoreIds = before.storeAssignments
      .filter(({ store }) => store.companyId === companyId)
      .map(({ storeId }) => storeId);
    const nextStoreIds = requestedStores ?? currentWorkspaceStoreIds;
    await validateStores(tx, companyId, nextStoreIds, nextRoleKey);

    if (before.role.key === ROLE_KEYS.SUPER_ADMIN && before.isActive &&
        (nextRoleKey !== ROLE_KEYS.SUPER_ADMIN || !nextActive)) {
      const activeAdmins = await tx.user.count({ where: { isActive: true, role: { key: ROLE_KEYS.SUPER_ADMIN } } });
      if (activeAdmins <= 1) throw new ApiError(409, "Keep at least one active super administrator", "last_super_admin");
    }

    const role = requestedRole
      ? await tx.role.findUnique({ where: { key: requestedRole }, select: { id: true } })
      : { id: before.role.id };
    if (!role) throw new ApiError(409, "Roles are not initialized. Run the application setup first.", "roles_unavailable");

    const accessChanged = hasRole || hasStores || (hasActive && !nextActive);
    await tx.user.update({
      where: { id: userId },
      data: {
        ...(requestedRole ? { role: { connect: { id: role.id } } } : {}),
        ...(hasActive ? { isActive: nextActive } : {}),
        ...(passwordHash ? { passwordHash, mustChangePassword: true, failedAttempts: 0, lockedUntil: null } : {}),
      },
    });
    if (hasStores) {
      if (currentWorkspaceStoreIds.length) {
        await tx.userStoreAssignment.deleteMany({ where: { userId, storeId: { in: currentWorkspaceStoreIds } } });
      }
      if (requestedStores!.length) {
        await tx.userStoreAssignment.createMany({ data: requestedStores!.map((storeId) => ({ userId, storeId })) });
      }
    }
    const updated = await tx.user.findUnique({ where: { id: userId }, include: userInclude(companyId) });
    if (!updated) throw new ApiError(404, "User not found", "not_found");
    if (accessChanged || passwordHash) {
      await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    await writeAudit({
      userId: auth.id,
      userEmail: auth.email,
      action: passwordHash ? "USER_ACCESS_AND_PASSWORD_UPDATED" : "USER_ACCESS_UPDATED",
      entityType: "User",
      entityId: updated.id,
      before: {
        name: before.name,
        email: before.email,
        roleKey: before.role.key,
        isActive: before.isActive,
        storeIds: currentWorkspaceStoreIds,
      },
      after: {
        name: updated.name,
        email: updated.email,
        roleKey: updated.role.key,
        isActive: updated.isActive,
        storeIds: updated.storeAssignments.map(({ storeId }) => storeId),
        mustChangePassword: updated.mustChangePassword,
      },
    }, tx);
    return shapeUser(updated);
  });
}
