import { NextResponse, type NextRequest } from "next/server";
import { ApiError, requireApiUser, withApi } from "@/lib/api";
import { fileFromForm, formJson, formString, readForm } from "@/server/upload";
import { commitCashPosImport, previewCashPosImport } from "@/server/services/cashPosImport";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser();
  const form = await readForm(req, 25);
  const companyId = formString(form, "companyId")?.trim();
  if (!companyId) throw new ApiError(400, "Choose a workspace before importing POS cash sheets", "invalid");
  const mode = formString(form, "mode") === "commit" ? "commit" : "preview";
  const rawMappings = formJson<Record<string, string>>(form, "storeMappings") ?? {};
  const manualMappings = Object.fromEntries(
    Object.entries(rawMappings).filter(([, v]) => typeof v === "string" && v.trim().length > 0),
  );

  const { fileName, buffer } = await fileFromForm(form, "file", 25);
  const data =
    mode === "commit"
      ? await commitCashPosImport(user, companyId, buffer, fileName, manualMappings)
      : await previewCashPosImport(user, companyId, buffer, fileName, manualMappings);

  return NextResponse.json({ data });
});
