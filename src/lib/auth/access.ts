// Pure authorisation helpers and shared types.
// This module must remain free of `server-only`, `next/headers` and database
// imports so it can be used by setup scripts and client components that need
// to render permission-aware UI without pulling in request-bound modules.

import { ROLE_KEYS, type RoleKey } from "@/lib/constants";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  roleKey: RoleKey;
  roleName: string;
  permissions: string[];
  storeIds: string[];
  companyIds: string[];
  mustChangePassword: boolean;
  twoFactorEnabled: boolean;
}

export function hasPermission(user: AuthUser | null, permission: string): boolean {
  if (!user) return false;
  if (user.roleKey === ROLE_KEYS.SUPER_ADMIN) return true;
  return user.permissions.includes(permission);
}

export function canAccessCompany(user: AuthUser | null, companyId: string): boolean {
  if (!user) return false;
  if (user.roleKey === ROLE_KEYS.SUPER_ADMIN) return true;
  return user.companyIds.includes(companyId);
}

export function requiresStoreAssignment(roleKey: RoleKey): boolean {
  return roleKey === ROLE_KEYS.STORE_MANAGER || roleKey === ROLE_KEYS.SUPPLY_REQUESTER;
}

/**
 * Store-level scope.
 * - Store managers are always limited to explicitly assigned stores.
 * - Accountants are limited when assignments exist (otherwise company-wide).
 * - Admins, finance managers and auditors are company-wide unless assigned.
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
