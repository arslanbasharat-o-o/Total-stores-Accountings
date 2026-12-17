import { Prisma } from "@prisma/client";
import { hasPermission, requiresStoreAssignment, type AuthUser } from "@/lib/auth/access";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import {
  ALL_PERMISSIONS,
  PERMISSION_GROUPS,
  PERMISSIONS,
  ROLE_DEFINITIONS,
  ROLE_KEYS,
  type RoleKey,
} from "@/lib/constants";
import { hashPassword, validatePasswordPolicy } from "@/lib/auth/password";
import { assertCompanyAccess } from "@/server/access";
import { sanitizeColumnPermissions, TABLE_COLUMN_CATALOG } from "@/lib/table-columns";

interface UserRecord {
  id: string;
  name: string;
  email: string;
  username: string | null;
  isActive: boolean;
  mustChangePassword: boolean;
  twoFactorEnabled: boolean;
  permissionOverrides: unknown;
  columnOverrides: unknown;
  lastLoginAt: Date | null;
  createdAt: Date;
  role: { id: string; key: string; name: string; description: string | null; isSystem: boolean };
  storeAssignments: { store: { id: string; name: string } }[];
  employee: { id: string; name: string; employeeNumber: string } | null;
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

function validatePassword(value: unknown): string {
  if (typeof value !== "string" || value.length < 12 || value.length > 256) {
    throw new ApiError(400, "Temporary password must be between 12 and 256 characters", "weak_password");
  }
  const policy = validatePasswordPolicy(value);
  if (!policy.valid) throw new ApiError(400, policy.errors.join(" "), "weak_password");
  return value;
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

const VALID_PERMISSION_SET = new Set<string>(ALL_PERMISSIONS);

function sanitizePermissionsList(input: unknown, auth: AuthUser): string[] {
  if (!Array.isArray(input)) throw new ApiError(400, "Permissions list is invalid", "invalid_permissions");
  const unique = [...new Set(input.filter((p): p is string => typeof p === "string" && VALID_PERMISSION_SET.has(p)))];
  if (auth.roleKey !== ROLE_KEYS.SUPER_ADMIN) {
    for (const p of unique) {
      if (!auth.permissions.includes(p)) {
        throw new ApiError(403, `You cannot grant permission "${p}" without holding it yourself`, "role_escalation");
      }
    }
  }
  return unique;
}

function parseOverrides(input: unknown, auth: AuthUser): { allow?: string[]; deny?: string[] } | null {
  if (input === null || input === undefined) return null;
  if (typeof input !== "object" || Array.isArray(input)) throw new ApiError(400, "Permission overrides are invalid", "invalid");
  const obj = input as Record<string, unknown>;
  const allow = obj.allow ? sanitizePermissionsList(obj.allow, auth) : [];
  const deny = Array.isArray(obj.deny)
    ? [...new Set(obj.deny.filter((p): p is string => typeof p === "string" && VALID_PERMISSION_SET.has(p)))]
    : [];
  if (!allow.length && !deny.length) return null;
  return { ...(allow.length ? { allow } : {}), ...(deny.length ? { deny } : {}) };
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
    permissionOverrides: user.permissionOverrides ?? null,
    columnOverrides: sanitizeColumnPermissions(user.columnOverrides),
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
    role: user.role,
    stores: user.storeAssignments.map(({ store }) => store),
    employee: user.employee,
  };
}

const userInclude = (companyId: string) => ({
  role: { select: { id: true, key: true, name: true, description: true, isSystem: true } },
  storeAssignments: {
    where: { store: { companyId } },
    include: { store: { select: { id: true, name: true } } },
  },
  employee: { select: { id: true, name: true, employeeNumber: true } },
});

async function ensureRoleDefinitions() {
  for (const definition of ROLE_DEFINITIONS) {
    await prisma.role.upsert({
      where: { key: definition.key },
      create: {
        key: definition.key,
        name: definition.name,
        description: definition.description,
        isSystem: true,
      },
      update: { name: definition.name, description: definition.description },
    });
  }
}

export async function listManagedUsers(auth: AuthUser, companyId: string) {
  requireUserManagement(auth, PERMISSIONS.USER_VIEW);
  assertCompanyAccess(auth, companyId);
  await assertWorkspaceExists(prisma, companyId);
  await ensureRoleDefinitions();

  const storeIds = (await prisma.store.findMany({ where: { companyId }, select: { id: true } })).map(({ id }) => id);
  const [users, stores, rawRoles, employees] = await Promise.all([
    prisma.user.findMany({
      where: {
        OR: [
          { storeAssignments: { some: { storeId: { in: storeIds } } } },
          { storeAssignments: { none: {} } },
        ],
      },
      include: userInclude(companyId),
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
    }),
    prisma.store.findMany({
      where: { companyId, status: "ACTIVE" },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.role.findMany({
      include: {
        permissions: { include: { permission: { select: { key: true } } } },
        _count: { select: { users: true } },
      },
      orderBy: [{ isSystem: "desc" }, { name: "asc" }],
    }),
    prisma.employee.findMany({
      where: {
        companyId,
        status: "ACTIVE",
      },
      select: {
        id: true,
        name: true,
        employeeNumber: true,
        email: true,
        storeId: true,
        userId: true,
        storeAssignments: { where: { effectiveTo: null }, select: { storeId: true } },
      },
      orderBy: { name: "asc" },
    }),
  ]);

  const roles = rawRoles
    .filter((role) => auth.roleKey === ROLE_KEYS.SUPER_ADMIN || role.key !== ROLE_KEYS.SUPER_ADMIN)
    .map((role) => ({
      id: role.id,
      key: role.key,
      name: role.name,
      description: role.description,
      isSystem: role.isSystem,
      permissions: role.permissions.map((rp) => rp.permission.key),
      allowedColumns: sanitizeColumnPermissions(role.allowedColumns),
      userCount: role._count.users,
    }));

  return {
    users: users.map(shapeUser),
    stores,
    roles,
    employees: employees.map((e) => ({
      id: e.id,
      name: e.name,
      employeeNumber: e.employeeNumber,
      email: e.email,
      userId: e.userId,
      storeIds: [...new Set([e.storeId, ...e.storeAssignments.map((a) => a.storeId)].filter((id): id is string => Boolean(id)))],
    })),
    permissionGroups: Object.entries(PERMISSION_GROUPS).map(([key, group]) => ({
      key,
      label: group.label,
      permissions: group.permissions,
    })),
    columnCatalog: TABLE_COLUMN_CATALOG,
  };
}

async function resolveAssignableRole(roleKeyInput: unknown, auth: AuthUser) {
  if (typeof roleKeyInput !== "string" || !roleKeyInput.trim()) {
    throw new ApiError(400, "Choose a valid role", "invalid_role");
  }
  const key = roleKeyInput.trim();
  if (key === ROLE_KEYS.SUPER_ADMIN && auth.roleKey !== ROLE_KEYS.SUPER_ADMIN) {
    throw new ApiError(403, "Only a developer administrator can grant Developer access", "role_escalation");
  }
  const role = await prisma.role.findUnique({ where: { key }, select: { id: true, key: true } });
  if (!role) throw new ApiError(400, "Choose a valid role", "invalid_role");
  return role;
}

export async function createManagedUser(auth: AuthUser, companyId: string, input: Record<string, unknown>) {
  requireUserManagement(auth, PERMISSIONS.USER_MANAGE);
  assertCompanyAccess(auth, companyId);
  await assertWorkspaceExists(prisma, companyId);
  const name = cleanText(input.name, "Name", 120);
  const email = cleanText(input.email, "Email", 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(400, "Enter a valid email address", "invalid_email");
  const usernameInput =
    input.username === undefined || input.username === null || input.username === ""
      ? null
      : cleanText(input.username, "Username", 32).toLowerCase();
  if (usernameInput && !/^[a-z0-9._-]{3,32}$/.test(usernameInput)) {
    throw new ApiError(400, "Username must be 3 to 32 characters and use letters, numbers, dots, underscores or hyphens", "invalid_username");
  }
  const role = await resolveAssignableRole(input.roleKey, auth);
  const storeIds = parseStoreIds(input.storeIds ?? []);
  const temporaryPassword = validatePassword(input.temporaryPassword);
  const employeeId = typeof input.employeeId === "string" && input.employeeId.trim() ? input.employeeId.trim() : null;
  const permissionOverrides = parseOverrides(input.permissionOverrides, auth);
  const columnOverrides = sanitizeColumnPermissions(input.columnOverrides);

  await validateStores(prisma, companyId, storeIds, role.key);

  const passwordHash = await hashPassword(temporaryPassword);
  const created = await prisma.$transaction(async (tx) => {
    if (employeeId) {
      const emp = await tx.employee.findFirst({ where: { id: employeeId, companyId }, select: { id: true, userId: true } });
      if (!emp) throw new ApiError(404, "Selected employee was not found in this workspace", "invalid_employee");
      if (emp.userId) throw new ApiError(409, "That employee is already linked to another login", "employee_linked");
    }
    const user = await tx.user.create({
      data: {
        name,
        email,
        username: usernameInput,
        passwordHash,
        roleId: role.id,
        mustChangePassword: true,
        permissionOverrides: permissionOverrides ?? undefined,
        columnOverrides: columnOverrides ?? undefined,
        storeAssignments: { create: storeIds.map((storeId) => ({ storeId })) },
      },
      include: userInclude(companyId),
    });
    if (employeeId) {
      await tx.employee.update({ where: { id: employeeId }, data: { userId: user.id } });
    }
    await writeAudit({
      userId: auth.id,
      userEmail: auth.email,
      action: "USER_CREATED",
      entityType: "User",
      entityId: user.id,
      after: { id: user.id, name, email, username: usernameInput, roleKey: role.key, storeIds, employeeId },
    }, tx);
    return (await tx.user.findUnique({ where: { id: user.id }, include: userInclude(companyId) }))!;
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
  const hasOverrides = Object.hasOwn(input, "permissionOverrides");
  const hasColumnOverrides = Object.hasOwn(input, "columnOverrides");
  const hasEmployee = Object.hasOwn(input, "employeeId");

  if (!hasRole && !hasActive && !hasStores && !hasPassword && !hasOverrides && !hasColumnOverrides && !hasEmployee) {
    throw new ApiError(400, "Choose a user change to save", "invalid");
  }
  if (hasActive && typeof input.isActive !== "boolean") throw new ApiError(400, "Account status is invalid", "invalid");

  const requestedRole = hasRole ? await resolveAssignableRole(input.roleKey, auth) : undefined;
  const requestedStores = hasStores ? parseStoreIds(input.storeIds) : undefined;
  const temporaryPassword = hasPassword ? validatePassword(input.temporaryPassword) : undefined;
  const passwordHash = temporaryPassword ? await hashPassword(temporaryPassword) : undefined;
  const permissionOverrides = hasOverrides ? parseOverrides(input.permissionOverrides, auth) : undefined;
  const columnOverrides = hasColumnOverrides ? sanitizeColumnPermissions(input.columnOverrides) : undefined;
  const requestedEmployeeId = hasEmployee
    ? (typeof input.employeeId === "string" && input.employeeId.trim() ? input.employeeId.trim() : null)
    : undefined;

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('last-active-super-admin'))::text AS lock_acquired`;
    await assertWorkspaceExists(tx, companyId);
    const before = await tx.user.findUnique({
      where: { id: userId },
      include: {
        role: { select: { id: true, key: true, name: true } },
        storeAssignments: { include: { store: { select: { companyId: true } } } },
        employee: { select: { id: true } },
      },
    });
    if (!before || (before.storeAssignments.length > 0 && !before.storeAssignments.some(({ store }) => store.companyId === companyId))) {
      throw new ApiError(404, "User not found", "not_found");
    }
    if (userId === auth.id && (hasRole || hasActive || hasOverrides || hasColumnOverrides)) {
      throw new ApiError(400, "Manage your own account from Profile", "self_account_change");
    }
    const nextRoleKey = requestedRole?.key ?? before.role.key;
    const nextActive = hasActive ? (input.isActive as boolean) : before.isActive;
    const currentWorkspaceStoreIds = before.storeAssignments
      .filter(({ store }) => store.companyId === companyId)
      .map(({ storeId }) => storeId);
    const nextStoreIds = requestedStores ?? currentWorkspaceStoreIds;
    await validateStores(tx, companyId, nextStoreIds, nextRoleKey);

    if (
      before.role.key === ROLE_KEYS.SUPER_ADMIN &&
      before.isActive &&
      (nextRoleKey !== ROLE_KEYS.SUPER_ADMIN || !nextActive)
    ) {
      const activeAdmins = await tx.user.count({ where: { isActive: true, role: { key: ROLE_KEYS.SUPER_ADMIN } } });
      if (activeAdmins <= 1) throw new ApiError(409, "Keep at least one active developer administrator", "last_super_admin");
    }

    if (requestedEmployeeId !== undefined) {
      if (before.employee && before.employee.id !== requestedEmployeeId) {
        await tx.employee.update({ where: { id: before.employee.id }, data: { userId: null } });
      }
      if (requestedEmployeeId) {
        const targetEmp = await tx.employee.findFirst({ where: { id: requestedEmployeeId, companyId }, select: { id: true, userId: true } });
        if (!targetEmp) throw new ApiError(404, "Selected employee was not found in this workspace", "invalid_employee");
        if (targetEmp.userId && targetEmp.userId !== userId) {
          throw new ApiError(409, "That employee is already linked to another login", "employee_linked");
        }
        await tx.employee.update({ where: { id: requestedEmployeeId }, data: { userId } });
      }
    }

    const accessChanged = hasRole || hasStores || (hasActive && !nextActive) || hasOverrides || hasColumnOverrides;
    await tx.user.update({
      where: { id: userId },
      data: {
        ...(requestedRole ? { role: { connect: { id: requestedRole.id } } } : {}),
        ...(hasActive ? { isActive: nextActive } : {}),
        ...(passwordHash ? { passwordHash, mustChangePassword: true, failedAttempts: 0, lockedUntil: null } : {}),
        ...(hasOverrides ? { permissionOverrides: permissionOverrides ?? Prisma.DbNull } : {}),
        ...(hasColumnOverrides ? { columnOverrides: columnOverrides ?? Prisma.DbNull } : {}),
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
        roleKey: before.role.key,
        isActive: before.isActive,
        storeIds: currentWorkspaceStoreIds,
      },
      after: {
        roleKey: updated.role.key,
        isActive: updated.isActive,
        storeIds: updated.storeAssignments.map(({ storeId }) => storeId),
      },
    }, tx);
    return shapeUser(updated);
  });
}

async function syncRolePermissions(
  tx: Prisma.TransactionClient,
  roleId: string,
  permissionKeys: string[],
) {
  await tx.rolePermission.deleteMany({ where: { roleId } });
  if (!permissionKeys.length) return;
  const perms = await tx.permission.findMany({ where: { key: { in: permissionKeys } }, select: { id: true, key: true } });
  const existingKeys = new Set(perms.map((p) => p.key));
  for (const missingKey of permissionKeys.filter((k) => !existingKeys.has(k))) {
    const created = await tx.permission.create({
      data: { key: missingKey, group: "Custom", description: missingKey },
      select: { id: true },
    });
    perms.push({ id: created.id, key: missingKey });
  }
  await tx.rolePermission.createMany({
    data: perms.map((p) => ({ roleId, permissionId: p.id })),
    skipDuplicates: true,
  });
}

export async function createCustomRole(auth: AuthUser, input: Record<string, unknown>) {
  requireUserManagement(auth, PERMISSIONS.USER_MANAGE);
  const name = cleanText(input.name, "Role name", 80);
  const description = typeof input.description === "string" ? input.description.trim().slice(0, 300) || null : null;
  const permissions = sanitizePermissionsList(input.permissions ?? [], auth);
  const allowedColumns = sanitizeColumnPermissions(input.allowedColumns);

  const slug = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24) || "ROLE";
  const key = `CUSTOM_${slug}_${Date.now().toString(36).slice(-4).toUpperCase()}`;

  return prisma.$transaction(async (tx) => {
    const role = await tx.role.create({
      data: {
        key,
        name,
        description,
        isSystem: false,
        allowedColumns: allowedColumns ?? undefined,
      },
    });
    await syncRolePermissions(tx, role.id, permissions);
    await writeAudit({
      userId: auth.id,
      userEmail: auth.email,
      action: "ROLE_CREATED",
      entityType: "Role",
      entityId: role.id,
      after: { id: role.id, key, name, permissions, allowedColumns },
    }, tx);
    return { ...role, permissions, allowedColumns, userCount: 0 };
  });
}

export async function updateRole(auth: AuthUser, roleId: string, input: Record<string, unknown>) {
  requireUserManagement(auth, PERMISSIONS.USER_MANAGE);
  const existing = await prisma.role.findUnique({
    where: { id: roleId },
    include: { permissions: { include: { permission: { select: { key: true } } } }, _count: { select: { users: true } } },
  });
  if (!existing) throw new ApiError(404, "Role not found", "not_found");
  if (existing.key === ROLE_KEYS.SUPER_ADMIN) {
    throw new ApiError(403, "Developer role permissions cannot be restricted", "forbidden");
  }

  const name = !existing.isSystem && Object.hasOwn(input, "name") ? cleanText(input.name, "Role name", 80) : existing.name;
  const description = Object.hasOwn(input, "description")
    ? (typeof input.description === "string" ? input.description.trim().slice(0, 300) || null : null)
    : existing.description;
  const permissions = Object.hasOwn(input, "permissions")
    ? sanitizePermissionsList(input.permissions, auth)
    : existing.permissions.map((rp) => rp.permission.key);
  const allowedColumns = Object.hasOwn(input, "allowedColumns")
    ? sanitizeColumnPermissions(input.allowedColumns)
    : sanitizeColumnPermissions(existing.allowedColumns);

  return prisma.$transaction(async (tx) => {
    const updated = await tx.role.update({
      where: { id: roleId },
      data: {
        name,
        description,
        allowedColumns: allowedColumns ?? undefined,
        ...(Object.hasOwn(input, "allowedColumns") && allowedColumns === null ? { allowedColumns: Prisma.DbNull } : {}),
      },
    });
    if (Object.hasOwn(input, "permissions")) {
      await syncRolePermissions(tx, roleId, permissions);
    }
    await writeAudit({
      userId: auth.id,
      userEmail: auth.email,
      action: "ROLE_UPDATED",
      entityType: "Role",
      entityId: roleId,
      before: { name: existing.name, permissions: existing.permissions.map((rp) => rp.permission.key), allowedColumns: existing.allowedColumns },
      after: { name, permissions, allowedColumns },
    }, tx);
    return { ...updated, permissions, allowedColumns, userCount: existing._count.users };
  });
}

export async function deleteCustomRole(auth: AuthUser, roleId: string) {
  requireUserManagement(auth, PERMISSIONS.USER_MANAGE);
  const existing = await prisma.role.findUnique({
    where: { id: roleId },
    include: { _count: { select: { users: true } } },
  });
  if (!existing) throw new ApiError(404, "Role not found", "not_found");
  if (existing.isSystem) throw new ApiError(400, "Built-in system roles cannot be deleted", "system_role");
  if (existing._count.users > 0) {
    throw new ApiError(409, "Reassign users off this role before deleting it", "role_in_use");
  }
  await prisma.role.delete({ where: { id: roleId } });
  await writeAudit({
    userId: auth.id,
    userEmail: auth.email,
    action: "ROLE_DELETED",
    entityType: "Role",
    entityId: roleId,
    before: { key: existing.key, name: existing.name },
  });
  return { deleted: true };
}
