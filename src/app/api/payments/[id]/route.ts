import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { parseDateOnly } from "@/lib/dates";
import { updatePayment } from "@/server/services/payments";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = withApi<Ctx>(async (req: NextRequest, ctx) => {
  const user = await requireApiUser(PERMISSIONS.PAYMENT_CREATE);
  const { id } = await ctx.params;
  const body = await readJson<Record<string, unknown>>(req);
  const updated = await updatePayment(user, id, {
    ...(typeof body.paymentDate === "string" && body.paymentDate ? { paymentDate: parseDateOnly(body.paymentDate) } : {}),
    ...(body.method !== undefined ? { method: String(body.method) } : {}),
    ...(body.bankAccountId !== undefined ? { bankAccountId: (body.bankAccountId as string | null) ?? null } : {}),
    ...(body.checkNumber !== undefined ? { checkNumber: (body.checkNumber as string | null) ?? null } : {}),
    ...(body.achReference !== undefined ? { achReference: (body.achReference as string | null) ?? null } : {}),
    ...(body.transactionRef !== undefined ? { transactionRef: (body.transactionRef as string | null) ?? null } : {}),
    ...(body.memo !== undefined ? { memo: (body.memo as string | null) ?? null } : {}),
  });
  return NextResponse.json({ data: updated });
});
