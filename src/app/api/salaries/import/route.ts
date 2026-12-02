import { NextResponse } from "next/server";
import { withApi, requireApiUser, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { fileFromForm, formJson, formNumber, formString, readForm } from "@/server/upload";
import { parseSpreadsheet } from "@/server/import/tabular";
import { deleteUpload, saveUpload } from "@/server/storage";
import { confirmSalaryImport, previewSalaryImport, salaryPreviewForClient, suggestSalaryMapping } from "@/server/services/salary";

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
  const table = await parseSpreadsheet(buffer, fileName);
  const mapping = formJson<Record<string, number>>(form, "mapping") ?? suggestSalaryMapping(table.headers);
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
  const stored = await saveUpload(buffer, fileName, "salaries");
  let result;
  try {
    result = await confirmSalaryImport(user, {
      companyId,
      periodYear: Math.trunc(year),
      periodMonth: Math.trunc(month),
      fileName,
      storedPath: stored.storedPath,
      fileHash: stored.hash,
      headers: table.headers,
      rows: table.rows,
      mapping,
      preview,
      overrides: formJson(form, "overrides"),
    });
  } catch (error) {
    const referenced = await prisma.salaryImport.count({ where: { storedPath: stored.storedPath } }).catch(() => 1);
    if (referenced === 0) await deleteUpload(stored.storedPath).catch(() => undefined);
    throw error;
  }
  if (result.duplicateFile) await deleteUpload(stored.storedPath).catch(() => undefined);
  return NextResponse.json({ data: { ...result, preview: salaryPreviewForClient(preview) } });
});
