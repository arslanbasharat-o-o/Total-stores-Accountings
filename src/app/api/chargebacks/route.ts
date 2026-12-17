import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, searchParams, intParam, ApiError } from "@/lib/api";
import { hasSalaryPermission } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { createChargeback, listChargebacks } from "@/server/services/chargebacks";

export const runtime = "nodejs";

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.SALARY_VIEW);
  const params = searchParams(req);
  if (!params.companyId) throw new ApiError(400, "companyId is required", "invalid");
  return NextResponse.json({
    data: await listChargebacks(user, {
      companyId: params.companyId,
      employeeId: params.employeeId,
      year: params.year ? intParam(params.year, 0) || undefined : undefined,
      month: params.month ? intParam(params.month, 0) || undefined : undefined,
      status: params.status,
    }),
  });
});

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser();
  if (!hasSalaryPermission(user, "chargeback")) {
    throw new ApiError(403, "You do not have permission to create chargebacks", "forbidden");
  }
  const body = await readJson<Record<string, unknown>>(req);
  return NextResponse.json({ data: await createChargeback(user, body) }, { status: 201 });
});