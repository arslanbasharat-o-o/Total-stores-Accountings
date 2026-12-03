import { NextResponse } from "next/server";
import { withApi, requireApiUser, ApiError } from "@/lib/api";
import { fileFromForm, formJson, formString, readForm } from "@/server/upload";
import { parseSpreadsheet } from "@/server/import/tabular";
import { IMPORT_FIELDS, type ImportEntity } from "@/lib/imports";
import { importSheetRows } from "@/server/services/sheet-import";

export const runtime = "nodejs";
const ENTITIES = new Set<ImportEntity>(["stores", "storeDetails", "employees", "recurring", "payables", "payments"]);

export const POST = withApi(async (req) => {
  const user = await requireApiUser();
  const form = await readForm(req, 25);
  const entity = formString(form, "entity") as ImportEntity | null;
  const companyId = formString(form, "companyId");
  if (!entity || !ENTITIES.has(entity)) throw new ApiError(400, "Choose a supported import type", "invalid_import_type");
  if (!companyId) throw new ApiError(400, "companyId is required", "invalid");
  const { fileName, buffer } = await fileFromForm(form, "file", 25);
  const sheetName = formString(form, "sheetName") ?? undefined;
  const table = await parseSpreadsheet(buffer, fileName, IMPORT_FIELDS[entity].flatMap(({ aliases }) => aliases), sheetName);
  const mapping = formJson<Record<string, number>>(form, "mapping");
  const defaultStoreId = formString(form, "defaultStoreId") ?? undefined;
  if (!mapping) throw new ApiError(400, "Review and confirm the sheet column mapping", "missing_mapping");
  const result = await importSheetRows(user, { companyId, entity, headers: table.headers, rows: table.rows, mapping, defaultStoreId });
  return NextResponse.json({ data: { fileName, ...result } });
});
