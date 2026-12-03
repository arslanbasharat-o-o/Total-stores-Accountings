import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { withApi, requireApiUser, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { fileFromForm, formJson, formNumber, formString, readForm } from "@/server/upload";
import { parseSpreadsheet } from "@/server/import/tabular";
import { confirmSalaryImport, previewSalaryImport, SALARY_HEADER_HINTS, salaryPreviewForClient, suggestSalaryMappingWithAI } from "@/server/services/salary";

export const runtime = "nodejs";

export const POST = withApi(async (req) => {
  const user = await requireApiUser(PERMISSIONS.SALARY_IMPORT);
  const form = await readForm(req);
  const companyId = formString(form, "companyId");
  const year = formNumber(form, "year");
  const month = formNumber(form, "month");
  if (!companyId || !year || !month) {
    throw new ApiError(400, "companyId, year and month are required", "invalid");
  }
  const { fileName, buffer } = await fileFromForm(form);
  const sheetName = formString(form, "sheetName") ?? undefined;
  const table = await parseSpreadsheet(buffer, fileName, SALARY_HEADER_HINTS, sheetName);
  const mapping = formJson<Record<string, number>>(form, "mapping") ?? (await suggestSalaryMappingWithAI(table.headers)).mapping;
  const preview = await previewSalaryImport(user, {
    companyId,
    periodYear: Math.trunc(year),
    periodMonth: Math.trunc(month),
    headers: table.headers,
    rows: table.rows,
    mapping,
  });
  if (preview.validCount === 0) {
    throw new ApiError(400, "No valid salary rows were found in this file", "no_valid_rows", { preview: salaryPreviewForClient(preview) });
  }
  const fileHash = createHash("sha256").update(buffer).digest("hex");
  const result = await confirmSalaryImport(user, {
    companyId,
    periodYear: Math.trunc(year),
    periodMonth: Math.trunc(month),
    fileName,
    storedPath: null,
    fileHash,
    headers: table.headers,
    rows: table.rows,
    mapping,
    preview,
    overrides: formJson(form, "overrides"),
  });
  return NextResponse.json({ data: { ...result, preview: salaryPreviewForClient(preview) } }, { headers: { "Cache-Control": "private, no-store" } });
});
