import { NextResponse, type NextRequest } from "next/server";
import { ApiError, readJson, requireApiUser, withApi } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { createEmployeeBankVerification } from "@/server/services/employee-verification";

export const runtime = "nodejs";

export const POST = withApi<{ params: Promise<{ id: string }> }>(async (req: NextRequest, context) => {
  const user = await requireApiUser(PERMISSIONS.EMPLOYEE_SENSITIVE_MANAGE);
  const { id } = await context.params;
  const body = await readJson<Record<string, unknown>>(req);
  if (body.sentAmountCents === undefined) throw new ApiError(400, "Enter the microdeposit amount sent", "invalid_deposit_amount");
  const link = await createEmployeeBankVerification(user, id, body.sentAmountCents);
  const base = process.env.APP_URL ?? req.nextUrl.origin;
  return NextResponse.json({ data: { ...link, url: new URL(`/employee-bank-verification/${link.token}`, base).toString() } }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
});
