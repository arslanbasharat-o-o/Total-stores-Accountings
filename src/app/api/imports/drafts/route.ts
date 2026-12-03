import { NextResponse, type NextRequest } from "next/server";
import { ApiError, requireApiUser, withApi } from "@/lib/api";
import { prisma } from "@/lib/db";
import { importDraftScope, readImportDraft, saveImportDraft, type ImportDraftKind } from "@/server/import/drafts";
import { fileFromForm, formString, readForm } from "@/server/upload";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };

function query(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const companyId = searchParams.get("companyId");
  const kind = searchParams.get("kind");
  const id = searchParams.get("id");
  if (!companyId || !kind) throw new ApiError(400, "Choose a workspace and import type", "invalid");
  return { companyId, kind, id };
}

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser();
  const { companyId, kind, id } = query(req);
  if (id) {
    const draft = await readImportDraft(user, companyId, kind, id);
    return new NextResponse(draft.bytes, { headers: {
      ...headers, "Content-Type": "application/octet-stream",
      "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(draft.fileName),
      "X-Content-Type-Options": "nosniff",
    } });
  }
  const data = await prisma.importDraft.findMany({
    where: importDraftScope(user, companyId, kind),
    orderBy: { createdAt: "desc" },
    select: { id: true, fileName: true, createdAt: true },
  });
  return NextResponse.json({ data }, { headers });
});

export const POST = withApi(async (req) => {
  const user = await requireApiUser();
  const form = await readForm(req, 25);
  const companyId = formString(form, "companyId");
  const kind = formString(form, "kind");
  if (!companyId || !kind) throw new ApiError(400, "Choose a workspace and import type", "invalid");
  const file = await fileFromForm(form, "file", 25);
  const data = await saveImportDraft(user, companyId, kind as ImportDraftKind, file.fileName, file.buffer);
  return NextResponse.json({ data }, { headers });
});

export const DELETE = withApi(async (req: NextRequest) => {
  const user = await requireApiUser();
  const { companyId, kind, id } = query(req);
  if (!id) throw new ApiError(400, "Select a saved file", "invalid");
  await prisma.importDraft.deleteMany({ where: { ...importDraftScope(user, companyId, kind), id } });
  return NextResponse.json({ data: { removed: true } }, { headers });
});
