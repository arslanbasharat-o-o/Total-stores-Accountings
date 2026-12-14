import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { withApi, requireApiUser, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { fileFromForm, formJson, formNumber, formString, readForm } from "@/server/upload";
import { prisma } from "@/lib/db";
import { saveImportRows } from "@/server/import/drafts";
import { parseSpreadsheet } from "@/server/import/tabular";
import { confirmSalaryImport, previewSalaryImport, SALARY_HEADER_HINTS, salaryPreviewForClient, suggestSalaryMappingWithAI } from "@/server/services/salary";

export const runtime = "nodejs";

export const POST = withApi(async (req) => {
  const user = await requireApiUser(PERMISSIONS.SALARY_IMPORT);
  const form = await readForm(req);
  const companyId = formString(form, "companyId");
  const year = formNumber(form, "year");
  const month = formNumber(form, "month");
  const periodIndex = formNumber(form, "periodIndex") ?? 1;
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
    periodIndex,
    headers: table.headers,
    rows: table.rows,
    mapping,
  }, { enhance: true });
  const overrides = formJson<Record<string, { employeeId?: string; storeId?: string; netSalaryCents?: number; dueDate?: string }>>(form, "overrides");
  if (preview.validCount === 0 && !Object.keys(overrides ?? {}).length) {
    const draft = await saveImportRows(user, companyId, "salaries", fileName, table.headers, table.rows);
    return NextResponse.json({ data: { created: 0, updated: 0, adjusted: 0, skipped: 0, savedForReview: draft ? table.rows.length : 0, preview: salaryPreviewForClient(preview) } }, { headers: { "Cache-Control": "private, no-store" } });
  }
  const fileHash = createHash("sha256").update(buffer).digest("hex");
  const result = await confirmSalaryImport(user, {
    companyId,
    periodYear: preview.periodYear,
    periodMonth: preview.periodMonth,
    periodIndex: preview.periodIndex,
    fileName,
    storedPath: null,
    fileHash,
    headers: table.headers,
    rows: table.rows,
    mapping,
    preview,
    overrides,
  }, { enhance: true, precomputedPreview: preview });
  const pending = !result.duplicateFile && preview.errorCount
    ? await prisma.salaryImportRow.findMany({ where: { importId: result.importId, valid: false }, select: { rowNumber: true } })
    : [];
  const pendingRows = pending.flatMap(({ rowNumber }) => table.rows[rowNumber - 2] ? [table.rows[rowNumber - 2]] : []);
  const draft = await saveImportRows(user, companyId, "salaries", fileName, table.headers, pendingRows).catch(() => null);
  return NextResponse.json({ data: { ...result, savedForReview: draft ? pendingRows.length : 0, preview: salaryPreviewForClient(preview) } }, { headers: { "Cache-Control": "private, no-store" } });
});
