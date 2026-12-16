"use client";
import { useApp } from "@/components/providers";
import { CashReports } from "@/components/cash-reports";
import { Alert, PageHeader } from "@/components/ui";
import { hasPermission } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
export default function CashPage() {
  const { companyId, user, refreshKey } = useApp();
  if (!hasPermission(user, PERMISSIONS.PAYMENT_VIEW)) return <Alert tone="warning">You do not have access to cash reports.</Alert>;
  return <><PageHeader title="Cash management" />{companyId && <CashReports key={`${companyId}:${refreshKey}`} endpoint="/api/cash" companyId={companyId} canEdit={hasPermission(user, PERMISSIONS.PAYMENT_CREATE)} canPickup={hasPermission(user, PERMISSIONS.PAYMENT_APPROVE)} />}</>;
}
