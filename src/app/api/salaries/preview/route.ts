import { NextResponse } from "next/server";
import { withApi, requireApiUser, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { fileFromForm, formNumber, formString, readForm } from "@/server/upload";
import { parseSpreadsheet } from "@/server/import/tabular";
import { previewSalaryImport, SALARY_HEADER_HINTS, salaryPreviewForClient, suggestSalaryMappingWithAI } from "@/server/services/salary";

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
  const suggested = await suggestSalaryMappingWithAI(table.headers);
  const mapping = suggested.mapping;
  const preview = await previewSalaryImport(user, {
    companyId,
    periodYear: Math.trunc(year),
    periodMonth: Math.trunc(month),
    periodIndex,
    headers: table.headers,
    rows: table.rows,
    mapping,
  }, { enhance: true });
  return NextResponse.json({ data: { fileName, headers: table.headers, mapping, aiSuggestedFields: suggested.suggestedCount, sheetName: table.sheetName, sheetNames: table.sheetNames, preview: salaryPreviewForClient(preview) } }, { headers: { "Cache-Control": "private, no-store" } });
});
