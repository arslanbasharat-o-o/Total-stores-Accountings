import { NextResponse } from "next/server";
import { withApi, requireApiUser, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { fileFromForm, formJson, formNumber, formString, readForm } from "@/server/upload";
import { readStatementUpload } from "@/server/import/statement-upload";
import { assertStatementUploadAccount, previewStatement, suggestStatementMapping } from "@/server/services/statements";
import { getNumberSetting } from "@/lib/settings";

export const runtime = "nodejs";

const REQUIRED_FIELDS = ["date", "description"];
const emptyPreview = (mapping: Record<string, number>) => ({
  rows: [], validCount: 0, errorCount: 0, duplicateCount: 0,
  totalDebitsCents: 0, totalCreditsCents: 0, balanceMismatchCents: null,
  warnings: [], mapping,
});

export const POST = withApi(async (req) => {
  const user = await requireApiUser(PERMISSIONS.STATEMENT_UPLOAD);
  const maxMb = await getNumberSetting("statements.maxUploadMb");
  const form = await readForm(req, maxMb);
  const bankAccountId = formString(form, "bankAccountId");
  if (!bankAccountId) throw new ApiError(400, "bankAccountId is required", "invalid");
  // Check access before sending any user file to an external model.
  await assertStatementUploadAccount(user, bankAccountId);
  const { fileName, buffer } = await fileFromForm(form, "file", maxMb);
  const { headers, rows, aiAssisted, aiPreviewToken, aiNotice, openingBalanceCents, closingBalanceCents } = await readStatementUpload({
    user, bankAccountId, buffer, fileName,
    suppliedMapping: formJson<Record<string, number>>(form, "mapping"),
    token: formString(form, "aiPreviewToken"),
    openingBalanceCents: formNumber(form, "openingBalanceCents"),
    closingBalanceCents: formNumber(form, "closingBalanceCents"),
  });
  const suppliedMapping = formJson<Record<string, number>>(form, "mapping");

  const mapping = suppliedMapping ?? suggestStatementMapping(headers);
  const missingRequired = REQUIRED_FIELDS.filter((field) => mapping[field] === undefined);
  if (mapping.debit === undefined && mapping.credit === undefined && mapping.amount === undefined) missingRequired.push("amount");
  if (missingRequired.length) {
    return NextResponse.json({ data: {
      fileName,
      headers,
      sampleRows: rows.slice(0, 5),
      mapping,
      mappingError: `Choose a column for ${missingRequired.join(", ")} to preview this statement.`,
      aiAssisted,
      aiPreviewToken,
      aiNotice,
      openingBalanceCents,
      closingBalanceCents,
      preview: emptyPreview(mapping),
    } });
  }

  const preview = await previewStatement(user, {
    bankAccountId,
    headers,
    rows,
    mapping,
    openingBalanceCents,
    closingBalanceCents,
  });
  preview.aiAssisted = aiAssisted;
  if (aiAssisted) {
    preview.warnings.unshift("The statement details were extracted automatically. Check dates, amounts, and debit or credit direction against the original before importing.");
  }
  if (aiNotice) preview.warnings.unshift(aiNotice);
  return NextResponse.json({ data: {
    fileName,
    headers,
    sampleRows: rows.slice(0, 5),
    mapping,
    aiAssisted,
    aiPreviewToken,
    aiNotice,
    openingBalanceCents,
    closingBalanceCents,
    preview,
  } });
});
