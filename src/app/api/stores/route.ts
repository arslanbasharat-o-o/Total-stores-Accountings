import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, searchParams, ApiError } from "@/lib/api";
import { hasAnyPayablePermission, hasCashPermission, hasPermission, hasSalaryPermission } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { createStore, listStores } from "@/server/services/masterData";

export const runtime = "nodejs";

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser();
  if (
    !hasPermission(user, PERMISSIONS.STORE_VIEW) &&
    !hasAnyPayablePermission(user, "view") &&
    !hasSalaryPermission(user, "view") &&
    !hasCashPermission(user, "view") &&
    !hasPermission(user, PERMISSIONS.EMPLOYEE_VIEW) &&
    !hasPermission(user, PERMISSIONS.SUPPLY_VIEW) &&
    !hasPermission(user, PERMISSIONS.SUPPLY_ORDER) &&
    !hasPermission(user, PERMISSIONS.PAYMENT_VIEW) &&
    !hasPermission(user, PERMISSIONS.BANKACCOUNT_VIEW) &&
    !hasPermission(user, PERMISSIONS.STATEMENT_VIEW) &&
    !hasPermission(user, PERMISSIONS.RECONCILIATION_VIEW) &&
    !hasPermission(user, PERMISSIONS.RECURRING_VIEW) &&
    !hasPermission(user, PERMISSIONS.REPORT_VIEW) &&
    !hasPermission(user, PERMISSIONS.USER_VIEW)
  ) {
    throw new ApiError(403, "You do not have permission to view stores", "forbidden");
  }
  const params = searchParams(req);
  if (!params.companyId) throw new ApiError(400, "companyId is required", "invalid");
  return NextResponse.json({ data: await listStores(user, params.companyId) });
});

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.STORE_MANAGE);
  const body = await readJson<Record<string, unknown>>(req);
  return NextResponse.json({ data: await createStore(user, body) }, { status: 201 });
});