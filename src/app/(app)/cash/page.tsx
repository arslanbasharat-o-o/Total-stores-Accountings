"use client";
import { useApp } from "@/components/providers";
import { CashReports } from "@/components/cash-reports";
import { Alert, PageHeader } from "@/components/ui";
import { hasCashPermission, hasPermission } from "@/lib/auth/access";
import { PERMISSIONS, ROLE_KEYS } from "@/lib/constants";

export default function CashPage() {
  const { companyId, user, refreshKey } = useApp();
  if (!hasCashPermission(user, "view")) {
    return <Alert tone="warning">You do not have access to cash reports.</Alert>;
  }
  const canEdit = hasCashPermission(user, "create");
  const canPickup = hasCashPermission(user, "pickup");
  const canImportPos = user.roleKey !== ROLE_KEYS.EMPLOYEE && (canPickup || canEdit);
  const canManageLinks =
    user.roleKey !== ROLE_KEYS.EMPLOYEE &&
    (hasPermission(user, PERMISSIONS.EMPLOYEE_MANAGE) || canEdit || canPickup);

  return companyId ? (
    <CashReports
      key={`${companyId}:${refreshKey}`}
      title="Cash management"
      endpoint="/api/cash"
      companyId={companyId}
      canEdit={canEdit}
      canPickup={canPickup}
      canManageLinks={canManageLinks}
      canImportPos={canImportPos}
    />
  ) : (
    <PageHeader title="Cash management" />
  );
}
