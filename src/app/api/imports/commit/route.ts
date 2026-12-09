import { NextResponse } from "next/server";
import { withApi, requireApiUser, ApiError } from "@/lib/api";
import { fileFromForm, formJson, formString, readForm } from "@/server/upload";
import { parseSpreadsheet } from "@/server/import/tabular";
import { IMPORT_FIELDS, type ImportEntity } from "@/lib/imports";
import { saveImportRows } from "@/server/import/drafts";
import { importSheetRows } from "@/server/services/sheet-import";

export const runtime = "nodejs";
const ENTITIES = new Set<ImportEntity>(["stores", "storeDetails", "employees", "recurring", "payables", "payments", "paymentDetails"]);

export const POST = withApi(async (req) => {
  const user = await requireApiUser();
  const form = await readForm(req, 25);
  const entity = formString(form, "entity") as ImportEntity | null;
  const companyId = formString(form, "companyId");
  if (!entity || !ENTITIES.has(entity)) throw new ApiError(400, "Choose a supported import type", "invalid_import_type");
  if (!companyId) throw new ApiError(400, "companyId is required", "invalid");
  const { fileName, buffer } = await fileFromForm(form, "file", 25);
  const sheetName = formString(form, "sheetName") ?? undefined;
  const table = await parseSpreadsheet(buffer, fileName, IMPORT_FIELDS[entity].flatMap(({ aliases }) => aliases), sheetName, {
    preferredSheet: entity === "stores" ? "Master" : undefined,
    preserveTextHeaders: IMPORT_FIELDS[entity].filter((field) => field.sensitive || ["code", "storeNumber", "postalCode", "phone"].includes(field.key)).flatMap((field) => field.aliases),
  });
  if (table.rows.length > 1_000) throw new ApiError(413, "Sheets are limited to 1,000 rows per upload", "too_many_rows");
  const mapping = formJson<Record<string, number>>(form, "mapping");
  const defaultStoreId = formString(form, "defaultStoreId") ?? undefined;
  if (!mapping) throw new ApiError(400, "Review and confirm the sheet column mapping", "missing_mapping");
  const incompleteColumns = IMPORT_FIELDS[entity].some((field) => field.required && mapping[field.key] === undefined && !(field.key === "store" && defaultStoreId)) ||
    (entity === "stores" && mapping.name === undefined && mapping.addressLine1 === undefined && mapping.code === undefined) ||
    (entity === "employees" && mapping.store === undefined && mapping.state === undefined && mapping.city === undefined && mapping.sourceSheet === undefined && !defaultStoreId);
  if (incompleteColumns) {
    const draft = await saveImportRows(user, companyId, entity, fileName, table.headers, table.rows);
    return NextResponse.json({ data: { fileName, created: 0, updated: 0, skipped: 0, errors: 0, results: [], savedForReview: draft ? table.rows.length : 0 } });
  }
  const result = await importSheetRows(user, { companyId, entity, headers: table.headers, rows: table.rows, mapping, defaultStoreId, enhance: true });
  const pending = result.results.filter((row) => row.needsReview);
  let savedForReview = 0;
  if (pending.length) {
    const saved = await saveImportRows(user, companyId, entity, fileName, table.headers, pending.map((row) => table.rows[row.rowNumber - 2])).catch(() => null);
    savedForReview = saved ? pending.length : 0;
  }
  return NextResponse.json({ data: { fileName, ...result, savedForReview, reviewSaveFailed: pending.length > savedForReview } });
});
