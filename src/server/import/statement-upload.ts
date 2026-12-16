import { ApiError } from "@/lib/errors";
import type { AuthUser } from "@/lib/auth/access";
import { parseSpreadsheet } from "@/server/import/tabular";
import { STATEMENT_HEADER_HINTS, suggestStatementMapping } from "@/server/services/statements";
import { openAIIsConfigured } from "@/server/ai/openai";
import { extractStatementWithOpenAI } from "@/server/ai/statement-extraction";
import { signStatementPreview, uploadSha256, verifyStatementPreview } from "@/server/ai/statement-preview-token";

const REQUIRED_FIELDS = ["date", "description"];
const OPENAI_SPREADSHEET_ROW_LIMIT = 1_000;
const hasRequiredMapping = (mapping: Record<string, number>) =>
  REQUIRED_FIELDS.every((field) => mapping[field] !== undefined) &&
  (mapping.debit !== undefined || mapping.credit !== undefined || mapping.amount !== undefined);

export async function readStatementUpload(input: {
  user: AuthUser; bankAccountId: string; buffer: Buffer; fileName: string;
  suppliedMapping?: Record<string, number>; token?: string;
  openingBalanceCents?: number | null; closingBalanceCents?: number | null;
}) {
  const { user, bankAccountId, buffer, fileName, suppliedMapping, token } = input;
  const fileHash = uploadSha256(buffer);
  let headers: string[];
  let rows: unknown[][];
  let aiAssisted = false;
  let aiPreviewToken: string | undefined;
  let aiNotice: string | undefined;
  let openingBalanceCents = input.openingBalanceCents ?? null;
  let closingBalanceCents = input.closingBalanceCents ?? null;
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

  return { headers, rows, aiAssisted, aiPreviewToken, aiNotice, openingBalanceCents, closingBalanceCents };
}
