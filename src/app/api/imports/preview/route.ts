import { NextResponse } from "next/server";
import { withApi, requireApiUser, ApiError } from "@/lib/api";
import { fileFromForm, formString, readForm } from "@/server/upload";
import { parseSpreadsheet } from "@/server/import/tabular";
import { IMPORT_FIELDS, suggestImportMapping, type ImportEntity } from "@/lib/imports";

export const runtime = "nodejs";
const ENTITIES = new Set<ImportEntity>(["stores", "employees", "recurring", "payables", "payments"]);

export const POST = withApi(async (req) => {
  await requireApiUser();
  const form = await readForm(req, 25);
  const entity = formString(form, "entity") as ImportEntity | null;
  if (!entity || !ENTITIES.has(entity)) throw new ApiError(400, "Choose a supported import type", "invalid_import_type");
  const { fileName, buffer } = await fileFromForm(form, "file", 25);
  const table = await parseSpreadsheet(buffer, fileName, IMPORT_FIELDS[entity].flatMap(({ aliases }) => aliases));
  if (table.rows.length > 1_000) throw new ApiError(413, "Sheets are limited to 1,000 rows per upload", "too_many_rows");
  return NextResponse.json({ data: { fileName, headers: table.headers, rows: table.rows, mapping: suggestImportMapping(entity, table.headers) } });
});
