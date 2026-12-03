import { NextResponse } from "next/server";
import { withApi, requireApiUser, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { fileFromForm, formJson, formNumber, formString, readForm } from "@/server/upload";
import { parseSpreadsheet } from "@/server/import/tabular";
import { assertStatementUploadAccount, previewStatement, STATEMENT_HEADER_HINTS, suggestStatementMapping } from "@/server/services/statements";
import { getNumberSetting } from "@/lib/settings";
import { openAIIsConfigured } from "@/server/ai/openai";
import { extractStatementWithOpenAI } from "@/server/ai/statement-extraction";
import { signStatementPreview, uploadSha256, verifyStatementPreview } from "@/server/ai/statement-preview-token";

export const runtime = "nodejs";

const REQUIRED_FIELDS = ["date", "description"];
const OPENAI_SPREADSHEET_ROW_LIMIT = 1_000;
const hasRequiredMapping = (mapping: Record<string, number>) =>
  REQUIRED_FIELDS.every((field) => mapping[field] !== undefined) &&
  (mapping.debit !== undefined || mapping.credit !== undefined || mapping.amount !== undefined);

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
  const fileHash = uploadSha256(buffer);
  const suppliedMapping = formJson<Record<string, number>>(form, "mapping");
  const token = formString(form, "aiPreviewToken");
  let headers: string[];
  let rows: unknown[][];
  let aiAssisted = false;
  let aiPreviewToken: string | undefined;
  let aiNotice: string | undefined;
  let openingBalanceCents = formNumber(form, "openingBalanceCents") ?? null;
  let closingBalanceCents = formNumber(form, "closingBalanceCents") ?? null;
  let parseError: unknown;

  if (token) {
    const table = verifyStatementPreview({ token, userId: user.id, bankAccountId, fileHash });
    headers = table.headers;
    rows = table.rows;
    aiAssisted = true;
    aiPreviewToken = token;
  } else {
    try {
      const table = await parseSpreadsheet(buffer, fileName, STATEMENT_HEADER_HINTS);
      headers = table.headers;
      rows = table.rows;
    } catch (error) {
      parseError = error;
      headers = [];
      rows = [];
    }

    const localMapping = suppliedMapping ?? suggestStatementMapping(headers);
    const shouldTryAi = !suppliedMapping && (!headers.length || rows.length === 0 || !hasRequiredMapping(localMapping));
    const extension = fileName.toLowerCase().split(".").pop();
    const canTryAi = extension === "pdf" ||
      (!parseError && (extension === "csv" || extension === "xlsx") && rows.length <= OPENAI_SPREADSHEET_ROW_LIMIT);
    if (shouldTryAi && canTryAi) {
      if (await openAIIsConfigured()) {
        try {
          const extracted = await extractStatementWithOpenAI(buffer, fileName);
          headers = extracted.headers;
          rows = extracted.rows;
          openingBalanceCents ??= extracted.openingBalanceCents;
          closingBalanceCents ??= extracted.closingBalanceCents;
          aiAssisted = true;
          aiPreviewToken = signStatementPreview({
            userId: user.id,
            bankAccountId,
            fileHash,
            table: { headers, rows },
          });
        } catch (error) {
          if (!headers.length) throw error;
          aiNotice = rows.length
            ? "The file could not be read automatically. You can still match its columns manually."
            : "Transactions could not be read automatically. Try a clearer statement or a CSV or Excel export.";
        }
      } else if (!headers.length) {
        const message = fileName.toLowerCase().endsWith(".pdf")
          ? "This PDF has no readable table text. Enable scanned document processing in Settings, or upload a CSV or Excel statement."
          : parseError instanceof Error ? parseError.message : "Could not read this statement file.";
        throw new ApiError(422, message, "unreadable_statement");
      } else {
        aiNotice = "For scanned PDFs or unfamiliar layouts, enable document processing in Settings or use a CSV or Excel export.";
      }
    } else if (shouldTryAi && rows.length > OPENAI_SPREADSHEET_ROW_LIMIT) {
      aiNotice = "AI reading is limited to 1,000 spreadsheet rows. Map the columns manually or upload a smaller file.";
    } else if (!headers.length) {
      const message = parseError instanceof Error ? parseError.message : "Could not read this statement file.";
      throw new ApiError(422, message, "unreadable_statement");
    }
  }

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
