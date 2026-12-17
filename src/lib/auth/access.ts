// Pure authorisation helpers and shared types.
// This module must remain free of `server-only`, `next/headers` and database
// imports so it can be used by setup scripts and client components that need
// to render permission-aware UI without pulling in request-bound modules.

import { PERMISSIONS, ROLE_KEYS, type RoleKey } from "@/lib/constants";
import type { ColumnPermissionsMap } from "@/lib/table-columns";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  roleKey: RoleKey;
  roleName: string;
  permissions: string[];
  allowedColumns?: ColumnPermissionsMap | null;
  storeIds: string[];
  companyIds: string[];
  employeeId?: string | null;
  mustChangePassword: boolean;
  twoFactorEnabled: boolean;
}

export function hasPermission(user: AuthUser | null, permission: string): boolean {
  if (!user) return false;
  if (user.roleKey === ROLE_KEYS.SUPER_ADMIN) return true;
  return user.permissions.includes(permission);
}

export function hasAnyPermission(user: AuthUser | null, permissions: readonly string[]): boolean {
  if (!user) return false;
  if (user.roleKey === ROLE_KEYS.SUPER_ADMIN) return true;
  return permissions.some((permission) => user.permissions.includes(permission));
}

export function categoryPermissionKey(
  categoryCode: string | null | undefined,
  action: "view" | "create" | "edit",
): string {
  const code = categoryCode?.toUpperCase();
  const scope =
    code === "RENT"
      ? "rent"
      : code === "ELECTRICITY"
        ? "electricity"
        : code === "INTERNET"
          ? "internet"
          : "other";
  return `payable.${scope}.${action}`;
}

export function hasCategoryPermission(
  user: AuthUser | null,
  categoryCode: string | null | undefined,
  action: "view" | "create" | "edit",
): boolean {
  if (!user) return false;
  if (user.roleKey === ROLE_KEYS.SUPER_ADMIN) return true;
  const globalPerm = `payable.${action}`;
  const specificPerm = categoryPermissionKey(categoryCode, action);
  return user.permissions.includes(specificPerm) || user.permissions.includes(globalPerm);
}

export function hasAnyPayablePermission(
  user: AuthUser | null,
  action: "view" | "create" | "edit",
): boolean {
  return hasAnyPermission(user, [
    `payable.${action}`,
    `payable.rent.${action}`,
    `payable.electricity.${action}`,
    `payable.internet.${action}`,
    `payable.other.${action}`,
  ]);
}

export function hasSalaryPermission(
  user: AuthUser | null,
  action: "view" | "create" | "edit" | "import" | "chargeback",
): boolean {
  if (!user) return false;
  if (user.roleKey === ROLE_KEYS.SUPER_ADMIN) return true;
  if (action === "view") return user.permissions.includes(PERMISSIONS.SALARY_VIEW);
  if (action === "import") return user.permissions.includes(PERMISSIONS.SALARY_IMPORT);
  if (action === "create") {
    return user.permissions.includes(PERMISSIONS.SALARY_CREATE) || user.permissions.includes(PERMISSIONS.SALARY_IMPORT);
  }
  if (action === "edit") {
    return user.permissions.includes(PERMISSIONS.SALARY_EDIT) || user.permissions.includes(PERMISSIONS.SALARY_IMPORT);
  }
  return (
    user.permissions.includes(PERMISSIONS.SALARY_CHARGEBACK) ||
    user.permissions.includes(PERMISSIONS.SALARY_EDIT) ||
    user.permissions.includes(PERMISSIONS.SALARY_IMPORT)
  );
}

export function hasCashPermission(
  user: AuthUser | null,
  action: "view" | "create" | "pickup",
): boolean {
  if (!user) return false;
  if (user.roleKey === ROLE_KEYS.SUPER_ADMIN) return true;
  if (action === "view") {
    return (
      user.permissions.includes(PERMISSIONS.CASH_VIEW) ||
      (user.roleKey !== ROLE_KEYS.EMPLOYEE && user.permissions.includes(PERMISSIONS.PAYMENT_VIEW))
    );
  }
  if (action === "create") {
    return (
      user.permissions.includes(PERMISSIONS.CASH_CREATE) ||
      (user.roleKey !== ROLE_KEYS.EMPLOYEE && user.permissions.includes(PERMISSIONS.PAYMENT_CREATE))
    );
  }
  return (
    user.permissions.includes(PERMISSIONS.CASH_PICKUP) ||
    user.permissions.includes(PERMISSIONS.PAYMENT_APPROVE)
  );
}

export function canViewColumn(
  user: AuthUser | null,
  tableKey: string | undefined,
  columnId: string,
): boolean {
  if (!user || !tableKey) return true;
  if (user.roleKey === ROLE_KEYS.SUPER_ADMIN) return true;
  const allowed = user.allowedColumns?.[tableKey];
  if (!allowed) return true;
  return allowed.includes(columnId);
}

export function canAccessCompany(user: AuthUser | null, companyId: string): boolean {
  if (!user) return false;
  if (user.roleKey === ROLE_KEYS.SUPER_ADMIN) return true;
  return user.companyIds.includes(companyId);
}

export function requiresStoreAssignment(roleKey: RoleKey): boolean {
  return (
    roleKey === ROLE_KEYS.STORE_MANAGER ||
    roleKey === ROLE_KEYS.SUPPLY_REQUESTER ||
    roleKey === ROLE_KEYS.EMPLOYEE
  );
}

export function defaultHomeForUser(user: AuthUser | null): string {
  if (!user) return "/login";
  if (hasPermission(user, PERMISSIONS.DASHBOARD_VIEW) || user.roleKey === ROLE_KEYS.SUPER_ADMIN) {
    return "/dashboard";
  }
  if (hasCashPermission(user, "view")) return "/cash";
  if (hasPermission(user, PERMISSIONS.SUPPLY_VIEW)) return "/supplies";
  if (hasCategoryPermission(user, "RENT", "view")) return "/payables?category=RENT";
  if (hasCategoryPermission(user, "ELECTRICITY", "view")) return "/payables?category=ELECTRICITY";
  if (hasCategoryPermission(user, "INTERNET", "view")) return "/payables?category=INTERNET";
  if (hasAnyPayablePermission(user, "view")) return "/payables";
  if (hasSalaryPermission(user, "view")) return "/salaries";
  if (hasPermission(user, PERMISSIONS.PAYMENT_VIEW)) return "/payments";
  if (hasPermission(user, PERMISSIONS.STORE_VIEW)) return "/stores";
  if (hasPermission(user, PERMISSIONS.EMPLOYEE_VIEW)) return "/employees";
  if (hasPermission(user, PERMISSIONS.REPORT_VIEW)) return "/reports";
  return "/profile";
}

/**
 * Store-level scope.
 * - Store managers, supply users, and employees are always limited to explicitly assigned stores.
 * - Accountants and custom roles with store assignments are limited to assigned stores (otherwise company-wide).
 */
export function canAccessStore(user: AuthUser | null, storeId: string | null | undefined): boolean {
  if (!user) return false;
  if (!storeId) return true;
  if (requiresStoreAssignment(user.roleKey)) return user.storeIds.includes(storeId);
  if (user.storeIds.length === 0) return true;
  return user.storeIds.includes(storeId);
}

export function accessibleStoreFilter(user: AuthUser): { id?: { in: string[] } } {
  if (requiresStoreAssignment(user.roleKey)) {
    return { id: { in: user.storeIds.length ? user.storeIds : ["__none__"] } };
  }
  if (user.storeIds.length > 0) return { id: { in: user.storeIds } };
  return {};
}
