import { NextResponse, type NextRequest } from "next/server";
import { ApiError, withApi, requireApiUser, readJson } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { PAYMENT_DETAIL_FIELDS } from "@/lib/imports";
import { getStoreBusinessDetails, mergeStoreBusinessDetails, type StoreBusinessDetails } from "@/server/services/store-business-profile";

type Context = { params: Promise<{ id: string }> };
const fields = PAYMENT_DETAIL_FIELDS.filter(({ key }) => key !== "storeAddress").map(({ key }) => key as keyof StoreBusinessDetails);
const headers = { "Cache-Control": "private, no-store" };

const paymentFields = (details: StoreBusinessDetails) => Object.fromEntries(fields.map((key) => [key, details[key]]));

export const GET = withApi<Context>(async (_req, context) => {
  const user = await requireApiUser(PERMISSIONS.STORE_DETAILS_MANAGE);
  const { id } = await context.params;
  return NextResponse.json({ data: paymentFields(await getStoreBusinessDetails(user, id)) }, { headers });
});

export const PATCH = withApi<Context>(async (req: NextRequest, context) => {
  const user = await requireApiUser(PERMISSIONS.STORE_DETAILS_MANAGE);
  const { id } = await context.params;
  const body = await readJson<Record<string, unknown>>(req);
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => !fields.includes(key as keyof StoreBusinessDetails))) {
    throw new ApiError(400, "Enter valid store payment details", "invalid_payment_details");
  }
  const updated = await mergeStoreBusinessDetails(user, id, body, {
    registerOperatingAccount: typeof body.operatingBankAccount === "string" && Boolean(body.operatingBankAccount.trim()),
  });
  return NextResponse.json({ data: paymentFields(updated) }, { headers });
});
