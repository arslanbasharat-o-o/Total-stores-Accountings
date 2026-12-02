import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, searchParams, intParam, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { PAYMENT_METHOD_LABELS } from "@/lib/constants";
import { resolveDateBounds } from "@/lib/dates";
import { recordPayment, type RecordPaymentInput } from "@/server/services/payments";
import { listPayments } from "@/server/services/paymentsQuery";

export const runtime = "nodejs";

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.PAYMENT_VIEW);
  const params = searchParams(req);
  if (!params.companyId) throw new ApiError(400, "companyId is required", "invalid");
  const { from, to } = resolveDateBounds(params.from, params.to);
  return NextResponse.json({
    data: await listPayments(user, {
      companyId: params.companyId,
      storeId: params.storeId,
      method: params.method,
      state: params.state,
      bankAccountId: params.bankAccountId,
      year: params.year ? intParam(params.year, 0) : undefined,
      month: params.month ? intParam(params.month, 0) : undefined,
      from,
      to,
      search: params.search,
      page: intParam(params.page, 1),
      pageSize: intParam(params.pageSize, 50),
      unreconciledOnly: params.unreconciled === "true",
    }),
  });
});

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.PAYMENT_CREATE);
  const body = await readJson<Record<string, unknown>>(req);
  if (!Array.isArray(body.payableIds) || body.payableIds.length === 0 || body.payableIds.length > 100) {
    throw new ApiError(400, "Select between 1 and 100 payables", "invalid");
  }
  if (body.payableIds.some((id) => typeof id !== "string" || id.trim() === "")) {
    throw new ApiError(400, "Payable IDs must be non-empty strings", "invalid");
  }
  const payableIds = (body.payableIds as string[]).map((id) => id.trim());
  if (new Set(payableIds).size !== payableIds.length) {
    throw new ApiError(400, "A payable can only be listed once", "invalid");
  }

  let allocations: RecordPaymentInput["allocations"];
  if (body.allocations !== undefined && body.allocations !== null) {
    if (!Array.isArray(body.allocations)) throw new ApiError(400, "Allocations must be an array", "invalid");
    if (body.allocations.length > 100) throw new ApiError(400, "A payment can contain at most 100 allocations", "invalid");
    allocations = body.allocations.map((value) => {
      if (!value || typeof value !== "object") throw new ApiError(400, "Invalid payment allocation", "invalid");
      const allocation = value as Record<string, unknown>;
      if (typeof allocation.payableId !== "string" || !allocation.payableId.trim() || !Number.isSafeInteger(allocation.amountCents) ||
          (allocation.amountCents as number) <= 0 || (allocation.amountCents as number) > 2_147_483_647) {
        throw new ApiError(400, "Each allocation needs a payable ID and supported positive whole-cent amount", "invalid");
      }
      return { payableId: allocation.payableId, amountCents: allocation.amountCents as number };
    });
  }

  const method = body.method === undefined ? "ACH" : body.method;
  if (typeof method !== "string" || !Object.hasOwn(PAYMENT_METHOD_LABELS, method)) {
    throw new ApiError(400, "Choose a valid payment method", "invalid_method");
  }
  const paymentDate = body.paymentDate === undefined ? new Date() : new Date(String(body.paymentDate));
  if (Number.isNaN(paymentDate.getTime())) throw new ApiError(400, "Enter a valid payment date", "invalid_date");
  if (body.amountCents !== undefined && !Number.isSafeInteger(body.amountCents)) {
    throw new ApiError(400, "Payment amount must be a whole-cent number", "invalid_amount");
  }
  if (body.amountCents !== undefined && ((body.amountCents as number) <= 0 || (body.amountCents as number) > 2_147_483_647)) {
    throw new ApiError(400, "Payment amount is outside the supported range", "invalid_amount");
  }
  for (const key of ["bankAccountId", "checkNumber", "achReference", "transactionRef", "memo"] as const) {
    const value = body[key];
    if (value !== undefined && value !== null && typeof value !== "string") {
      throw new ApiError(400, `${key} must be text`, "invalid");
    }
    const maxLength = key === "memo" ? 2_000 : key === "bankAccountId" ? 100 : 250;
    if (typeof value === "string" && value.length > maxLength) {
      throw new ApiError(400, `${key} is too long`, "invalid");
    }
  }
  for (const key of ["allowOverpayment", "overrideDuplicate"] as const) {
    if (body[key] !== undefined && typeof body[key] !== "boolean") {
      throw new ApiError(400, `${key} must be true or false`, "invalid");
    }
  }

  const payment = await recordPayment(user, {
    payableIds,
    allocations,
    amountCents: body.amountCents === undefined ? undefined : body.amountCents as number,
    paymentDate,
    method: method as RecordPaymentInput["method"],
    bankAccountId: typeof body.bankAccountId === "string" ? body.bankAccountId.trim() || null : null,
    checkNumber: typeof body.checkNumber === "string" ? body.checkNumber.trim() || null : null,
    achReference: typeof body.achReference === "string" ? body.achReference.trim() || null : null,
    transactionRef: typeof body.transactionRef === "string" ? body.transactionRef.trim() || null : null,
    memo: typeof body.memo === "string" ? body.memo.trim() || null : null,
    allowOverpayment: body.allowOverpayment as boolean | undefined,
    overrideDuplicate: body.overrideDuplicate as boolean | undefined,
  });
  return NextResponse.json({ data: payment }, { status: 201 });
});
