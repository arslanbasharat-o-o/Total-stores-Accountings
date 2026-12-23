import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, searchParams, intParam, ApiError } from "@/lib/api";
import { hasPermission, hasSalaryPermission } from "@/lib/auth/access";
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
  const year = params.year ? intParam(params.year, 0) : undefined;
  const month = params.month ? intParam(params.month, 0) : undefined;
  const periodIndex = params.periodIndex ? intParam(params.periodIndex, 0) : undefined;
  const [imports, records] = await Promise.all([
    listSalaryImports(user, params.companyId, { year, month, periodIndex }),
    listSalaryRecords(user, {
      companyId: params.companyId,
      year,
      month,
      from,
      to,
      storeState: params.storeState,
      storeId: params.storeId,
      status: params.status,
      periodIndex,
      search: params.search,
    }),
  ]);
  const realRecords = records.filter((row) => !row.isDraft);
  const activeRecords = realRecords.filter((row) => row.status !== "CANCELLED");
  const paidForRow = (row: (typeof activeRecords)[number]) => {
    const salary = row as { payable: { paidCents: number } | null; status: string; netSalaryCents: number };
    return salary.payable ? salary.payable.paidCents : salary.status === "PAID" ? salary.netSalaryCents : 0;
  };
  const remainingForRow = (row: (typeof activeRecords)[number]) =>
    Math.max(0, (row.payable?.totalAmountCents ?? row.netSalaryCents) - paidForRow(row));
  const overview = {
    imports: imports.length,
    records: realRecords.length,
    drafts: records.length - realRecords.length,
    totalNetSalaryCents: activeRecords.reduce((sum, row) => sum + (row.payable?.totalAmountCents ?? row.netSalaryCents), 0),
    paidCents: activeRecords.reduce((sum, row) => sum + paidForRow(row), 0),
    remainingCents: activeRecords.reduce((sum, row) => sum + remainingForRow(row), 0),
    term1Cents: activeRecords.filter((r) => r.periodIndex === 1).reduce((sum, row) => sum + (row.payable?.totalAmountCents ?? row.netSalaryCents), 0),
    term2Cents: activeRecords.filter((r) => r.periodIndex === 2).reduce((sum, row) => sum + (row.payable?.totalAmountCents ?? row.netSalaryCents), 0),
    legacyMonthlyCents: activeRecords.filter((r) => r.periodIndex === 0).reduce((sum, row) => sum + (row.payable?.totalAmountCents ?? row.netSalaryCents), 0),
  };
  return NextResponse.json({ data: { imports, records, overview } });
});

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.SALARY_VIEW);
  if (!hasSalaryPermission(user, "create") && !hasPermission(user, PERMISSIONS.PAYABLE_EDIT)) {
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
        paymentMethod: body.paymentMethod ?? null,
        cashSplitCents: body.cashSplitCents ?? null,
        bankSplitCents: body.bankSplitCents ?? null,
        bankSplitMethod: body.bankSplitMethod ?? null,
        notes: body.notes ?? null,
      }];
  const result = await createManualSalaries(user, { companyId, items });
  return NextResponse.json({ data: result }, { status: 201 });
});
