import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, searchParams, intParam, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { hasAnyPayablePermission, hasPermission } from "@/lib/auth/access";
import { parseDateInput, resolveDateBounds } from "@/lib/dates";
import { formatStoreAddress } from "@/lib/address";
import { isUSState } from "@/lib/us-states";
import { prisma } from "@/lib/db";
import { classifyBillCategoryWithAI, verifyStoreAddressWithAI } from "@/server/ai/address";
import { createPayable } from "@/server/services/payables";
import { listPayables } from "@/server/services/payablesQuery";

export const runtime = "nodejs";

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser();
  if (!hasAnyPayablePermission(user, "view") && !hasPermission(user, PERMISSIONS.PAYMENT_VIEW) && !hasPermission(user, PERMISSIONS.PAYMENT_CREATE)) {
    throw new ApiError(403, "You do not have permission to view payables", "forbidden");
  }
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
    openOnly: params.openOnly === "true",
    readyToPayOnly: params.readyToPayOnly === "true",
    page: intParam(params.page, 1),
    pageSize: intParam(params.pageSize, 50),
    sort: params.sort,
    dir: params.dir === "desc" ? "desc" : params.dir === "asc" ? "asc" : undefined,
  });
  return NextResponse.json({ data: result });
});

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser();
  if (!hasAnyPayablePermission(user, "create") && !hasAnyPayablePermission(user, "edit")) {
    throw new ApiError(403, "You do not have permission to create payables", "forbidden");
  }
  const body = await readJson<Record<string, unknown>>(req);
  const companyId = String(body.companyId ?? "");
  const storeId = String(body.storeId ?? "");
  const description = String(body.description ?? "");
  let categoryId = String(body.categoryId ?? "");

  if ((!categoryId || categoryId === "AUTO") && description.trim()) {
    const categories = await prisma.expenseCategory.findMany({
      where: { active: true },
      select: { id: true, code: true, name: true },
    });
    const vendorName = typeof body.vendorId === "string" && body.vendorId
      ? (await prisma.vendor.findUnique({ where: { id: body.vendorId }, select: { name: true } }))?.name ?? null
      : null;
    const matched = await classifyBillCategoryWithAI({ description, vendorName, categories });
    if (matched) categoryId = matched.id;
  }

  const payable = await createPayable(user, {
    companyId,
    storeId,
    categoryId,
    vendorId: (body.vendorId as string | null) ?? null,
    employeeId: (body.employeeId as string | null) ?? null,
    billingYear: Number(body.billingYear),
    billingMonth: Number(body.billingMonth),
    invoiceNumber: (body.invoiceNumber as string | null) ?? null,
    invoiceDate: body.invoiceDate ? parseDateInput(String(body.invoiceDate)) : null,
    dueDate: parseDateInput(String(body.dueDate)),
    description,
    amountCents: body.amountCents === undefined || body.amountCents === null || body.amountCents === "" ? null : Number(body.amountCents),
    source: (body.source as never) ?? "MANUAL",
    notes: (body.notes as string | null) ?? null,
  });

  const store = await prisma.store.findUnique({
    where: { id: payable.storeId },
    select: { id: true, name: true, addressLine1: true, addressLine2: true, city: true, state: true, postalCode: true, country: true },
  });
  let addressVerification: { verified: boolean; streetNumber: string | null; issues: string[]; formattedAddress: string } | undefined;
  if (store) {
    const classified = await verifyStoreAddressWithAI(store);
    const nextState = classified.state && isUSState(classified.state) ? classified.state : store.state;
    const patch = {
      ...(classified.addressLine1 && classified.addressLine1 !== store.addressLine1 ? { addressLine1: classified.addressLine1 } : {}),
      ...(classified.addressLine2 && !store.addressLine2 ? { addressLine2: classified.addressLine2 } : {}),
      ...(classified.city && !store.city ? { city: classified.city } : {}),
      ...(nextState && !store.state ? { state: nextState } : {}),
      ...(classified.postalCode && !store.postalCode ? { postalCode: classified.postalCode } : {}),
    };
    if (Object.keys(patch).length > 0 && hasPermission(user, PERMISSIONS.STORE_MANAGE)) {
      await prisma.store.update({ where: { id: store.id }, data: patch }).catch(() => undefined);
    }
    addressVerification = {
      verified: classified.verification.verified,
      streetNumber: classified.verification.streetNumber,
      issues: classified.verification.issues,
      formattedAddress: formatStoreAddress({
        addressLine1: patch.addressLine1 ?? store.addressLine1,
        addressLine2: patch.addressLine2 ?? store.addressLine2,
        city: patch.city ?? store.city,
        state: patch.state ?? store.state,
        postalCode: patch.postalCode ?? store.postalCode,
      }),
    };
  }

  return NextResponse.json({ data: { ...payable, addressVerification } }, { status: 201 });
});
