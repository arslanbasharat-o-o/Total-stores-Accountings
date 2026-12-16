import { createHash } from "crypto";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import { hasPermission, type AuthUser } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { autoMapColumns, parseAmountCell, parseFlexibleDate } from "@/server/import/tabular";
import { upsertException } from "@/server/services/exceptions";
import { assertBankAccountAccess } from "@/server/access";
import { resolveDateBounds } from "@/lib/dates";
import { MAX_AMOUNT_CENTS } from "@/lib/money";

const MAX_STATEMENT_IMPORT_ROWS = 10_000;

function validateStatementImportShape(input: { headers: string[]; rows: unknown[][]; mapping: Record<string, number> }) {
  if (!Array.isArray(input.headers) || input.headers.length < 1 || input.headers.length > 200 || !input.headers.every((header) => typeof header === "string")) {
    throw new ApiError(400, "Statement columns are invalid", "invalid_table");
  }
  if (!Array.isArray(input.rows)) throw new ApiError(400, "Statement rows are invalid", "invalid_table");
  if (input.rows.length > MAX_STATEMENT_IMPORT_ROWS) throw new ApiError(413, `Bank statements are limited to ${MAX_STATEMENT_IMPORT_ROWS.toLocaleString()} rows`, "too_many_rows");
  if (input.rows.some((row) => !Array.isArray(row) || row.length > input.headers.length)) {
    throw new ApiError(400, "Statement contains invalid rows", "invalid_table");
  }
  if (!input.mapping || typeof input.mapping !== "object" || Array.isArray(input.mapping)) {
    throw new ApiError(400, "Statement column mapping is invalid", "mapping");
  }
  for (const [field, index] of Object.entries(input.mapping)) {
    if (!(field in STATEMENT_SYNONYMS)) throw new ApiError(400, `Unknown statement column mapping: ${field}`, "mapping");
    if (!Number.isInteger(index) || index < 0 || index >= input.headers.length) {
      throw new ApiError(400, `Statement column mapping for ${field} is invalid`, "mapping");
    }
  }
}

function validateBalanceCents(value: number | null | undefined, label: string): void {
  if (value !== null && value !== undefined && (!Number.isSafeInteger(value) || Math.abs(value) > MAX_AMOUNT_CENTS)) {
    throw new ApiError(400, `${label} is outside the supported range`, "invalid_amount");
  }
}

const STATEMENT_SYNONYMS: Record<string, string[]> = {
  date: ["transaction date", "date", "trans date", "posting date", "post date", "date of transaction", "activity date", "transaction timestamp", "posted on", "effective date"],
  postingDate: ["posting date", "post date", "value date", "cleared date", "settlement date", "processed date", "date posted"],
  description: ["description", "memo", "narrative", "details", "transaction description", "payee", "merchant", "merchant name", "transaction details", "transaction info", "particulars", "narration", "withdrawal description", "deposit description"],
  debit: ["debit", "withdrawal", "withdrawals", "debit amount", "money out", "outflow", "charges", "withdrawal amount", "amount withdrawn", "paid out", "payments out", "outgoing amount"],
  credit: ["credit", "deposit", "deposits", "credit amount", "money in", "inflow", "payments", "deposit amount", "amount deposited", "paid in", "payments in", "incoming amount"],
  amount: ["amount", "transaction amount", "debit/credit", "transaction value", "net amount", "value"],
  balance: ["balance", "running balance", "ending balance", "available balance", "ledger balance", "account balance"],
  checkNumber: ["check number", "check no", "cheque number", "cheque no", "check", "check #", "cheque #"],
  reference: ["reference", "ref", "transaction id", "transaction reference", "confirmation", "confirmation number", "trace number", "bank reference", "transaction #"],
  type: ["type", "transaction type", "debit/credit", "dr/cr", "debit credit indicator", "credit/debit indicator", "transaction code", "dr cr"],
  direction: ["direction", "transaction direction", "debit or credit", "debit/credit direction", "money in or out"],
};

export const STATEMENT_HEADER_HINTS = Object.values(STATEMENT_SYNONYMS).flat();

