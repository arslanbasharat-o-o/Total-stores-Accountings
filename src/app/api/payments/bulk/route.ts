import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, ApiError } from "@/lib/api";
import { PAYMENT_METHOD_LABELS, PERMISSIONS } from "@/lib/constants";
import { parseDateOnly } from "@/lib/dates";
import { prisma } from "@/lib/db";
import { assertCompanyAccess } from "@/server/access";
import { recordPayment, type RecordPaymentInput } from "@/server/services/payments";

export const runtime = "nodejs";

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.PAYMENT_CREATE);
  const body = await readJson<{
    companyId?: string;
    paymentDate?: string;
    method?: string;
    bankAccountId?: string | null;
    memo?: string | null;
    allowOverpayment?: boolean;
    overrideDuplicate?: boolean;
    items?: {
      payableId?: string;
      amountCents?: number;
      checkNumber?: string | null;
      achReference?: string | null;
      transactionRef?: string | null;
      memo?: string | null;
    }[];
  }>(req);

  const companyId = String(body?.companyId ?? "");
  if (!companyId) throw new ApiError(400, "companyId is required", "invalid");
  assertCompanyAccess(user, companyId);

  const items = body?.items;
  if (!Array.isArray(items) || items.length === 0 || items.length > 100) {
    throw new ApiError(400, "Select between 1 and 100 bills to pay", "invalid");
  }
  const method = body?.method ?? "ACH";
  if (typeof method !== "string" || !Object.hasOwn(PAYMENT_METHOD_LABELS, method)) {
    throw new ApiError(400, "Choose a valid payment method", "invalid_method");
  }
  const paymentDate = body?.paymentDate
    ? (/^\d{4}-\d{2}-\d{2}$/.test(body.paymentDate) ? parseDateOnly(body.paymentDate) : new Date(body.paymentDate))
    : new Date();
  if (Number.isNaN(paymentDate.getTime())) throw new ApiError(400, "Enter a valid payment date", "invalid_date");

  const seenPayables = new Set<string>();
  const normalized = items.map((item, idx) => {
    const label = `Row ${idx + 1}: `;
    const payableId = typeof item?.payableId === "string" ? item.payableId.trim() : "";
    if (!payableId) throw new ApiError(400, `${label}Bill selection is required`, "invalid");
    if (seenPayables.has(payableId)) throw new ApiError(400, `${label}Each bill can only appear once`, "duplicate");
    seenPayables.add(payableId);
    const amountCents = item?.amountCents;
    if (!Number.isSafeInteger(amountCents) || (amountCents as number) <= 0 || (amountCents as number) > 2_147_483_647) {
      throw new ApiError(400, `${label}Enter a positive whole-cent amount`, "invalid_amount");
    }
    return {
      payableId,
      amountCents: amountCents as number,
      checkNumber: item?.checkNumber ?? null,
      achReference: item?.achReference ?? null,
      transactionRef: item?.transactionRef ?? null,
      memo: item?.memo ?? body?.memo ?? null,
    };
  });

  const payables = await prisma.payable.findMany({
    where: { id: { in: [...seenPayables] }, companyId },
    select: { id: true },
  });
  if (payables.length !== seenPayables.size) {
    throw new ApiError(403, "One or more bills are unavailable in this workspace", "forbidden");
  }

  const created = await prisma.$transaction(async (tx) => {
    const out: { id: string; reference: string }[] = [];
    for (let i = 0; i < normalized.length; i += 1) {
      const row = normalized[i];
      try {
        const payment = await recordPayment(
          user,
          {
            payableIds: [row.payableId],
            allocations: [{ payableId: row.payableId, amountCents: row.amountCents }],
            amountCents: row.amountCents,
            paymentDate,
            method: method as RecordPaymentInput["method"],
            bankAccountId: method === "CASH" ? null : (body?.bankAccountId ?? null),
            checkNumber: row.checkNumber,
            achReference: row.achReference,
            transactionRef: row.transactionRef,
            memo: row.memo,
            allowOverpayment: body?.allowOverpayment ?? false,
            overrideDuplicate: body?.overrideDuplicate ?? false,
          },
          tx,
        );
        out.push({ id: payment.id, reference: payment.reference });
      } catch (err) {
        if (err instanceof ApiError) {
          throw new ApiError(err.status, `Row ${i + 1}: ${err.message}`, err.code);
        }
        throw err;
      }
    }
    return out;
  });

  return NextResponse.json({ data: { created: created.length, items: created } }, { status: 201 });
});
