import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, searchParams, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { hasAnyPayablePermission, hasPermission } from "@/lib/auth/access";
import { prisma } from "@/lib/db";
import { getNumberSetting } from "@/lib/settings";

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser();
  if (
    !hasAnyPayablePermission(user, "create") &&
    !hasPermission(user, PERMISSIONS.STORE_MANAGE) &&
    !hasPermission(user, PERMISSIONS.BANKACCOUNT_MANAGE)
  ) {
    throw new ApiError(403, "You cannot view company defaults", "forbidden");
  }
  const params = searchParams(req);
  if (!params.companyId) throw new ApiError(400, "companyId is required", "invalid");
  if (!user.companyIds.includes(params.companyId) && user.roleKey !== "SUPER_ADMIN") {
    throw new ApiError(403, "You cannot view this company’s defaults", "forbidden");
  }
  const [company, defaultDueDays] = await Promise.all([
    prisma.company.findUnique({ where: { id: params.companyId }, select: { currency: true } }),
    getNumberSetting("payable.defaultDueDays"),
  ]);
  if (!company) throw new ApiError(404, "Company not found", "not_found");
  return NextResponse.json({ data: { currency: company.currency, defaultDueDays } });
});
