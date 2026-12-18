import { NextResponse, type NextRequest } from "next/server";
import { withApi } from "@/lib/api";
import { fileFromForm, formString, readForm } from "@/server/upload";
import { addCashReceipt } from "@/server/services/cash";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withApi<{ params: Promise<{ token: string; id: string }>  }>(async (req: NextRequest, context) => {
  const user = { token: (await context.params).token };
  const { id } = await context.params;
  const form = await readForm(req, 10);
  const file = await fileFromForm(form, "file", 10);
  const label = formString(form, "label");
  const amount = formString(form, "amount");
  const receipt = await addCashReceipt(user, id, file, { label, amount });
  return NextResponse.json({ data: receipt }, { status: 201 });
});
