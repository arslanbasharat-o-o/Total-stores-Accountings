import { prisma } from "@/lib/db";
import { transactionFingerprint } from "@/server/services/statements";

interface BankTxInput {
  date: Date;
  description: string;
  debitCents?: number;
  creditCents?: number;
  checkNumber?: string | null;
  reference?: string | null;
}

function isoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** Create an imported statement with its bank transactions directly (test fixture). */
export async function createStatementWithTransactions(input: {
  bankAccountId: string;
  periodStart: Date;
  periodEnd: Date;
  fileHash?: string;
  fileName?: string;
  transactions: BankTxInput[];
}) {
  const fileHash = input.fileHash ?? `test-statement-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const statement = await prisma.bankStatement.create({
    data: {
      bankAccountId: input.bankAccountId,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      fileName: input.fileName ?? "test-statement.csv",
      fileHash,
      status: "IMPORTED",
      transactionCount: input.transactions.length,
      importedCount: input.transactions.length,
    },
  });

  const transactions = [];
  let ordinal = 0;
  for (const t of input.transactions) {
    const debitCents = t.debitCents ?? 0;
    const creditCents = t.creditCents ?? 0;
    const fingerprint = transactionFingerprint({
      date: isoDate(t.date),
      description: t.description,
      debit: debitCents,
      credit: creditCents,
      reference: t.reference ?? null,
      balance: null,
      ordinal: ordinal++,
    });
    transactions.push(
      await prisma.bankTransaction.create({
        data: {
          statementId: statement.id,
          bankAccountId: input.bankAccountId,
          transactionDate: t.date,
          description: t.description,
          debitCents,
          creditCents,
          checkNumber: t.checkNumber ?? null,
          reference: t.reference ?? null,
          fingerprint,
          type: debitCents > 0 ? "DEBIT" : "CREDIT",
        },
      }),
    );
  }
  return { statement, transactions };
}