export async function assertStatementUploadAccount(user: AuthUser, bankAccountId: string) {
  if (!hasPermission(user, PERMISSIONS.STATEMENT_UPLOAD)) throw new ApiError(403, "You do not have permission to upload statements", "forbidden");
  const account = await prisma.bankAccount.findUnique({ where: { id: bankAccountId } });
  if (!account) throw new ApiError(404, "Bank account not found", "not_found");
  assertBankAccountAccess(user, account);
  if (!account.active) throw new ApiError(409, "Inactive bank accounts cannot receive statement imports", "inactive_account");
  return account;
}

export function suggestStatementMapping(headers: string[]): Record<string, number> {
  return autoMapColumns(headers, STATEMENT_SYNONYMS);
}

interface ParsedBankRow {
  index: number;
  transactionDate: string | null;
  postingDate: string | null;
  description: string;
  debitCents: number;
  creditCents: number;
  balanceCents: number | null;
  checkNumber: string | null;
  reference: string | null;
  type: "DEBIT" | "CREDIT" | "TRANSFER" | "REFUND" | "FEE" | "REVERSAL" | "OTHER";
  fingerprint: string;
  isInternalTransfer: boolean;
  errors: string[];
}

export interface StatementPreview {
  rows: ParsedBankRow[];
  validCount: number;
  errorCount: number;
  duplicateCount: number;
  totalDebitsCents: number;
  totalCreditsCents: number;
  openingBalanceCents: number | null;
  closingBalanceCents: number | null;
  balanceMismatchCents: number | null;
  warnings: string[];
  mapping: Record<string, number>;
  aiAssisted?: boolean;
}

function str(value: unknown): string {
  return value === null || value === undefined ? "" : String(value).trim();
}

export function transactionFingerprint(parts: {
  date: string;
  description: string;
  debit: number;
  credit: number;
  reference: string | null;
  balance: number | null;
  ordinal: number;
}): string {
  return createHash("sha256")
    .update(
      [
        parts.date,
        parts.description.toLowerCase().replace(/\s+/g, " "),
        String(parts.debit),
        String(parts.credit),
        parts.reference ?? "",
        parts.balance === null ? "" : String(parts.balance),
        String(parts.ordinal),
      ].join("|"),
    )
    .digest("hex");
}

function looksInternalTransfer(
  description: string,
  isCredit: boolean,
  accountType: string,
  otherLast4s: string[],
): boolean {
  const d = description.toLowerCase();
  if (accountType === "CREDIT_CARD" && isCredit && !/refund|return|reversal|chargeback/.test(d)) return true;
  if (!/transfer|xfer|pymt|payment to|autopay|card payment|online transfer|internal/.test(d)) return false;
  if (otherLast4s.some((last4) => last4 && d.includes(last4.toLowerCase()))) return true;
  return /credit card (pymt|payment)|payment to card|transfer to (checking|savings)|internal transfer/.test(d);
}

