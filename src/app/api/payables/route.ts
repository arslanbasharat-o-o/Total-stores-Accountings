import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, searchParams, intParam, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { resolveDateBounds } from "@/lib/dates";
import { createPayable } from "@/server/services/payables";
import { listPayables } from "@/server/services/payablesQuery";

export const runtime = "nodejs";

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.PAYABLE_VIEW);
  const params = searchParams(req);
  if (!params.companyId) throw new ApiError(400, "companyId is required", "invalid");
  const { from, to } = resolveDateBounds(params.from, params.to);
  const result = await listPayables(user, {
    companyId: params.companyId,
    storeState: params.storeState,
    storeId: params.storeId,
    categoryId: params.categoryId,
    year: params.year ? intParam(params.year, 0) : undefined,
    month: params.month ? intParam(params.month, 0) : undefined,
    from,
    to,
    status: params.status,
    search: params.search,
    page: intParam(params.page, 1),
    pageSize: intParam(params.pageSize, 50),
    sort: params.sort,
    dir: params.dir === "desc" ? "desc" : params.dir === "asc" ? "asc" : undefined,
  });
  return NextResponse.json({ data: result });
});

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.PAYABLE_CREATE);
  const body = await readJson<Record<string, unknown>>(req);
  const payable = await createPayable(user, {
    companyId: String(body.companyId ?? ""),
    storeId: String(body.storeId ?? ""),
    categoryId: String(body.categoryId ?? ""),
    vendorId: (body.vendorId as string | null) ?? null,
    employeeId: (body.employeeId as string | null) ?? null,
    billingYear: Number(body.billingYear),
    billingMonth: Number(body.billingMonth),
    invoiceNumber: (body.invoiceNumber as string | null) ?? null,
    invoiceDate: body.invoiceDate ? new Date(String(body.invoiceDate)) : null,
    dueDate: new Date(String(body.dueDate)),
    description: String(body.description ?? ""),
    amountCents: body.amountCents === undefined || body.amountCents === null || body.amountCents === "" ? null : Number(body.amountCents),
    source: (body.source as never) ?? "MANUAL",
    notes: (body.notes as string | null) ?? null,
  });
  return NextResponse.json({ data: payable }, { status: 201 });
});