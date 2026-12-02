import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { manualMatch } from "@/server/services/reconciliation";

export const runtime = "nodejs";

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.RECONCILIATION_APPROVE);
  const body = await readJson<{
    paymentId?: string;
    bankTransactionId?: string;
    amountCents?: number;
    notes?: string;
  }>(req);
  if (!body.paymentId || !body.bankTransactionId) {
    throw new ApiError(400, "paymentId and bankTransactionId are required", "invalid");
  }
  const match = await manualMatch(user, {
    paymentId: body.paymentId,
    bankTransactionId: body.bankTransactionId,
    amountCents: body.amountCents,
    notes: body.notes,
  });
  return NextResponse.json({ data: match });
});