export async function previewStatement(
  user: AuthUser,
  input: {
    bankAccountId: string;
    headers: string[];
    rows: unknown[][];
    mapping: Record<string, number>;
    openingBalanceCents?: number | null;
    closingBalanceCents?: number | null;
  },
): Promise<StatementPreview> {
  if (!hasPermission(user, PERMISSIONS.STATEMENT_UPLOAD)) throw new ApiError(403, "You do not have permission to upload statements", "forbidden");
  validateStatementImportShape(input);
  const account = await assertStatementUploadAccount(user, input.bankAccountId);
  validateBalanceCents(input.openingBalanceCents, "Opening balance");
  validateBalanceCents(input.closingBalanceCents, "Closing balance");

  const mapping = input.mapping;
  if (mapping.date === undefined) throw new ApiError(400, "Map the transaction date column", "mapping");
  if (mapping.description === undefined) throw new ApiError(400, "Map the description column", "mapping");
  if (mapping.debit === undefined && mapping.credit === undefined && mapping.amount === undefined) {
    throw new ApiError(400, "Map a debit, credit or amount column", "mapping");
  }

  const others = await prisma.bankAccount.findMany({
    where: { companyId: account.companyId, active: true, id: { not: account.id }, last4: { not: account.last4 } },
    select: { last4: true },
  });
  const otherLast4s = others.map((a) => a.last4);

  const get = (row: unknown[], field: string) => {
    const idx = mapping[field];
    return idx === undefined ? undefined : row[idx];
  };

  const warnings: string[] = [];
  const seen = new Map<string, number>();
  const rows: ParsedBankRow[] = [];

  input.rows.forEach((raw, index) => {
    const errors: string[] = [];
    const dateCell = get(raw, "date");
    const parsedDate = parseFlexibleDate(dateCell);
    if (!parsedDate) errors.push(`Invalid or missing transaction date "${str(dateCell)}"`);

    const description = str(get(raw, "description")) || str(raw.find((c) => typeof c === "string" && c.length > 3));
    if (!description) errors.push("Missing description");

    const debitRaw = parseAmountCell(get(raw, "debit"));
    const creditRaw = parseAmountCell(get(raw, "credit"));
    const amountRaw = parseAmountCell(get(raw, "amount"));
    const typeRaw = str(get(raw, "type")).toLowerCase();
    const directionRaw = str(get(raw, "direction")).toLowerCase();

    let debit = debitRaw !== null ? Math.abs(debitRaw) : 0;
    let credit = creditRaw !== null ? Math.abs(creditRaw) : 0;

    if (debitRaw === null && creditRaw === null && amountRaw !== null && (typeRaw === "unknown" || directionRaw === "unknown" || directionRaw === "unclear")) {
      errors.push("Could not determine whether the amount is a debit or credit");
    } else if (debitRaw === null && creditRaw === null && amountRaw !== null) {
      const amountMarker = str(get(raw, "amount")).trim().toLowerCase();
      const directionMarker = `${directionRaw} ${typeRaw}`;
      const isCredit = /\b(cr|c|credit|deposit|refund|received|money in|inflow)\b/.test(directionMarker) || /\bcr\s*$/i.test(amountMarker);
      const isDebit = /\b(dr|d|debit|withdrawal|withdraw|charge)\b/.test(directionMarker) || /\bdr\s*$/i.test(amountMarker);
      if (amountRaw < 0) {
        if (isCredit) credit = Math.abs(amountRaw);
        else debit = Math.abs(amountRaw);
      } else if (isCredit && !isDebit) {
        credit = amountRaw;
      } else {
        debit = amountRaw;
      }
    }
    if (debit > 0 && credit > 0) errors.push("A transaction cannot have both debit and credit amounts");
    if (debit === 0 && credit === 0) errors.push("Transaction amount is missing or zero");

    const balanceRaw = parseAmountCell(get(raw, "balance"));
    const balance = balanceRaw === null ? null : balanceRaw;

    let type: ParsedBankRow["type"] = debit > 0 ? "DEBIT" : "CREDIT";
    if (/transfer|xfer/.test(typeRaw)) type = "TRANSFER";
    else if (/refund|return/.test(typeRaw)) type = "REFUND";
    else if (/fee|charge/.test(typeRaw)) type = "FEE";
    else if (/reversal|reversed|returned/.test(typeRaw)) type = "REVERSAL";

    const descriptionLower = description.toLowerCase();
    if (/returned check|check returned|nsf|returned item/.test(descriptionLower)) type = "REVERSAL";
    if (/reversal|reversed ach|ach return/.test(descriptionLower)) type = "REVERSAL";
    if (/refund/.test(descriptionLower)) type = "REFUND";

    const isInternal = looksInternalTransfer(description, credit > 0, account.type, otherLast4s);

    const reference = str(get(raw, "reference")) || null;
    const checkNumber = str(get(raw, "checkNumber")) || null;
    const dateKey = parsedDate ? parsedDate.toISOString().slice(0, 10) : "invalid";
    const baseKey = [dateKey, descriptionLower, debit, credit, reference ?? "", balance ?? ""].join("|");
    const ordinal = (seen.get(baseKey) ?? 0) + 1;
    seen.set(baseKey, ordinal);
    const fingerprint = transactionFingerprint({
      date: dateKey,
      description,
      debit,
      credit,
      reference,
      balance,
      ordinal,
    });

    rows.push({
      index,
      transactionDate: parsedDate ? parsedDate.toISOString() : null,
      postingDate: parseFlexibleDate(get(raw, "postingDate"))?.toISOString() ?? null,
      description,
      debitCents: debit,
      creditCents: credit,
      balanceCents: balance,
      checkNumber,
      reference,
      type,
      fingerprint,
      isInternalTransfer: isInternal,
      errors,
    });
  });

  const valid = rows.filter((r) => r.errors.length === 0);
  const totalDebitsCents = valid.reduce((s, r) => s + r.debitCents, 0);
  const totalCreditsCents = valid.reduce((s, r) => s + r.creditCents, 0);

  let balanceMismatchCents: number | null = null;
  if (input.openingBalanceCents !== null && input.openingBalanceCents !== undefined && input.closingBalanceCents !== null && input.closingBalanceCents !== undefined) {
    const expected = input.openingBalanceCents + totalCreditsCents - totalDebitsCents;
    balanceMismatchCents = expected - input.closingBalanceCents;
    if (balanceMismatchCents !== 0) {
      warnings.push(
        "Statement does not balance: opening balance plus credits minus debits does not equal the closing balance.",
      );
    }
  }
  if (rows.length === 0) warnings.push("No transaction rows were detected.");

  const fingerprints = valid.map((r) => r.fingerprint);
  const existing = fingerprints.length
    ? await prisma.bankTransaction.findMany({
        where: { bankAccountId: input.bankAccountId, fingerprint: { in: fingerprints } },
        select: { fingerprint: true },
      })
    : [];
  const existingSet = new Set(existing.map((e) => e.fingerprint));
  const duplicateCount = valid.filter((r) => existingSet.has(r.fingerprint)).length;

  return {
    rows,
    validCount: valid.length,
    errorCount: rows.length - valid.length,
    duplicateCount,
    totalDebitsCents,
    totalCreditsCents,
    openingBalanceCents: input.openingBalanceCents ?? null,
    closingBalanceCents: input.closingBalanceCents ?? null,
    balanceMismatchCents,
    warnings,
    mapping,
  };
}

