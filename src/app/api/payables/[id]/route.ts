import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { hasAnyPayablePermission, hasPermission } from "@/lib/auth/access";
import { parseDateInput } from "@/lib/dates";
import { deletePayable, updatePayable } from "@/server/services/payables";
import { getPayableDetail } from "@/server/services/payablesQuery";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withApi<Ctx>(async (_req, ctx) => {
  const user = await requireApiUser();
  if (!hasAnyPayablePermission(user, "view") && !hasPermission(user, PERMISSIONS.PAYMENT_VIEW) && !hasPermission(user, PERMISSIONS.PAYMENT_CREATE)) {
    throw new ApiError(403, "You do not have permission to view payables", "forbidden");
  }
  const { id } = await ctx.params;
  return NextResponse.json({ data: await getPayableDetail(user, id) });
});

export const PATCH = withApi<Ctx>(async (req: NextRequest, ctx) => {
  const user = await requireApiUser();
  if (!hasAnyPayablePermission(user, "edit")) {
    throw new ApiError(403, "You do not have permission to edit payables", "forbidden");
  }
  const { id } = await ctx.params;
  const body = await readJson<Record<string, unknown>>(req);
  const updated = await updatePayable(
    user,
    id,
    {
      description: body.description === undefined ? undefined : String(body.description),
      billingYear: body.billingYear === undefined ? undefined : Number(body.billingYear),
      billingMonth: body.billingMonth === undefined ? undefined : Number(body.billingMonth),
      dueDate: body.dueDate ? parseDateInput(String(body.dueDate)) : undefined,
      invoiceNumber: body.invoiceNumber === undefined ? undefined : (body.invoiceNumber as string | null),
      invoiceDate: body.invoiceDate === undefined ? undefined : body.invoiceDate ? parseDateInput(String(body.invoiceDate)) : null,
      amountCents: body.amountCents === undefined ? undefined : Number(body.amountCents),
      vendorId: body.vendorId === undefined ? undefined : (body.vendorId as string | null),
      notes: body.notes === undefined ? undefined : (body.notes as string | null),
    },
    body.reason as string | undefined,
  );
  return NextResponse.json({ data: updated });
});

export const DELETE = withApi<Ctx>(async (req: NextRequest, ctx) => {
  const user = await requireApiUser(PERMISSIONS.PAYABLE_DELETE);
  const { id } = await ctx.params;
  const body = await readJson<Record<string, unknown>>(req);
  const deleted = await deletePayable(user, id, String(body.reason ?? ""));
  return NextResponse.json({ data: deleted });
});
