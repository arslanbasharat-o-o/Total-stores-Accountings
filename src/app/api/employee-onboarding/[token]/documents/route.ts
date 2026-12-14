import { NextResponse, type NextRequest } from "next/server";
import { withApi, ApiError } from "@/lib/api";
import { fileFromForm, formString, readForm } from "@/server/upload";
import { uploadEmployeeProfileDocument } from "@/server/services/employee-documents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withApi<{ params: Promise<{ token: string }> }>(async (req: NextRequest, ctx) => {
  const { token } = await ctx.params;
  const form = await readForm(req, 10);
  const fileValue = form.get("file");
  if (!(fileValue instanceof File)) throw new ApiError(400, "Choose a document to upload", "invalid_upload");
  const file = await fileFromForm(form, "file", 10);
  const document = await uploadEmployeeProfileDocument(token, {
    fileName: file.fileName,
    mimeType: fileValue.type,
    buffer: file.buffer,
    type: formString(form, "type"),
  });
  return NextResponse.json({ data: document }, { status: 201, headers: { "Cache-Control": "no-store, private" } });
});
