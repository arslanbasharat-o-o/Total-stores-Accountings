import { createHash } from "node:crypto";
import { PDFParse } from "pdf-parse";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { hasPermission, type AuthUser } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { assertBankAccountAccess, assertCompanyAccess } from "@/server/access";
import { parseSpreadsheet, parseAmountCell, parseFlexibleDate } from "@/server/import/tabular";
import { getStoreBusinessDetails } from "./store-business-profile";
import { importStatement, previewStatement, STATEMENT_HEADER_HINTS, suggestStatementMapping } from "./statements";
import { deleteUpload, readUpload, saveUpload } from "@/server/storage";
import { writeAudit } from "@/lib/audit";
import { identifyStatementAccount } from "./statement-account";
import { readStatementUpload } from "@/server/import/statement-upload";

export interface CombinedRow {
  account: string;
  date: string;
  description: string;
  debit: string;
  credit: string;
  balance: string;
}

function splitSignedAmount(amountText: string, directionRaw = "", typeRaw = ""): { debit: string; credit: string } | null {
  const cents = parseAmountCell(amountText);
  if (cents === null || cents === 0) return null;
  const marker = `${directionRaw} ${typeRaw}`.toLowerCase();
  const isCredit = /\b(cr|c|credit|deposit|refund|received|money in|inflow)\b/.test(marker) || /\bcr\s*$/i.test(amountText.trim());
  const isDebit = /\b(dr|d|debit|withdrawal|withdraw|charge)\b/.test(marker) || /\bdr\s*$/i.test(amountText.trim());
  const abs = (Math.abs(cents) / 100).toFixed(2);
  if (cents < 0) return isCredit && !isDebit ? { debit: "", credit: abs } : { debit: abs, credit: "" };
  if (isDebit && !isCredit) return { debit: abs, credit: "" };
  return { debit: "", credit: abs };
}

export function parseCombinedStatementText(text: string): CombinedRow[] | null {
  if (!/Bank Account\s+Transaction Date\s+Transaction Description\s+Amount\s+Balance/i.test(text)) return null;
  const rows: CombinedRow[] = [];
  let pending = "";
  const flush = () => {
    if (!pending) return;
    const m = /^(\d{4})\s+(\d{2}\/\d{2}\/\d{4})\s+(.+?)\s+(-?[\d,]+\.\d{2})\s+(-?[\d,]+\.\d{2})$/.exec(pending);
    if (!m) throw new ApiError(422, "A combined statement row could not be read completely", "incomplete_combined_row");
    const split = splitSignedAmount(m[4]);
    if (!split) throw new ApiError(422, "A combined statement row contains an invalid amount", "invalid_combined_row");
    rows.push({ account: m[1], date: m[2], description: m[3], debit: split.debit, credit: split.credit, balance: m[5] });
    pending = "";
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^Page \d+$|^-- \d+ of \d+ --$|^Bank Account Transaction Date|^Combined Bank|^Accounts combined:/i.test(line)) continue;
    if (/^\d{4}\s+\d{2}\/\d{2}\/\d{4}\s/.test(line)) {
      flush();
      pending = line;
    } else if (pending) {
      pending += " " + line;
    }
  }
  flush();
  const declaredRows = /Transactions:\s*([\d,]+)/i.exec(text);
  const declaredAccounts = /Accounts combined:\s*(\d+)/i.exec(text);
  if (
    !rows.length ||
    rows.length > 10_000 ||
    (declaredRows && Number(declaredRows[1].replaceAll(",", "")) !== rows.length) ||
    (declaredAccounts && Number(declaredAccounts[1]) !== new Set(rows.map((r) => r.account)).size)
  ) {
    throw new ApiError(422, "Combined statement totals do not agree with the extracted rows and accounts", "combined_count_mismatch");
  }
  return rows;
}

