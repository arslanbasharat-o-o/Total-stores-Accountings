import { NextResponse } from "next/server";
import { withApi, requireApiUser, ApiError } from "@/lib/api";
import { fileFromForm, formString, readForm } from "@/server/upload";
import { parseSpreadsheet } from "@/server/import/tabular";
import { IMPORT_FIELDS, suggestImportMapping, type ImportEntity } from "@/lib/imports";
import { redactSensitiveRows } from "@/server/security/private-fields";
import { suggestMissingMappingWithAI } from "@/server/import/ai-mapping";

export const runtime = "nodejs";
const ENTITIES = new Set<ImportEntity>(["stores", "storeDetails", "employees", "recurring", "payables", "payments"]);

export const POST = withApi(async (req) => {
  await requireApiUser();
  const form = await readForm(req, 25);
  const entity = formString(form, "entity") as ImportEntity | null;
  if (!entity || !ENTITIES.has(entity)) throw new ApiError(400, "Choose a supported import type", "invalid_import_type");
  const { fileName, buffer } = await fileFromForm(form, "file", 25);
  const sheetName = formString(form, "sheetName") ?? undefined;
  const table = await parseSpreadsheet(buffer, fileName, IMPORT_FIELDS[entity].flatMap(({ aliases }) => aliases), sheetName);
  if (table.rows.length > 1_000) throw new ApiError(413, "Sheets are limited to 1,000 rows per upload", "too_many_rows");
  const deterministicMapping = suggestImportMapping(entity, table.headers);
  const suggested = await suggestMissingMappingWithAI(table.headers, IMPORT_FIELDS[entity], deterministicMapping);
  return NextResponse.json({
    data: {
      fileName,
      headers: table.headers,
      rows: redactSensitiveRows(
        table.headers,
        table.rows,
        "Protected",
        IMPORT_FIELDS[entity].filter((field) => field.sensitive).flatMap((field) => [field.label, ...field.aliases]),
      ),
      mapping: suggested.mapping,
      aiSuggestedFields: suggested.suggestedCount,
      sheetName: table.sheetName,
      sheetNames: table.sheetNames,
    },
  }, { headers: { "Cache-Control": "private, no-store" } });
});
