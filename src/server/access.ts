import { canAccessCompany, canAccessStore, type AuthUser } from "@/lib/auth/access";
import { ApiError } from "@/lib/errors";

export function assertCompanyAccess(user: AuthUser, companyId: string): void {
  if (!canAccessCompany(user, companyId)) {
    throw new ApiError(403, "You do not have access to this company", "company_forbidden");
  }
}

export function assertStoreAccess(user: AuthUser, storeId: string | null | undefined): void {
  if (!canAccessStore(user, storeId)) {
    throw new ApiError(403, "You do not have access to this store", "store_forbidden");
  }
}

export function assertBankAccountAccess(
  user: AuthUser,
  account: { companyId: string; storeId: string | null },
): void {
  assertCompanyAccess(user, account.companyId);
  if ((user.roleKey === "STORE_MANAGER" || user.storeIds.length > 0) && !account.storeId) {
    throw new ApiError(403, "This company-wide bank account is outside your store access", "store_forbidden");
  }
  assertStoreAccess(user, account.storeId);
}
