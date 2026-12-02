import type { ExceptionType, Severity } from "@prisma/client";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

interface UpsertExceptionInput {
  dedupeKey: string;
  type: ExceptionType;
  severity: Severity;
  companyId: string;
  storeId?: string | null;
  payableId?: string | null;
  paymentId?: string | null;
  bankTransactionId?: string | null;
  statementId?: string | null;
  amountCents?: number | null;
  title: string;
  description: string;
}

/** Create an exception once; reopen it if the same issue recurs after resolution. */
async function upsertInTransaction(input: UpsertExceptionInput, tx: Prisma.TransactionClient) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${input.dedupeKey}, 0)) IS NOT NULL AS locked`;
  const existing = await tx.reconciliationException.findUnique({ where: { dedupeKey: input.dedupeKey } });
  if (existing) {
    const wasResolved = existing.status === "RESOLVED" || existing.status === "IGNORED";
    const history = Array.isArray(existing.history) ? (existing.history as unknown[]) : [];
    return tx.reconciliationException.update({
      where: { id: existing.id },
      data: {
        ...(wasResolved
          ? {
              status: "REOPENED",
              resolvedAt: null,
              resolvedById: null,
              history: [...history, { at: new Date().toISOString(), event: "REOPENED", reason: "Condition detected again" }] as never,
            }
          : {}),
        severity: input.severity,
        amountCents: input.amountCents ?? null,
        title: input.title,
        description: input.description,
      },
    });
  }
  return tx.reconciliationException.create({
    data: {
      dedupeKey: input.dedupeKey,
      type: input.type,
      severity: input.severity,
      companyId: input.companyId,
      storeId: input.storeId ?? null,
      payableId: input.payableId ?? null,
      paymentId: input.paymentId ?? null,
      bankTransactionId: input.bankTransactionId ?? null,
      statementId: input.statementId ?? null,
      amountCents: input.amountCents ?? null,
      title: input.title,
      description: input.description,
      history: [{ at: new Date().toISOString(), event: "CREATED" }] as never,
    },
  });
}

/** Create an exception once; reopen it if the same issue recurs after resolution. */
export async function upsertException(input: UpsertExceptionInput, tx?: Prisma.TransactionClient) {
  if (tx) return upsertInTransaction(input, tx);
  return prisma.$transaction((transaction) => upsertInTransaction(input, transaction));
}