export async function importStatement(
  user: AuthUser,
  input: {
    bankAccountId: string;
    periodStart: Date;
    periodEnd: Date;
    openingBalanceCents: number | null;
    closingBalanceCents: number | null;
    fileName: string;
    storedPath: string | null;
    fileHash: string;
    preview: StatementPreview;
    notes?: string | null;
    sourceAccountIds?: string[];
    accountIdentityNeedsReview?: boolean;
    combinedSource?: boolean;
  },
) {
  if (!hasPermission(user, PERMISSIONS.STATEMENT_UPLOAD)) throw new ApiError(403, "You do not have permission to upload statements", "forbidden");
  if (!(input.periodStart instanceof Date) || Number.isNaN(input.periodStart.getTime()) || !(input.periodEnd instanceof Date) || Number.isNaN(input.periodEnd.getTime()) || input.periodEnd < input.periodStart) {
    throw new ApiError(400, "Statement period is invalid", "invalid_period");
  }
  if (!input.fileHash.trim() || !input.fileName.trim()) throw new ApiError(400, "Statement file identity is missing", "invalid_upload");
  const account = await prisma.bankAccount.findUnique({ where: { id: input.bankAccountId } });
  if (!account) throw new ApiError(404, "Bank account not found", "not_found");
  assertBankAccountAccess(user, account);
  if (!account.active) throw new ApiError(409, "Inactive bank accounts cannot receive statement imports", "inactive_account");
  validateBalanceCents(input.openingBalanceCents, "Opening balance");
  validateBalanceCents(input.closingBalanceCents, "Closing balance");

  const existing = await prisma.bankStatement.findUnique({
    where: { bankAccountId_fileHash: { bankAccountId: input.bankAccountId, fileHash: input.fileHash } },
    include: { _count: { select: { transactions: true } } },
  });
  if (existing) {
    return {
      statementId: existing.id,
      duplicateFile: true,
      imported: existing._count.transactions,
      skippedDuplicates: 0,
      status: existing.status,
    };
  }

  const validRows = input.preview.rows.filter((r) => r.errors.length === 0);
  if (validRows.some((row) => {
    if (!row.transactionDate) return true;
    const date = new Date(row.transactionDate);
    return date < input.periodStart || date > input.periodEnd ||
      !Number.isSafeInteger(row.debitCents) || !Number.isSafeInteger(row.creditCents) ||
      row.debitCents < 0 || row.creditCents < 0 || (row.debitCents > 0 && row.creditCents > 0) ||
      (row.balanceCents !== null && (!Number.isSafeInteger(row.balanceCents) || Math.abs(row.balanceCents) > MAX_AMOUNT_CENTS)) ||
      Math.max(row.debitCents, row.creditCents) > MAX_AMOUNT_CENTS;
  })) {
    throw new ApiError(400, "Statement rows contain invalid dates or unsupported amounts", "invalid_statement_rows");
  }
  const statement = await prisma.$transaction(async (tx) => {
    const created = await tx.bankStatement.create({
      data: {
        bankAccountId: input.bankAccountId,
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
        openingBalanceCents: input.openingBalanceCents,
        closingBalanceCents: input.closingBalanceCents,
        fileName: input.fileName,
        storedPath: input.storedPath,
        fileHash: input.fileHash,
        status: "PROCESSING",
        uploadedById: user.id,
        transactionCount: input.preview.rows.length,
        importedCount: 0,
        notes: input.notes ?? null,
        meta: {
          mapping: input.preview.mapping,
          warnings: input.preview.warnings,
          balanceMismatchCents: input.preview.balanceMismatchCents,
          duplicatesInFile: input.preview.duplicateCount,
          aiAssisted: input.preview.aiAssisted === true,
          sourceAccountIds: input.sourceAccountIds ?? [],
          accountIdentityNeedsReview: input.accountIdentityNeedsReview === true,
          combinedSource: input.combinedSource === true,
        } as never,
      },
    });

    const transactionData = validRows.map((row) => ({
            statementId: created.id,
            bankAccountId: input.bankAccountId,
            transactionDate: new Date(row.transactionDate!),
            postingDate: row.postingDate ? new Date(row.postingDate) : null,
            description: row.description,
            rawDescription: row.description,
            debitCents: row.debitCents,
            creditCents: row.creditCents,
            balanceCents: row.balanceCents,
            type: row.type,
            checkNumber: row.checkNumber,
            reference: row.reference,
            fingerprint: row.fingerprint,
            isInternalTransfer: row.isInternalTransfer,
            excludedReason: row.isInternalTransfer ? "Internal transfer between company accounts" : null,
            status: row.isInternalTransfer ? "EXCLUDED" as const : "UNRECONCILED" as const,
    }));
    let imported = 0;
    for (let start = 0; start < transactionData.length; start += 1000) {
      const result = await tx.bankTransaction.createMany({
        data: transactionData.slice(start, start + 1000),
        skipDuplicates: true,
      });
      imported += result.count;
    }
    const skippedDuplicates = validRows.length - imported;

    const needsReview = input.accountIdentityNeedsReview === true ||
      input.preview.balanceMismatchCents !== null && input.preview.balanceMismatchCents !== 0
        ? true
        : input.preview.warnings.some((w) => /could not be reliably|scanned/i.test(w));

    const importedStatement = await tx.bankStatement.update({
      where: { id: created.id },
      data: {
        status: needsReview ? "NEEDS_REVIEW" : "IMPORTED",
        importedCount: imported,
        meta: {
          ...(created.meta as object),
          skippedDuplicates,
        } as never,
      },
    });

    if (input.preview.balanceMismatchCents && input.preview.balanceMismatchCents !== 0) {
      await upsertException({
        dedupeKey: `statement-balance:${created.id}`,
        type: "STATEMENT_BALANCE_MISMATCH",
        severity: "HIGH",
        companyId: account.companyId,
        statementId: created.id,
        amountCents: Math.abs(input.preview.balanceMismatchCents),
        title: "Statement does not balance",
        description: `Opening balance plus credits minus debits differs from the closing balance by ${input.preview.balanceMismatchCents} cents.`,
      }, tx);
    }

    await writeAudit({
      userId: user.id,
      userEmail: user.email,
      action: "STATEMENT_IMPORTED",
      entityType: "BankStatement",
      entityId: importedStatement.id,
      after: {
        bankAccountId: input.bankAccountId,
        fileName: input.fileName,
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
        imported: importedStatement.importedCount,
      },
    }, tx);
    return importedStatement;
  }, { maxWait: 10_000, timeout: 120_000 });

  return {
    statementId: statement.id,
    duplicateFile: false,
    imported: statement.importedCount,
    skippedDuplicates:
      ((statement.meta as { skippedDuplicates?: number } | null)?.skippedDuplicates ?? 0),
    status: statement.status,
  };
}

