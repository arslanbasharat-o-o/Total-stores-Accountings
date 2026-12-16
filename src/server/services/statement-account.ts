import { createHash } from "node:crypto";
import { PDFParse } from "pdf-parse";
import ExcelJS from "exceljs";
import { hasPermission, requiresStoreAssignment, type AuthUser } from "@/lib/auth/access";
import { prisma } from "@/lib/db";
import { assertBankAccountAccess, assertCompanyAccess } from "@/server/access";
import { ApiError } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";

import { PERMISSIONS } from "@/lib/constants";

const INBOX = "System statement inbox; account identification pending";
async function statementHeader(buffer: Buffer, fileName: string) {
  if (/\.pdf$/i.test(fileName)) {
    const parser = new PDFParse({ data: buffer });
    try { return (await parser.getText()).text.slice(0, 16000); } finally { await parser.destroy(); }
  }
  if (/\.xlsx$/i.test(fileName)) {
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(buffer as unknown as ArrayBuffer);
    const lines: string[] = [];
    for (const sheet of book.worksheets) for (let row = 1; row <= Math.min(sheet.rowCount, 20); row++) lines.push(sheet.getRow(row).values.toString());
    return lines.join("\n").slice(0, 16000);
  }
  return buffer.toString("utf8").slice(0, 16000);
}
export async function identifyStatementAccount(user: AuthUser, companyId: string, buffer: Buffer, fileName: string) {
  if (!hasPermission(user, PERMISSIONS.STATEMENT_UPLOAD)) throw new ApiError(403, "Statement upload access is required", "forbidden");
  assertCompanyAccess(user, companyId);
  if (requiresStoreAssignment(user.roleKey) && !user.storeIds.length) throw new ApiError(403, "No stores are assigned to this user", "store_forbidden");
  const known = await prisma.bankStatement.findMany({ where: { fileHash: createHash("sha256").update(buffer).digest("hex"), bankAccount: { companyId, active: true } }, include: { bankAccount: true } });
  const knownAccounts = [...new Map(known.map(row => [row.bankAccountId, row.bankAccount])).values()].filter(account => { try { assertBankAccountAccess(user, account); return true; } catch { return false; } });
  if (knownAccounts.length === 1) return knownAccounts[0];
  if (knownAccounts.length > 1) return null;
  let header = "";
  try { header = await statementHeader(buffer, fileName); } catch { /* Unreadable originals remain available in the inbox. */ }
  // Only explicit account/card headings qualify, never a bare number or transaction reference.
  const numbers = [...header.matchAll(/(?:^|\n)\s*(?:bank\s+)?(?:account|card)(?:\s+(?:number|no\.?|ending(?:\s+in)?))?\s*[:#,\-]?\s*([xX*•\d][xX*•\d \-]{2,38}\d)\s*(?:[,\r\n]|$)/gi)].map(m => m[1].replace(/\D/g, "").slice(-4)).filter(n => n.length === 4);
  if (new Set(numbers).size !== 1) return null;
  const accounts = await prisma.bankAccount.findMany({ where: { companyId, active: true, last4: { in: [...new Set(numbers)] } } });
  const accessible = accounts.filter(account => { try { assertBankAccountAccess(user, account); return true; } catch { return false; } });
  if (accessible.length === 1) return accessible[0];
  return null;
}
export async function saveUnidentifiedStatement(user: AuthUser, input: { companyId: string; periodStart: Date; periodEnd: Date; fileName: string; storedPath: string; fileHash: string; notes: string | null }) {
  if (!hasPermission(user, PERMISSIONS.STATEMENT_UPLOAD)) throw new ApiError(403, "Statement upload access is required", "forbidden");
  assertCompanyAccess(user, input.companyId);
  return prisma.$transaction(async tx => {
    // Unknown files stay outside real bank ledgers and have no matchable transactions.
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`statement-inbox:${input.companyId}:${user.id}`}))`;
    const store = user.storeIds.length ? await tx.store.findFirst({ where: { companyId: input.companyId, id: { in: user.storeIds } }, select: { id: true } }) : null;
    if ((user.storeIds.length || requiresStoreAssignment(user.roleKey)) && !store) throw new ApiError(403, "No accessible store in this workspace", "store_forbidden");
    const marker = `${INBOX}; uploader=${user.id}`;
    let account = await tx.bankAccount.findFirst({ where: { companyId: input.companyId, notes: marker } });
    if (!account) account = await tx.bankAccount.create({ data: { companyId: input.companyId, institution: "Unidentified", nickname: "Statement inbox", type: "OTHER", last4: "0000", maskedNumber: "Not identified", active: false, storeId: store?.id ?? null, notes: marker } });
    const existing = await tx.bankStatement.findUnique({ where: { bankAccountId_fileHash: { bankAccountId: account.id, fileHash: input.fileHash } } });
    if (existing) return { statementId: existing.id, imported: 0, skippedDuplicates: 0, duplicateFile: true, status: existing.status, accountPending: true };
    const statement = await tx.bankStatement.create({ data: { bankAccountId: account.id, periodStart: input.periodStart, periodEnd: input.periodEnd, fileName: input.fileName, storedPath: input.storedPath, fileHash: input.fileHash, notes: input.notes, uploadedById: user.id, status: "NEEDS_REVIEW", meta: { accountPending: true, reason: "No unique accessible account could be identified from the statement heading" } } });
    await writeAudit({ userId: user.id, userEmail: user.email, action: "STATEMENT_UPLOADED", entityType: "BankStatement", entityId: statement.id, after: { companyId: input.companyId, fileName: input.fileName, accountPending: true } }, tx);
    return { statementId: statement.id, imported: 0, skippedDuplicates: 0, duplicateFile: false, status: statement.status, accountPending: true };
  });
}
export function assertStatementCompany(companyId: string | undefined) {
  if (!companyId) throw new ApiError(400, "Workspace is required", "invalid");
  return companyId;
}