export async function readCombinedStatement(buffer: Buffer, fileName: string): Promise<CombinedRow[] | null> {
  if (/\.pdf$/i.test(fileName)) {
    const parser = new PDFParse({ data: buffer });
    try {
      return parseCombinedStatementText((await parser.getText()).text);
    } finally {
      await parser.destroy();
    }
  }
  const table = await parseSpreadsheet(buffer, fileName, ["bank account", ...STATEMENT_HEADER_HINTS]);
  const names = table.headers.map((h) => h.toLowerCase().trim());
  const accountIdx = names.findIndex((h) => /^(bank account|account number|account ending)$/.test(h));
  if (accountIdx < 0) return null;
  const mapping = suggestStatementMapping(table.headers);
  if (
    mapping.date === undefined ||
    mapping.description === undefined ||
    (mapping.debit === undefined && mapping.credit === undefined && mapping.amount === undefined)
  ) {
    return null;
  }

  const normalizeAccount = (raw: unknown) => {
    const trimmed = String(raw ?? "").trim();
    const digits = trimmed.replace(/\D/g, "");
    return digits.length >= 4 ? digits.slice(-4) : trimmed;
  };
  const accounts = table.rows.map((row) => normalizeAccount(row[accountIdx]));
  if (!accounts.some((a) => /^\d{4}$/.test(a))) return null;

  const hasSeparateDebitCredit = mapping.debit !== undefined || mapping.credit !== undefined;
  const hasSignedNegatives = !hasSeparateDebitCredit && mapping.amount !== undefined &&
    table.rows.some((row) => {
      const val = parseAmountCell(row[mapping.amount!]);
      return val !== null && val < 0;
    });

  return table.rows.map((row, idx) => {
    const date = String(row[mapping.date!] ?? "");
    const description = String(row[mapping.description!] ?? "");
    const balance = mapping.balance === undefined ? "" : String(row[mapping.balance] ?? "");
    let debit = mapping.debit === undefined ? "" : String(row[mapping.debit] ?? "").trim();
    let credit = mapping.credit === undefined ? "" : String(row[mapping.credit] ?? "").trim();
    if (!debit && !credit && mapping.amount !== undefined) {
      const amountStr = String(row[mapping.amount] ?? "");
      const direction = mapping.direction === undefined ? "" : String(row[mapping.direction] ?? "");
      const type = mapping.type === undefined ? "" : String(row[mapping.type] ?? "");
      const cents = parseAmountCell(amountStr);
      if (cents !== null && cents !== 0) {
        if (hasSignedNegatives || cents < 0) {
          const split = splitSignedAmount(amountStr, direction, type);
          debit = split?.debit ?? "";
          credit = split?.credit ?? "";
        } else {
          const marker = `${direction} ${type}`.toLowerCase();
          const isCredit = /\b(cr|c|credit|deposit|refund|received|money in|inflow)\b/.test(marker);
          const abs = (cents / 100).toFixed(2);
          if (isCredit) credit = abs;
          else debit = abs;
        }
      }
    }
    return { account: accounts[idx], date, description, debit, credit, balance };
  });
}

