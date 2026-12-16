import { NextResponse } from "next/server";
import { withApi, requireApiUser, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { resolveDateBounds } from "@/lib/dates";
import { prisma } from "@/lib/db";
import { getNumberSetting } from "@/lib/settings";
import { fileFromForm, formJson, formNumber, formString, readForm } from "@/server/upload";
import { saveImportRows } from "@/server/import/drafts";
import { readStatementUpload } from "@/server/import/statement-upload";
import { deleteUpload, saveUpload } from "@/server/storage";
import { assertStatementUploadAccount, importStatement, previewStatement, suggestStatementMapping } from "@/server/services/statements";
import { uploadSha256 } from "@/server/ai/statement-preview-token";

import { importCombinedStatement } from "@/server/services/combined-statements";
import { identifyStatementAccount, saveUnidentifiedStatement, assertStatementCompany } from "@/server/services/statement-account";

export const runtime = "nodejs";

export const POST = withApi(async (req) => {
  const user = await requireApiUser(PERMISSIONS.STATEMENT_UPLOAD);
  const maxMb = await getNumberSetting("statements.maxUploadMb");
  const form = await readForm(req, maxMb);
  let bankAccountId = formString(form, "bankAccountId");
  const periodStartRaw = formString(form, "periodStart");
  const periodEndRaw = formString(form, "periodEnd");
  if (!periodStartRaw || !periodEndRaw) {
    throw new ApiError(400, "Period start and end are required", "invalid");
  }
  const notes = formString(form, "notes")?.trim() || null;
  if (notes && notes.length > 2000) throw new ApiError(400, "Notes must be at most 2,000 characters", "invalid");
  const { from: periodStart, to: periodEnd } = resolveDateBounds(periodStartRaw, periodEndRaw);
  if (!periodStart || !periodEnd || periodEnd < periodStart) {
    throw new ApiError(400, "Invalid statement period", "invalid_period");
  }
  const { fileName, buffer } = await fileFromForm(form, "file", maxMb);
  const fileHash = uploadSha256(buffer);
  if (!bankAccountId) {
    const companyId = assertStatementCompany(formString(form, "companyId"));
    const combined = await importCombinedStatement(user, { companyId, buffer, fileName, periodStart, periodEnd, notes });
    if (combined) return NextResponse.json({ data: combined });
    const identified = await identifyStatementAccount(user, companyId, buffer, fileName);
    if (!identified) {
      const stored = await saveUpload(buffer, fileName, "statements");
      try {
        const result = await saveUnidentifiedStatement(user, { companyId, periodStart, periodEnd, fileName, storedPath: stored.storedPath, fileHash, notes });
        if (result.duplicateFile) await deleteUpload(stored.storedPath).catch(() => undefined);
        return NextResponse.json({ data: result });
      } catch (error) { await deleteUpload(stored.storedPath).catch(() => undefined); throw error; }
    }
    bankAccountId = identified.id;
  }
  const bankAccount = await assertStatementUploadAccount(user, bankAccountId);

  const table = await readStatementUpload({
    user, bankAccountId, buffer, fileName,
    suppliedMapping: formJson<Record<string, number>>(form, "mapping"),
    token: formString(form, "aiPreviewToken"),
    openingBalanceCents: formNumber(form, "openingBalanceCents"),
    closingBalanceCents: formNumber(form, "closingBalanceCents"),
  });
  const aiAssisted = table.aiAssisted;
  const mapping = formJson<Record<string, number>>(form, "mapping") ?? suggestStatementMapping(table.headers);
  if (mapping.date === undefined || mapping.description === undefined || (mapping.debit === undefined && mapping.credit === undefined && mapping.amount === undefined)) {
    throw new ApiError(422, "Transactions could not be read from this file. Upload a readable bank statement or a CSV or Excel export.", "unreadable_statement");
  }
  const preview = await previewStatement(user, {
    bankAccountId,
    headers: table.headers,
    rows: table.rows,
    mapping,
    openingBalanceCents: table.openingBalanceCents,
    closingBalanceCents: table.closingBalanceCents,
  });
  preview.aiAssisted = aiAssisted;
  if (aiAssisted) {
    preview.warnings.unshift("Statement details were extracted automatically.");
  }
  if (!preview.rows.length) throw new ApiError(422, "No transactions were found in this statement", "empty_statement");
  const pendingRows = preview.rows.filter((row) => row.errors.length).flatMap((row) => table.rows[row.index] ? [table.rows[row.index]] : []);
  if (!preview.validCount) {
    const draft = await saveImportRows(user, bankAccount.companyId, "statements", fileName, table.headers, table.rows);
    return NextResponse.json({ data: { imported: 0, skippedDuplicates: 0, duplicateFile: false, status: "Needs review", savedForReview: draft ? table.rows.length : 0, preview } });
  }
  const stored = await saveUpload(buffer, fileName, "statements");
  let result;
  try {
    result = await importStatement(user, {
      bankAccountId,
      periodStart,
      periodEnd,
      openingBalanceCents: table.openingBalanceCents,
      closingBalanceCents: table.closingBalanceCents,
      fileName,
      storedPath: stored.storedPath,
      fileHash,
      preview,
      notes,
    });
  } catch (error) {
    const referenced = await prisma.bankStatement.count({ where: { storedPath: stored.storedPath } }).catch(() => 1);
    if (referenced === 0) await deleteUpload(stored.storedPath).catch(() => undefined);
    throw error;
  }
  const draft = !result.duplicateFile
    ? await saveImportRows(user, bankAccount.companyId, "statements", fileName, table.headers, pendingRows).catch(() => null)
    : null;
  if (result.duplicateFile) await deleteUpload(stored.storedPath).catch(() => undefined);
  return NextResponse.json({ data: { ...result, savedForReview: draft ? pendingRows.length : 0, aiAssisted } });
});
