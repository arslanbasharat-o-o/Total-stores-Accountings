import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { parseDateOnly } from "@/lib/dates";
import { deletePayment, updatePayment } from "@/server/services/payments";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = withApi<Ctx>(async (req: NextRequest, ctx) => {
  const user = await requireApiUser(PERMISSIONS.PAYMENT_EDIT);
  const { id } = await ctx.params;
  const body = await readJson<Record<string, unknown>>(req);
  let allocations: { payableId: string; amountCents: number }[] | undefined;
  if (body.allocations !== undefined) {
    if (!Array.isArray(body.allocations)) throw new ApiError(400, "Allocations must be an array", "invalid_allocation");
    allocations = body.allocations.map((value) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new ApiError(400, "Invalid payment allocation", "invalid_allocation");
      const allocation = value as Record<string, unknown>;
      if (typeof allocation.payableId !== "string" || !allocation.payableId.trim() || !Number.isSafeInteger(allocation.amountCents)) {
        throw new ApiError(400, "Each allocation needs a payable ID and whole-cent amount", "invalid_allocation");
      }
      return { payableId: allocation.payableId.trim(), amountCents: allocation.amountCents as number };
    });
  }
  if (body.amountCents !== undefined && !Number.isSafeInteger(body.amountCents)) {
    throw new ApiError(400, "Payment amount must be a whole-cent number", "invalid_amount");
  }
  const updated = await updatePayment(user, id, {
    ...(typeof body.paymentDate === "string" && body.paymentDate ? { paymentDate: parseDateOnly(body.paymentDate) } : {}),
    ...(body.method !== undefined ? { method: String(body.method) } : {}),
    ...(body.amountCents !== undefined ? { amountCents: body.amountCents as number } : {}),
    ...(allocations ? { allocations } : {}),
    ...(body.bankAccountId !== undefined ? { bankAccountId: (body.bankAccountId as string | null) ?? null } : {}),
    ...(body.checkNumber !== undefined ? { checkNumber: (body.checkNumber as string | null) ?? null } : {}),
    ...(body.achReference !== undefined ? { achReference: (body.achReference as string | null) ?? null } : {}),
    ...(body.transactionRef !== undefined ? { transactionRef: (body.transactionRef as string | null) ?? null } : {}),
    ...(body.memo !== undefined ? { memo: (body.memo as string | null) ?? null } : {}),
  });
  return NextResponse.json({ data: updated });
});

export const DELETE = withApi<Ctx>(async (req: NextRequest, ctx) => {
  const user = await requireApiUser(PERMISSIONS.PAYMENT_DELETE);
  const { id } = await ctx.params;
  const body = await readJson<{ reason?: string }>(req);
  if (!body.reason || body.reason.trim().length < 3) throw new ApiError(400, "A deletion reason is required", "invalid");
  return NextResponse.json({ data: await deletePayment(user, id, body.reason) });
});
