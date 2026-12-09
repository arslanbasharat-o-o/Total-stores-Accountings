import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { hasPermission } from "@/lib/auth/access";
import { updateManualSalary, type ManualSalaryItemInput } from "@/server/services/salary";

export const runtime = "nodejs";

export const PATCH = withApi(async (req: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const user = await requireApiUser();
  if (!hasPermission(user, PERMISSIONS.SALARY_IMPORT) && !hasPermission(user, PERMISSIONS.PAYABLE_EDIT)) {
    throw new ApiError(403, "You do not have permission to edit salary records", "forbidden");
  }
  const { id } = await context.params;
  const body = await readJson<Partial<Omit<ManualSalaryItemInput, "employeeId" | "storeId" | "periodYear" | "periodMonth">>>(req);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ApiError(400, "Invalid salary update", "invalid");
  }
  const updated = await updateManualSalary(user, id, body);
  return NextResponse.json({ data: updated });
});
