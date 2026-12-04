import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, searchParams, intParam, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { PAYMENT_METHOD_LABELS } from "@/lib/constants";
import { parseDateOnly, resolveDateBounds } from "@/lib/dates";
import type { RecordPaymentInput } from "@/server/services/payments";
import { recordManualPayment, type PaymentProof } from "@/server/services/manual-payment";
import { hasPermission } from "@/lib/auth/access";
import { fileFromForm, formJson, readForm } from "@/server/upload";
import { deleteUpload, saveUpload } from "@/server/storage";
import { prisma } from "@/lib/db";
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
      storeState: params.storeState,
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
  const form = req.headers.get("content-type")?.includes("multipart/form-data") ? await readForm(req, 10) : null;
  const body = form ? formJson<Record<string, unknown>>(form, "payment") : await readJson<Record<string, unknown>>(req);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "Enter the payment details", "invalid_payment");
  let expense: Parameters<typeof recordManualPayment>[2]["expense"];
  if (body.expense !== undefined) {
    const row = body.expense as Record<string, unknown> | null;
    if (!row || ["companyId", "storeId", "categoryId", "description"].some((key) => typeof row[key] !== "string" || !(row[key] as string).trim())) {
      throw new ApiError(400, "Choose the store and expense category and describe the payment", "invalid_expense");
    }
    expense = { companyId: String(row.companyId), storeId: String(row.storeId), categoryId: String(row.categoryId), description: String(row.description).trim() };
  }
  let storeDetails: Parameters<typeof recordManualPayment>[2]["storeDetails"];
  if (body.storeDetails !== undefined) {
    const row = body.storeDetails as Record<string, unknown> | null;
    if (!row || typeof row.storeId !== "string" || !row.storeId || !row.values || typeof row.values !== "object" || Array.isArray(row.values)) throw new ApiError(400, "Choose a store for these payment details", "invalid_store_details");
    storeDetails = { storeId: row.storeId, values: row.values as Record<string, unknown> };
  }
  if (!Array.isArray(body.payableIds) || (!expense && body.payableIds.length === 0) || body.payableIds.length > 100) {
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
  if (expense && (typeof body.paymentDate !== "string" || !body.paymentDate || body.method === undefined)) {
    throw new ApiError(400, "Enter the payment date and method", "invalid_payment");
  }
  const paymentDate = body.paymentDate === undefined ? new Date() : /^\d{4}-\d{2}-\d{2}$/.test(String(body.paymentDate))
    ? parseDateOnly(String(body.paymentDate)) : new Date(String(body.paymentDate));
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

  const input: RecordPaymentInput = {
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
  };
  let proof: PaymentProof | undefined;
  if (form?.has("proof")) {
    if (!hasPermission(user, PERMISSIONS.ATTACHMENT_UPLOAD)) throw new ApiError(403, "You do not have permission to attach payment proof", "forbidden");
    const { fileName, buffer } = await fileFromForm(form, "proof", 10);
    const extension = fileName.split(".").pop()?.toLowerCase();
    const mimeType = extension === "pdf" && buffer.subarray(0, 5).toString() === "%PDF-" ? "application/pdf"
      : extension === "png" && buffer.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" ? "image/png"
      : (extension === "jpg" || extension === "jpeg") && buffer.subarray(0, 3).toString("hex") === "ffd8ff" ? "image/jpeg" : null;
    if (!mimeType) throw new ApiError(400, "Attach a valid PDF, PNG or JPEG payment proof", "invalid_proof");
    const saved = await saveUpload(buffer, fileName, "payment-proofs");
    proof = { fileName, storedPath: saved.storedPath, sha256: saved.hash, sizeBytes: buffer.length, mimeType };
  }
  try {
    const payment = await recordManualPayment(user, input, { expense, storeDetails, proof });
    return NextResponse.json({ data: payment }, { status: 201 });
  } catch (err) {
    if (proof && await prisma.attachment.count({ where: { storedPath: proof.storedPath } }).catch(() => 1) === 0) {
      await deleteUpload(proof.storedPath).catch(() => undefined);
    }
    throw err;
  }
});
