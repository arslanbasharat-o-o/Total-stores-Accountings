import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { setVariableAmount } from "@/server/services/payables";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export const POST = withApi<Ctx>(async (req: NextRequest, ctx) => {
  const user = await requireApiUser(PERMISSIONS.PAYABLE_EDIT);
  const { id } = await ctx.params;
  const body = await readJson<{ amountCents?: number; dueDate?: string; invoiceNumber?: string; notes?: string }>(req);
  if (!body.amountCents || !Number.isInteger(body.amountCents) || body.amountCents <= 0) {
    throw new ApiError(400, "A positive whole-cent amount is required", "invalid_amount");
  }
  const updated = await setVariableAmount(user, id, body.amountCents, {
    dueDate: body.dueDate ? new Date(body.dueDate) : undefined,
    invoiceNumber: body.invoiceNumber ?? null,
    notes: body.notes ?? null,
  });
  return NextResponse.json({ data: updated });
});