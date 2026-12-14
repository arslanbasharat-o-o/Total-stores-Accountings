import { NextResponse } from "next/server";
import { withApi, requireApiUser } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { readEmployeeDocument } from "@/server/services/employee-documents";

export const runtime = "nodejs";

export const GET = withApi<{ params: Promise<{ id: string; documentId: string }> }>(async (_req, context) => {
  const user = await requireApiUser(PERMISSIONS.EMPLOYEE_VIEW);
  const { id, documentId } = await context.params;
  const document = await readEmployeeDocument(user, id, documentId);
  const encodedName = encodeURIComponent(document.fileName).replace(/['()*]/g, (letter) => `%${letter.charCodeAt(0).toString(16)}`);
  return new NextResponse(new Uint8Array(document.buffer), {
    headers: {
      "Content-Type": document.mimeType,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodedName}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
});
