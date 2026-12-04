import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, ApiError } from "@/lib/api";
import { buildImportTemplate } from "@/server/import/templates";
import { IMPORT_FIELDS, type ImportEntity } from "@/lib/imports";

export const runtime = "nodejs";
const ENTITIES = new Set<ImportEntity>(["stores", "employees", "recurring", "payables", "payments", "paymentDetails"]);

export const GET = withApi(async (req: NextRequest) => {
  await requireApiUser();
  const entity = new URL(req.url).searchParams.get("entity") as ImportEntity | null;
  if (!entity || !ENTITIES.has(entity) || !IMPORT_FIELDS[entity]) {
    throw new ApiError(400, "Choose a supported import type.", "invalid_import_type");
  }

  const file = await buildImportTemplate(entity);
  return new NextResponse(file as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${entity}-import-template.xlsx"`,
      "Cache-Control": "private, no-store",
    },
  });
});
