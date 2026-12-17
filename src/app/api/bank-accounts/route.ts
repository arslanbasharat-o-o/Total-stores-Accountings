import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, searchParams, ApiError } from "@/lib/api";
import { hasPermission } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { createBankAccount, listBankAccounts } from "@/server/services/masterData";

export const runtime = "nodejs";

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser();
  if (
    !hasPermission(user, PERMISSIONS.BANKACCOUNT_VIEW) &&
    !hasPermission(user, PERMISSIONS.PAYMENT_VIEW) &&
    !hasPermission(user, PERMISSIONS.PAYMENT_CREATE) &&
    !hasPermission(user, PERMISSIONS.STATEMENT_VIEW) &&
    !hasPermission(user, PERMISSIONS.RECONCILIATION_VIEW)
  ) {
    throw new ApiError(403, "You do not have permission to view bank accounts", "forbidden");
  }
  const params = searchParams(req);
  if (!params.companyId) throw new ApiError(400, "companyId is required", "invalid");
  return NextResponse.json({ data: await listBankAccounts(user, params.companyId) });
});

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.BANKACCOUNT_MANAGE);
  const body = await readJson<Record<string, unknown>>(req);
  return NextResponse.json({ data: await createBankAccount(user, body) }, { status: 201 });
});
