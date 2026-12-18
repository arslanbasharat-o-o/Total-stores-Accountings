import { NextResponse, type NextRequest } from "next/server";
import { withApi } from "@/lib/api";
import { getCashReceiptFile, removeCashReceipt } from "@/server/services/cash";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withApi<{ params: Promise<{ token: string; id: string; receiptId: string }> }>(async (req: NextRequest, context) => {
  const user = { token: (await context.params).token };
  const { id, receiptId } = await context.params;
  const { receipt, bytes } = await getCashReceiptFile(user, id, receiptId);
  const inline = req.nextUrl.searchParams.get("inline") === "1";
  const encodedName = encodeURIComponent(receipt.fileName).replace(/['()*]/g, (letter) => `%${letter.charCodeAt(0).toString(16)}`);
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": inline ? receipt.mimeType : "application/octet-stream",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodedName}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
});

export const DELETE = withApi<{ params: Promise<{ token: string; id: string; receiptId: string }> }>(async (_req: NextRequest, context) => {
  const user = { token: (await context.params).token };
  const { id, receiptId } = await context.params;
  const deleted = await removeCashReceipt(user, id, receiptId);
  return NextResponse.json({ data: deleted });
});
