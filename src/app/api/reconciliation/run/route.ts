import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { runReconciliation } from "@/server/services/reconciliation";

export const runtime = "nodejs";

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.RECONCILIATION_RUN);
  const body = await readJson<{
    companyId?: string;
    bankAccountId?: string;
    year?: number;
    month?: number;
    autoConfirm?: boolean;
  }>(req);
  if (!body.companyId) throw new ApiError(400, "companyId is required", "invalid");
  const result = await runReconciliation(user, {
    companyId: body.companyId,
    bankAccountId: body.bankAccountId,
    year: body.year,
    month: body.month,
    autoConfirm: body.autoConfirm,
  });
  return NextResponse.json({ data: result });
});