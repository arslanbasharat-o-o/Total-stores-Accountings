import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, searchParams, intParam, ApiError } from "@/lib/api";
import { hasPermission } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { resolveDateBounds } from "@/lib/dates";
import { createManualSalaries, type ManualSalaryItemInput } from "@/server/services/salary";
import { listSalaryImports, listSalaryRecords } from "@/server/services/salaryQuery";

export const runtime = "nodejs";

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.SALARY_VIEW);
  const params = searchParams(req);
  if (!params.companyId) throw new ApiError(400, "companyId is required", "invalid");
  const { from, to } = resolveDateBounds(params.from, params.to);
  const [imports, records] = await Promise.all([
    listSalaryImports(user, params.companyId),
    listSalaryRecords(user, {
      companyId: params.companyId,
      year: params.year ? intParam(params.year, 0) : undefined,
      month: params.month ? intParam(params.month, 0) : undefined,
      from,
      to,
      storeState: params.storeState,
      storeId: params.storeId,
      status: params.status,
      periodIndex: params.periodIndex ? intParam(params.periodIndex, 0) : undefined,
      search: params.search,
    }),
  ]);
  const activeRecords = records.filter((row) => row.status !== "CANCELLED");
  const overview = {
    imports: imports.length,
    records: records.length,
    totalNetSalaryCents: activeRecords.reduce((sum, row) => sum + row.netSalaryCents, 0),
    paidCents: activeRecords.reduce((sum, row) => sum + (row.payable?.paidCents ?? 0), 0),
    remainingCents: activeRecords.reduce(
      (sum, row) => sum + Math.max(0, (row.payable?.totalAmountCents ?? row.netSalaryCents) - (row.payable?.paidCents ?? 0)),
      0,
    ),
  };
  return NextResponse.json({ data: { imports, records, overview } });
});

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.SALARY_VIEW);
  if (!hasPermission(user, PERMISSIONS.SALARY_IMPORT) && !hasPermission(user, PERMISSIONS.PAYABLE_EDIT)) {
    throw new ApiError(403, "You do not have permission to add salary records", "forbidden");
  }
  const body = await readJson<{ companyId?: string; items?: ManualSalaryItemInput[] } & Partial<ManualSalaryItemInput>>(req);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ApiError(400, "Invalid salary request", "invalid");
  }
  const companyId = String(body.companyId ?? "");
  if (!companyId) throw new ApiError(400, "companyId is required", "invalid");
  const items = Array.isArray(body.items)
    ? body.items
    : [{
        employeeId: String(body.employeeId ?? ""),
        storeId: String(body.storeId ?? ""),
        periodYear: Number(body.periodYear),
        periodMonth: Number(body.periodMonth),
        periodIndex: body.periodIndex ?? 1,
        dueDate: body.dueDate ?? null,
        workingHours: body.workingHours ?? null,
        regularCents: body.regularCents ?? null,
        overtimeCents: body.overtimeCents ?? null,
        bonusCents: body.bonusCents ?? null,
        commissionCents: body.commissionCents ?? null,
        chargebackCents: body.chargebackCents ?? null,
        deductionsCents: body.deductionsCents ?? null,
        netSalaryCents: body.netSalaryCents ?? null,
        notes: body.notes ?? null,
      }];
  const result = await createManualSalaries(user, { companyId, items });
  return NextResponse.json({ data: result }, { status: 201 });
});
