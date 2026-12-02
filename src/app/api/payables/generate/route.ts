import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { generateRecurringPayables } from "@/server/services/payables";

export const runtime = "nodejs";

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.RECURRING_MANAGE);
  const body = await readJson<{
    companyId?: string;
    storeId?: string;
    templateId?: string;
    year?: number;
    month?: number;
    dryRun?: boolean;
  }>(req);
  if (!body.year || !body.month || body.month < 1 || body.month > 12) {
    throw new ApiError(400, "A valid year and month are required", "invalid_period");
  }
  const result = await generateRecurringPayables(user, {
    companyId: body.companyId,
    storeId: body.storeId,
    templateId: body.templateId,
    year: body.year,
    month: body.month,
    dryRun: Boolean(body.dryRun),
  });
  return NextResponse.json({ data: result });
});