import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, ApiError } from "@/lib/api";
import { hasCategoryPermission } from "@/lib/auth/access";
import { ensureMonthlyRent } from "@/server/services/payablesQuery";

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser();
  if (!hasCategoryPermission(user, "RENT", "create") && !hasCategoryPermission(user, "RENT", "edit"))
    throw new ApiError(403, "Cannot create rent", "forbidden");
  const { companyId, year, month } = await readJson<{companyId: string; year: number; month: number}>(req);
  if (!companyId || !Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12 || year < 2000 || year > 2100)
    throw new ApiError(400, "Invalid rent period", "invalid_period");
  await ensureMonthlyRent(user, companyId, year, month);
  return NextResponse.json({ data: true });
});