async function sourceAccount(user: AuthUser, companyId: string, last4: string) {
  const candidates = await prisma.bankAccount.findMany({ where: { companyId, active: true, last4 }, orderBy: { createdAt: "asc" } });
  const accessible = candidates.filter((a) => {
    try {
      assertBankAccountAccess(user, a);
      return true;
    } catch {
      return false;
    }
  });
  if (candidates.length === 1 && accessible.length === 1) {
    return { account: accessible[0], aliases: [] as string[], needsReview: false };
  }
  const unrestricted = user.roleKey !== "STORE_MANAGER" && user.storeIds.length === 0;
  if (!unrestricted) {
    throw new ApiError(409, `Account ending ${last4} needs company-wide bank-account access to process`, "combined_account_scope");
  }

  // Shared store aliases are linked only when their saved full account identities agree.
  const identities: string[] = [];
  const storeAliases = candidates.filter((a) => a.storeId);
  if (hasPermission(user, PERMISSIONS.STORE_DETAILS_MANAGE)) {
    for (const a of storeAliases) {
      const details = await getStoreBusinessDetails(user, a.storeId!);
      const number = details.operatingBankAccount.replace(/\D/g, "");
      if (number.length > 4 && number.endsWith(last4)) {
        identities.push(createHash("sha256").update(number + "|" + details.operatingBankRouting.replace(/\D/g, "")).digest("hex"));
      }
    }
  }
  const verifiedAliases = storeAliases.length > 0 && identities.length === storeAliases.length && new Set(identities).size === 1;
  const marker = `Combined statement source account ${last4}`;
  let account = candidates.find((a) => !a.storeId && a.notes === marker);
  if (!account) {
    if (!hasPermission(user, PERMISSIONS.BANKACCOUNT_MANAGE)) {
      throw new ApiError(409, `Account ending ${last4} needs bank-account management access to create`, "combined_account_scope");
    }
    const institutions = [...new Set(candidates.map((a) => a.institution).filter(Boolean))];
    account = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`combined-bank:${companyId}:${last4}`}))`;
      return (
        (await tx.bankAccount.findFirst({ where: { companyId, active: true, last4, notes: marker, storeId: null } })) ??
        (await tx.bankAccount.create({
          data: {
            companyId,
            nickname: `Statement account ••••${last4}`,
            institution: institutions.length === 1 ? institutions[0] : "Not specified",
            type: "OTHER",
            last4,
            maskedNumber: `••••${last4}`,
            notes: marker,
          },
        }))
      );
    });
  }
  return { account, aliases: verifiedAliases ? storeAliases.map((a) => a.id) : [], needsReview: !verifiedAliases };
}

export async function importCombinedStatement(
  user: AuthUser,
  input: {
    companyId: string;
    buffer: Buffer;
    fileName: string;
    periodStart: Date;
    periodEnd: Date;
    notes: string | null;
    storedPath?: string;
    sourceStatementId?: string;
  },
) {
  if (!hasPermission(user, PERMISSIONS.STATEMENT_UPLOAD)) {
    throw new ApiError(403, "Statement upload permission is required", "forbidden");
  }
  assertCompanyAccess(user, input.companyId);
  const rows = await readCombinedStatement(input.buffer, input.fileName);
  if (!rows) return null;
  if (!rows.length || rows.length > 10_000) {
    throw new ApiError(422, "Invalid combined statement row count", "invalid_combined_rows");
  }
  const groups = new Map<string, CombinedRow[]>();
  for (const row of rows) {
    const date = parseFlexibleDate(row.date);
    if (!/^\d{4}$/.test(row.account) || !date || date < input.periodStart || date > input.periodEnd || !row.description.trim()) {
      throw new ApiError(422, "A combined statement row has an invalid account or date outside the selected period", "invalid_combined_row");
    }
    const debitCents = row.debit ? parseAmountCell(row.debit) : 0;
    const creditCents = row.credit ? parseAmountCell(row.credit) : 0;
    if (debitCents === null || creditCents === null || debitCents < 0 || creditCents < 0 || (debitCents === 0 && creditCents === 0)) {
      throw new ApiError(422, "A combined statement row contains an invalid amount", "invalid_combined_row");
    }
    if (row.balance && parseAmountCell(row.balance) === null) {
      throw new ApiError(422, "A combined statement row contains an invalid balance", "invalid_combined_row");
    }
    groups.set(row.account, [...(groups.get(row.account) ?? []), row]);
  }
  // Resolve the full account set before parsing so internal transfers are detected consistently.
  const resolved = [];
  for (const [last4, entries] of groups) {
    resolved.push({ ...(await sourceAccount(user, input.companyId, last4)), entries });
  }
  const headers = ["Transaction Date", "Description", "Debit", "Credit", "Balance", "Check Number", "Reference"];
  const mapping = suggestStatementMapping(headers);
  const plans = [];
  for (const group of resolved) {
    const preview = await previewStatement(user, {
      bankAccountId: group.account.id,
      headers,
      mapping,
      rows: group.entries.map((r) => [
        r.date,
        r.description,
        r.debit,
        r.credit,
        r.balance,
        /(?:^|\s)CHECK\s+(\d+)\b/i.exec(r.description)?.[1] ?? "",
        /\bREF[:#]\s*([A-Z0-9]+)/i.exec(r.description)?.[1] ?? "",
      ]),
    });
    if (preview.errorCount || preview.validCount !== group.entries.length) {
      throw new ApiError(422, "Combined rows did not pass transaction validation", "invalid_combined_rows");
    }
    plans.push({ ...group, preview });
  }
  const fileHash = createHash("sha256").update(input.buffer).digest("hex");
  const storedPath = input.storedPath ?? (await saveUpload(input.buffer, input.fileName, "statements")).storedPath;
  const results: Awaited<ReturnType<typeof importStatement>>[] = [];
  try {
    for (const plan of plans) {
      results.push(
        await importStatement(user, {
          bankAccountId: plan.account.id,
          periodStart: input.periodStart,
          periodEnd: input.periodEnd,
          openingBalanceCents: null,
          closingBalanceCents: null,
          fileName: input.fileName,
          storedPath,
          fileHash,
          preview: plan.preview,
          notes: input.notes,
          sourceAccountIds: plan.aliases,
          accountIdentityNeedsReview: plan.needsReview,
          combinedSource: true,
        }),
      );
    }

    const unrestricted = user.roleKey !== "STORE_MANAGER" && user.storeIds.length === 0;
    await prisma.$transaction(async (tx) => {
      const pendingSources = await tx.bankStatement.findMany({
        where: {
          ...(input.sourceStatementId ? { id: input.sourceStatementId } : {}),
          fileHash,
          bankAccount: { companyId: input.companyId },
          meta: { path: ["accountPending"], equals: true },
          transactions: { none: {} },
          ...(unrestricted ? {} : { uploadedById: user.id }),
        },
      });
      for (const source of pendingSources) {
        await writeAudit(
          {
            userId: user.id,
            userEmail: user.email,
            action: "COMBINED_STATEMENT_PROCESSED",
            entityType: "BankStatement",
            entityId: source.id,
            before: { fileName: source.fileName, notes: source.notes, status: source.status },
            after: { statementIds: results.map((r) => r.statementId), transactions: rows.length, accounts: groups.size },
          },
          tx,
        );
        await tx.bankStatement.delete({ where: { id: source.id } });
      }
    });

    return {
      imported: results.reduce((n, r) => n + (r.duplicateFile ? 0 : r.imported), 0),
      totalTransactions: rows.length,
      accountCount: groups.size,
      skippedDuplicates: results.reduce((n, r) => n + (r.duplicateFile ? r.imported : r.skippedDuplicates), 0),
      duplicateFile: results.every((r) => r.duplicateFile),
      status: results.some((r) => r.status === "NEEDS_REVIEW") ? "NEEDS_REVIEW" : "IMPORTED",
      statementIds: results.map((r) => r.statementId),
    };
  } finally {
    if (!input.storedPath && (await prisma.bankStatement.count({ where: { storedPath } })) === 0) {
      await deleteUpload(storedPath).catch(() => undefined);
    }
  }
}

export async function reprocessPendingStatement(user: AuthUser, statementId: string) {
  if (!hasPermission(user, PERMISSIONS.STATEMENT_UPLOAD)) {
    throw new ApiError(403, "Statement upload permission is required", "forbidden");
  }
  const statement = await prisma.bankStatement.findUnique({
    where: { id: statementId },
    include: { bankAccount: true, _count: { select: { transactions: true } } },
  });
  if (!statement) throw new ApiError(404, "Statement not found", "not_found");
  assertCompanyAccess(user, statement.bankAccount.companyId);
  const unrestricted = user.roleKey !== "STORE_MANAGER" && user.storeIds.length === 0;
  if (!unrestricted && statement.uploadedById !== user.id) {
    throw new ApiError(403, "You do not have access to reprocess this statement", "forbidden");
  }
  const pending = (statement.meta as { accountPending?: boolean } | null)?.accountPending === true;
  if (!pending || statement._count.transactions > 0) {
    throw new ApiError(409, "This statement has already been assigned and processed", "already_processed");
  }
  if (!statement.storedPath) {
    throw new ApiError(404, "Original statement file is unavailable", "not_found");
  }

  const buffer = await readUpload(statement.storedPath);
  const companyId = statement.bankAccount.companyId;
  const combined = await importCombinedStatement(user, {
    companyId,
    buffer,
    fileName: statement.fileName,
    periodStart: statement.periodStart,
    periodEnd: statement.periodEnd,
    notes: statement.notes,
    storedPath: statement.storedPath,
    sourceStatementId: statement.id,
  });
  if (combined) return combined;

  const identified = await identifyStatementAccount(user, companyId, buffer, statement.fileName);
  if (!identified) {
    throw new ApiError(409, "No unique bank account could be identified from this statement yet", "account_unidentified");
  }

  const table = await readStatementUpload({
    user,
    bankAccountId: identified.id,
    buffer,
    fileName: statement.fileName,
  });
  const mapping = suggestStatementMapping(table.headers);
  if (mapping.date === undefined || mapping.description === undefined || (mapping.debit === undefined && mapping.credit === undefined && mapping.amount === undefined)) {
    throw new ApiError(422, "Transactions could not be read from this file", "unreadable_statement");
  }
  const preview = await previewStatement(user, {
    bankAccountId: identified.id,
    headers: table.headers,
    rows: table.rows,
    mapping,
    openingBalanceCents: table.openingBalanceCents,
    closingBalanceCents: table.closingBalanceCents,
  });
  preview.aiAssisted = table.aiAssisted;
  if (!preview.validCount) {
    throw new ApiError(422, "No valid transactions were found in this statement", "empty_statement");
  }
  const result = await importStatement(user, {
    bankAccountId: identified.id,
    periodStart: statement.periodStart,
    periodEnd: statement.periodEnd,
    openingBalanceCents: table.openingBalanceCents,
    closingBalanceCents: table.closingBalanceCents,
    fileName: statement.fileName,
    storedPath: statement.storedPath,
    fileHash: statement.fileHash,
    preview,
    notes: statement.notes,
  });
  await prisma.$transaction(async (tx) => {
    await writeAudit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "PENDING_STATEMENT_PROCESSED",
        entityType: "BankStatement",
        entityId: statement.id,
        before: { fileName: statement.fileName, status: statement.status },
        after: { statementId: result.statementId, bankAccountId: identified.id, imported: result.imported },
      },
      tx,
    );
    await tx.bankStatement.delete({ where: { id: statement.id } });
  });
  return result;
}
