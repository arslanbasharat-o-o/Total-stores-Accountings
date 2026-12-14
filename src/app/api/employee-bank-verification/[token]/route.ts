import { NextResponse, type NextRequest } from "next/server";
import { withApi, readJson, ApiError } from "@/lib/api";
import { getEmployeeBankVerificationLink, submitEmployeeBankVerification } from "@/server/services/employee-verification";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const privateHeaders = { "Cache-Control": "no-store, private" };

type Ctx = { params: Promise<{ token: string }> };

export const GET = withApi<Ctx>(async (_req, ctx) => {
  const { token } = await ctx.params;
  return NextResponse.json({ data: await getEmployeeBankVerificationLink(token) }, { headers: privateHeaders });
});

export const POST = withApi<Ctx>(async (req: NextRequest, ctx) => {
  const { token } = await ctx.params;
  const body = await readJson<Record<string, unknown>>(req);
  if (body.amountCents === undefined) throw new ApiError(400, "Enter the deposit amount shown by your bank", "invalid_deposit_amount");
  return NextResponse.json({ data: await submitEmployeeBankVerification(token, body.amountCents) }, { headers: privateHeaders });
});
