import { NextResponse } from "next/server";
import { withApi, requireApiUser, ApiError } from "@/lib/api";
import { fileFromForm, formString, readForm } from "@/server/upload";
import { parseSpreadsheet } from "@/server/import/tabular";
import { IMPORT_FIELDS, suggestImportMapping, type ImportEntity } from "@/lib/imports";
import { redactSensitiveRows } from "@/server/security/private-fields";
import { hasPermission } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { suggestMissingMappingWithAI } from "@/server/import/ai-mapping";
import { classifyAndVerifyStoreAddressesWithAI } from "@/server/ai/address";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";
const ENTITIES = new Set<ImportEntity>(["stores", "storeDetails", "employees", "recurring", "payables", "payments", "paymentDetails"]);

export const POST = withApi(async (req) => {
  const user = await requireApiUser();
  const form = await readForm(req, 25);
  const entity = formString(form, "entity") as ImportEntity | null;
  if (!entity || !ENTITIES.has(entity)) throw new ApiError(400, "Choose a supported import type", "invalid_import_type");
  if (entity === "paymentDetails" && !hasPermission(user, PERMISSIONS.STORE_DETAILS_MANAGE)) throw new ApiError(403, "You do not have permission to import store payment details", "forbidden");
  const { fileName, buffer } = await fileFromForm(form, "file", 25);
  const sheetName = formString(form, "sheetName") ?? undefined;
  const table = await parseSpreadsheet(buffer, fileName, IMPORT_FIELDS[entity].flatMap(({ aliases }) => aliases), sheetName, {
    preferredSheet: entity === "stores" ? "Master" : undefined,
    preserveTextHeaders: IMPORT_FIELDS[entity].filter((field) => field.sensitive || ["code", "storeNumber", "postalCode", "phone"].includes(field.key)).flatMap((field) => field.aliases),
  });
  if (table.rows.length > 1_000) throw new ApiError(413, "Sheets are limited to 1,000 rows per upload", "too_many_rows");
  const fields = IMPORT_FIELDS[entity];
  const canImportPrivateStoreDetails = hasPermission(user, PERMISSIONS.STORE_DETAILS_MANAGE);
  const mappingFields = entity === "stores" && !canImportPrivateStoreDetails
    ? fields.filter((field) => !field.sensitive && field.key !== "rentAmount")
    : fields;
  const allowedKeys = new Set(mappingFields.map((field) => field.key));
  const deterministicMapping = Object.fromEntries(Object.entries(suggestImportMapping(entity, table.headers)).filter(([key]) => allowedKeys.has(key)));
  const candidates = entity === "stores" ? mappingFields.filter((field) => ["name", "code", "addressLine1", "state"].includes(field.key)) : mappingFields;
  const suggested = await suggestMissingMappingWithAI(table.headers, candidates, deterministicMapping);
  const safeIndexes = new Set(mappingFields.filter((field) => !field.sensitive).map((field) => deterministicMapping[field.key]));
  const redacted = redactSensitiveRows(table.headers, table.rows, "Protected",
    fields.filter((field) => field.sensitive).flatMap((field) => [field.label, ...field.aliases, table.headers[suggested.mapping[field.key]]].filter(Boolean)),
  );
  const companyId = formString(form, "companyId") ?? user.companyIds[0] ?? "";
  let addressSummary: { total: number; verified: number; needsReview: number; sampleIssues: string[] } | undefined;
  const cellText = (value: unknown) => value === null || value === undefined ? "" : String(value).trim();

  if (entity === "stores" && (suggested.mapping.addressLine1 !== undefined || suggested.mapping.name !== undefined)) {
    const inputs = table.rows
      .filter((row) => row.some((cell) => cellText(cell)))
      .map((row) => ({
        name: suggested.mapping.name !== undefined ? cellText(row[suggested.mapping.name]) : "",
        rawAddress: suggested.mapping.addressLine1 !== undefined ? cellText(row[suggested.mapping.addressLine1]) : "",
        city: suggested.mapping.city !== undefined ? cellText(row[suggested.mapping.city]) : "",
        state: suggested.mapping.state !== undefined ? cellText(row[suggested.mapping.state]) : "",
        postalCode: suggested.mapping.postalCode !== undefined ? cellText(row[suggested.mapping.postalCode]) : "",
      }));
    if (inputs.length > 0) {
      const classified = await classifyAndVerifyStoreAddressesWithAI(inputs);
      const verified = classified.filter((entry) => entry.verification.verified).length;
      const sampleIssues = classified
        .filter((entry) => !entry.verification.verified)
        .slice(0, 3)
        .map((entry) => `${entry.name || entry.addressLine1 || "Row"}: missing ${entry.verification.issues.join(", ")}`);
      addressSummary = {
        total: classified.length,
        verified,
        needsReview: classified.length - verified,
        sampleIssues,
      };
    }
  } else if (entity === "payables" && companyId && suggested.mapping.store !== undefined) {
    const storeColumn = suggested.mapping.store;
    const referenced = new Set(
      table.rows.map((row) => cellText(row[storeColumn]).toLowerCase()).filter(Boolean),
    );
    const companyStores = await prisma.store.findMany({
      where: { companyId },
      select: { id: true, name: true, code: true, addressLine1: true, addressLine2: true, city: true, state: true, postalCode: true },
    });
    const matched = companyStores.filter((store) =>
      referenced.has(store.name.toLowerCase()) ||
      referenced.has(store.code.toLowerCase()) ||
      (store.addressLine1 && referenced.has(store.addressLine1.toLowerCase())),
    );
    if (matched.length > 0) {
      const classified = await classifyAndVerifyStoreAddressesWithAI(matched);
      const verified = classified.filter((entry) => entry.verification.verified).length;
      const sampleIssues = classified
        .filter((entry) => !entry.verification.verified)
        .slice(0, 3)
        .map((entry) => `${entry.name}: missing ${entry.verification.issues.join(", ")}`);
      addressSummary = {
        total: classified.length,
        verified,
        needsReview: classified.length - verified,
        sampleIssues,
      };
    }
  }

  return NextResponse.json({
    data: {
      fileName,
      headers: table.headers,
      rows: entity === "stores" || entity === "paymentDetails" ? redacted.map((row) => row.map((value, index) => safeIndexes.has(index) ? value : value ? "Protected" : value)) : redacted,
      mapping: suggested.mapping,
      aiSuggestedFields: suggested.suggestedCount,
      addressSummary,
      sheetName: table.sheetName,
      sheetNames: table.sheetNames,
    },
  }, { headers: { "Cache-Control": "private, no-store" } });
});
