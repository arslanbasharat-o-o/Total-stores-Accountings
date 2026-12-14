import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { recordMissingBankPayment } from "@/server/services/reconciliation";

export const runtime = "nodejs";

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.RECONCILIATION_APPROVE);
  const body = await readJson<{
    payableId?: string;
    bankTransactionId?: string;
    amountCents?: number;
    method?: "CHECK" | "ACH" | "ZELLE" | "CREDIT_CARD" | "DEBIT_CARD" | "WIRE" | "CASH" | "ONLINE" | "OTHER";
    notes?: string;
  }>(req);
  if (!body.payableId || !body.bankTransactionId) {
    throw new ApiError(400, "payableId and bankTransactionId are required", "invalid");
  }
  if (!body.notes || body.notes.trim().length < 3) {
    throw new ApiError(400, "Review notes are required", "invalid");
  }
  const result = await recordMissingBankPayment(user, {
    payableId: body.payableId,
    bankTransactionId: body.bankTransactionId,
    amountCents: body.amountCents,
    method: body.method,
    notes: body.notes,
  });
  return NextResponse.json({ data: result }, { status: 201 });
});