export interface ManualStatementTransactionInput {
  transactionDate: string;
  description: string;
  type: "DEBIT" | "CREDIT";
  amountCents: number;
  reference?: string | null;
  checkNumber?: string | null;
}

/** Create a bank statement and manual transaction rows without uploading a CSV/XLSX/PDF file. */
export async function createManualStatement(
  user: AuthUser,
  input: {
    bankAccountId: string;
    periodStart: string;
    periodEnd: string;
    openingBalanceCents?: number | null;
    closingBalanceCents?: number | null;
    fileName?: string | null;
    notes?: string | null;
    transactions: ManualStatementTransactionInput[];
  },
) {
  if (!hasPermission(user, PERMISSIONS.STATEMENT_UPLOAD)) {
    throw new ApiError(403, "You do not have permission to add bank statements", "forbidden");
  }
  if (!Array.isArray(input.transactions) || input.transactions.length === 0 || input.transactions.length > 500) {
    throw new ApiError(400, "Provide between 1 and 500 statement transactions", "invalid");
  }
  const { from, to } = resolveDateBounds(input.periodStart, input.periodEnd);
  if (!from || !to || to < from) {
    throw new ApiError(400, "Enter a valid statement start and end date", "invalid_period");
  }

  const rows = input.transactions.map((txn, idx) => {
    const label = input.transactions.length > 1 ? `Row ${idx + 1}: ` : "";
    if (!txn || typeof txn !== "object") throw new ApiError(400, `${label}Invalid transaction row`, "invalid");
    if (!txn.transactionDate || !txn.description?.trim()) {
      throw new ApiError(400, `${label}Transaction date and description are required`, "invalid");
    }
    if (txn.type !== "DEBIT" && txn.type !== "CREDIT") {
      throw new ApiError(400, `${label}Type must be DEBIT or CREDIT`, "invalid");
    }
    if (!Number.isSafeInteger(txn.amountCents) || txn.amountCents <= 0 || txn.amountCents > MAX_AMOUNT_CENTS) {
      throw new ApiError(400, `${label}Amount must be a positive whole-cent amount`, "invalid_amount");
    }
    const dollars = (txn.amountCents / 100).toFixed(2);
    return [
      txn.transactionDate,
      txn.description.trim(),
      txn.type === "DEBIT" ? dollars : "",
      txn.type === "CREDIT" ? dollars : "",
      txn.reference?.trim() ?? "",
      txn.checkNumber?.trim() ?? "",
    ];
  });

  const headers = ["Date", "Description", "Debit", "Credit", "Reference", "Check #"];
  const mapping = { date: 0, description: 1, debit: 2, credit: 3, reference: 4, checkNumber: 5 };
  const preview = await previewStatement(user, {
    bankAccountId: input.bankAccountId,
    headers,
    rows,
    mapping,
    openingBalanceCents: input.openingBalanceCents ?? null,
    closingBalanceCents: input.closingBalanceCents ?? null,
  });
  const firstError = preview.rows.find((row) => row.errors.length > 0);
  if (firstError) {
    throw new ApiError(400, `Row ${firstError.index + 1}: ${firstError.errors[0]}`, "invalid_statement_rows");
  }

  const label = input.fileName?.trim() || `Manual entry (${input.periodStart} to ${input.periodEnd})`;
  const fileHash = createHash("sha256")
    .update(JSON.stringify({ bankAccountId: input.bankAccountId, start: input.periodStart, end: input.periodEnd, label, rows, ts: Date.now(), nonce: Math.random() }))
    .digest("hex");

  return importStatement(user, {
    bankAccountId: input.bankAccountId,
    periodStart: from,
    periodEnd: to,
    openingBalanceCents: input.openingBalanceCents ?? null,
    closingBalanceCents: input.closingBalanceCents ?? null,
    fileName: label,
    storedPath: null,
    fileHash,
    preview,
    notes: input.notes?.trim() || null,
  });
}

/** Is there an imported statement covering this date for the account? */
export async function statementCoversDate(bankAccountId: string, date: Date): Promise<boolean> {
  const statement = await prisma.bankStatement.findFirst({
    where: {
      OR: [
        { bankAccountId },
        { meta: { path: ["sourceAccountIds"], array_contains: [bankAccountId] } },
      ],
      periodStart: { lte: date },
      periodEnd: { gte: date },
      status: { in: ["IMPORTED", "NEEDS_REVIEW"] },
    },
    select: { id: true },
  });
  return Boolean(statement);
}
