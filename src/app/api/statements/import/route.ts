import { NextResponse } from "next/server";
import { withApi, requireApiUser, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { resolveDateBounds } from "@/lib/dates";
import { hasPermission } from "@/lib/auth/access";
import { prisma } from "@/lib/db";
import { getNumberSetting } from "@/lib/settings";
import { fileFromForm, formJson, formNumber, formString, readForm } from "@/server/upload";
import { saveImportRows } from "@/server/import/drafts";
import { parseSpreadsheet } from "@/server/import/tabular";
import { deleteUpload, saveUpload } from "@/server/storage";
import { assertStatementUploadAccount, importStatement, previewStatement, STATEMENT_HEADER_HINTS, suggestStatementMapping } from "@/server/services/statements";
import { runReconciliation } from "@/server/services/reconciliation";
import { uploadSha256, verifyStatementPreview } from "@/server/ai/statement-preview-token";

export const runtime = "nodejs";

export const POST = withApi(async (req) => {
  const user = await requireApiUser(PERMISSIONS.STATEMENT_UPLOAD);
  const maxMb = await getNumberSetting("statements.maxUploadMb");
  const form = await readForm(req, maxMb);
  const bankAccountId = formString(form, "bankAccountId");
  const periodStartRaw = formString(form, "periodStart");
  const periodEndRaw = formString(form, "periodEnd");
  if (!bankAccountId || !periodStartRaw || !periodEndRaw) {
    throw new ApiError(400, "bankAccountId, periodStart and periodEnd are required", "invalid");
  }
  const bankAccount = await assertStatementUploadAccount(user, bankAccountId);
  const { from: periodStart, to: periodEnd } = resolveDateBounds(periodStartRaw, periodEndRaw);
  if (!periodStart || !periodEnd || periodEnd < periodStart) {
    throw new ApiError(400, "Invalid statement period", "invalid_period");
  }
  const { fileName, buffer } = await fileFromForm(form, "file", maxMb);
  const fileHash = uploadSha256(buffer);
  const aiPreviewToken = formString(form, "aiPreviewToken");
  const aiAssisted = Boolean(aiPreviewToken);
  const table = aiPreviewToken
    ? verifyStatementPreview({ token: aiPreviewToken, userId: user.id, bankAccountId, fileHash })
    : await parseSpreadsheet(buffer, fileName, STATEMENT_HEADER_HINTS);
  const mapping = formJson<Record<string, number>>(form, "mapping") ?? suggestStatementMapping(table.headers);
  const preview = await previewStatement(user, {
    bankAccountId,
    headers: table.headers,
    rows: table.rows,
    mapping,
    openingBalanceCents: formNumber(form, "openingBalanceCents") ?? null,
    closingBalanceCents: formNumber(form, "closingBalanceCents") ?? null,
  });
  preview.aiAssisted = aiAssisted;
  if (aiAssisted) {
    preview.warnings.unshift("The statement details were extracted automatically. The uploaded preview was reused; transaction amounts and verification remain subject to the app's validation and review rules.");
  }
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
      openingBalanceCents: formNumber(form, "openingBalanceCents") ?? null,
      closingBalanceCents: formNumber(form, "closingBalanceCents") ?? null,
      fileName,
      storedPath: stored.storedPath,
      fileHash,
      preview,
      notes: formString(form, "notes") ?? null,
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
  let matching: { autoConfirmed: number; suggested: number; aiReviewed?: number; aiReviewStatus?: string } | null = null;
  let matchingError: string | null = null;
  if (hasPermission(user, PERMISSIONS.RECONCILIATION_RUN)) {
    try {
      const account = await prisma.bankAccount.findUnique({ where: { id: bankAccountId }, select: { companyId: true } });
      if (account) {
        const matchResult = await runReconciliation(user, { companyId: account.companyId, bankAccountId });
        matching = {
          autoConfirmed: matchResult.autoConfirmed,
          suggested: matchResult.suggested,
          aiReviewed: matchResult.aiReviewed,
          aiReviewStatus: matchResult.aiReviewStatus,
        };
      }
    } catch {
      matchingError = "The statement imported, but matching could not finish. You can run matching from Match payments.";
    }
  }
  return NextResponse.json({ data: { ...result, savedForReview: draft ? pendingRows.length : 0, preview, aiAssisted, matching, matchingError } });
});
