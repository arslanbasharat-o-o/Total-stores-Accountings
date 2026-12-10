import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { createPayable } from "@/server/services/payables";
import { recordPayment } from "@/server/services/payments";
import {
  manualMatch,
  reverseMatch,
  runReconciliation,
} from "@/server/services/reconciliation";
import { importStatement, previewStatement, type StatementPreview } from "@/server/services/statements";
import { listUserNotifications, markNotificationRead } from "@/server/services/notifications";
import { createStatementWithTransactions } from "../helpers/bank";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";

const DAY = 24 * 60 * 60 * 1000;
const future = () => new Date(Date.now() + 30 * DAY);

let fixture: BaseFixture;

beforeEach(async () => {
  // Keep reconciliation tests deterministic even when local .env has a real key.
  vi.stubEnv("OPENAI_API_KEY", "");
  await resetDb();
  fixture = await seedBase();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("AI statement extraction safety", () => {
  it("does not treat an unknown amount direction as a debit", async () => {
    const preview = await previewStatement(fixture.users.admin.auth, {
      bankAccountId: fixture.bankAccountId,
      headers: ["Transaction Date", "Description", "Amount", "Direction"],
      rows: [["12/01/2026", "Unclear transaction", "$80.00", "UNKNOWN"]],
      mapping: { date: 0, description: 1, amount: 2, direction: 3 },
    });

    expect(preview.validCount).toBe(0);
    expect(preview.rows[0].debitCents).toBe(0);
    expect(preview.rows[0].creditCents).toBe(0);
    expect(preview.rows[0].errors).toContain("Could not determine whether the amount is a debit or credit");
  });

  it("uses a signed amount when extracted debit and credit columns are blank", async () => {
    const preview = await previewStatement(fixture.users.admin.auth, {
      bankAccountId: fixture.bankAccountId,
      headers: ["Transaction Date", "Description", "Debit", "Credit", "Amount", "Direction", "Type"],
      rows: [["12/01/2026", "Customer deposit", "", "", "$80.00", "CREDIT", "OTHER"]],
      mapping: { date: 0, description: 1, debit: 2, credit: 3, amount: 4, direction: 5, type: 6 },
    });

    expect(preview.validCount).toBe(1);
    expect(preview.rows[0].debitCents).toBe(0);
    expect(preview.rows[0].creditCents).toBe(8_000);
  });

  it("keeps matches from AI-extracted statements in manual review", async () => {
    const { payment } = await makePayableWithPayment({ amountCents: 10_000, method: "CHECK", checkNumber: "1042" });
    const now = new Date();
    const preview: StatementPreview = {
      rows: [{
        index: 0,
        transactionDate: now.toISOString(),
        postingDate: null,
        description: "CHECK 1042 RENT PAYMENT",
        debitCents: 10_000,
        creditCents: 0,
        balanceCents: null,
        checkNumber: "1042",
        reference: null,
        type: "DEBIT",
        fingerprint: "ai-statement-row-1",
        isInternalTransfer: false,
        errors: [],
      }],
      validCount: 1,
      errorCount: 0,
      duplicateCount: 0,
      totalDebitsCents: 10_000,
      totalCreditsCents: 0,
      openingBalanceCents: null,
      closingBalanceCents: null,
      balanceMismatchCents: null,
      warnings: [],
      mapping: { date: 0, description: 1, debit: 2 },
      aiAssisted: true,
    };
    await importStatement(fixture.users.admin.auth, {
      bankAccountId: fixture.bankAccountId,
      periodStart: new Date(now.getFullYear(), now.getMonth(), 1),
      periodEnd: new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59),
      openingBalanceCents: null,
      closingBalanceCents: null,
      fileName: "statement-ai.pdf",
      storedPath: null,
      fileHash: "unique-ai-statement-hash",
      preview,
      notes: null,
    });

    const result = await runReconciliation(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      bankAccountId: fixture.bankAccountId,
    });

    expect(result.autoConfirmed).toBe(0);
    expect(result.suggested).toBe(1);
    expect(result.aiReviewStatus).toBe("not_configured");
    const match = await prisma.reconciliationMatch.findFirstOrThrow({ where: { paymentId: payment.id } });
    expect(match.status).toBe("SUGGESTED");
  });
});

async function makePayableWithPayment(options: {
  amountCents?: number;
  method?: "ACH" | "CHECK";
  checkNumber?: string | null;
}) {
  const payable = await createPayable(fixture.users.admin.auth, {
    companyId: fixture.companyId,
    storeId: fixture.storeA.id,
    categoryId: fixture.categories.RENT,
    vendorId: fixture.vendorId,
    billingYear: 2026,
    billingMonth: 11,
    dueDate: future(),
    description: "November rent",
    amountCents: options.amountCents ?? 10_000,
  });
  const payment = await recordPayment(fixture.users.admin.auth, {
    payableIds: [payable.id],
    allocations: [{ payableId: payable.id, amountCents: options.amountCents ?? 10_000 }],
    paymentDate: new Date(),
    method: options.method ?? "ACH",
    bankAccountId: fixture.bankAccountId,
    checkNumber: options.checkNumber ?? null,
    memo: "Recorded in test",
  });
  return { payable, payment };
}

describe("Scenario B — an exact amount alone never auto-verifies", () => {
  it("suggests a medium-confidence match but does not confirm it", async () => {
    const { payable } = await makePayableWithPayment({ amountCents: 10_000 });
    await createStatementWithTransactions({
      bankAccountId: fixture.bankAccountId,
      periodStart: new Date(2026, 10, 1),
      periodEnd: new Date(2026, 10, 30),
      transactions: [{ date: new Date(), description: "RENT PAYMENT NOV", debitCents: 10_000 }],
    });

    const result = await runReconciliation(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      bankAccountId: fixture.bankAccountId,
    });

    expect(result.autoConfirmed).toBe(0);
    expect(result.suggested).toBeGreaterThanOrEqual(1);

    const matches = await prisma.reconciliationMatch.findMany({ where: { status: "CONFIRMED" } });
    expect(matches).toHaveLength(0);

    const row = await prisma.payable.findUniqueOrThrow({ where: { id: payable.id } });
    expect(row.bankStatus).toBe("UNRECONCILED");
    expect(row.verifiedCents).toBe(0);
  });
});

describe("Scenario C — strong unique evidence can auto-confirm", () => {
  it("auto-confirms a high-confidence exact match with a matching check number", async () => {
    const { payable, payment } = await makePayableWithPayment({
      amountCents: 10_000,
      method: "CHECK",
      checkNumber: "1042",
    });
    await createStatementWithTransactions({
      bankAccountId: fixture.bankAccountId,
      periodStart: new Date(2026, 10, 1),
      periodEnd: new Date(2026, 10, 30),
      transactions: [
        { date: new Date(), description: "CHECK 1042 RENT PAYMENT", debitCents: 10_000, checkNumber: "1042" },
      ],
    });

    const result = await runReconciliation(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      bankAccountId: fixture.bankAccountId,
    });

    expect(result.autoConfirmed).toBe(1);
    const row = await prisma.payable.findUniqueOrThrow({ where: { id: payable.id } });
    expect(row.verifiedCents).toBe(10_000);
    expect(row.bankStatus).toBe("RECONCILED");
    const verifiedPayment = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    expect(verifiedPayment.verifiedCents).toBe(10_000);
    const confirmed = await prisma.reconciliationMatch.findFirstOrThrow({ where: { status: "CONFIRMED" } });
    expect(confirmed.confidenceBand).toBe("HIGH");
  });
});

describe("Scenario — reversing a match removes bank verification", () => {
  it("reopens the obligation when a confirmed match is reversed", async () => {
    const { payable } = await makePayableWithPayment({
      amountCents: 10_000,
      method: "CHECK",
      checkNumber: "1042",
    });
    await createStatementWithTransactions({
      bankAccountId: fixture.bankAccountId,
      periodStart: new Date(2026, 10, 1),
      periodEnd: new Date(2026, 10, 30),
      transactions: [
        { date: new Date(), description: "CHECK 1042 RENT PAYMENT", debitCents: 10_000, checkNumber: "1042" },
      ],
    });
    await runReconciliation(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      bankAccountId: fixture.bankAccountId,
    });
    const confirmed = await prisma.reconciliationMatch.findFirstOrThrow({ where: { status: "CONFIRMED" } });
    let row = await prisma.payable.findUniqueOrThrow({ where: { id: payable.id } });
    expect(row.verifiedCents).toBe(10_000);

    await reverseMatch(fixture.users.admin.auth, confirmed.id, "Wrong transaction selected");
    row = await prisma.payable.findUniqueOrThrow({ where: { id: payable.id } });
    expect(row.verifiedCents).toBe(0);
    expect(row.bankStatus).toBe("UNRECONCILED");
  });
});

describe("Scenario C2 — ambiguous identical amounts are never auto-confirmed", () => {
  it("keeps suggestions open when two transactions match equally well", async () => {
    await makePayableWithPayment({ amountCents: 10_000, method: "CHECK", checkNumber: "1042" });
    await createStatementWithTransactions({
      bankAccountId: fixture.bankAccountId,
      periodStart: new Date(2026, 10, 1),
      periodEnd: new Date(2026, 10, 30),
      transactions: [
        { date: new Date(), description: "CHECK 1042 RENT PAYMENT", debitCents: 10_000, checkNumber: "1042" },
        { date: new Date(), description: "CHECK 1042 RENT PAYMENT", debitCents: 10_000, checkNumber: "1042" },
      ],
    });

    const result = await runReconciliation(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      bankAccountId: fixture.bankAccountId,
    });

    expect(result.autoConfirmed).toBe(0);
    expect(result.ambiguous).toBeGreaterThanOrEqual(1);
    expect(await prisma.reconciliationMatch.count({ where: { status: "CONFIRMED" } })).toBe(0);
  });
});

describe("Scenario — a bank debit with no internal payment verifies nothing", () => {
  it("raises an exception instead of confirming a match", async () => {
    await createStatementWithTransactions({
      bankAccountId: fixture.bankAccountId,
      periodStart: new Date(2026, 10, 1),
      periodEnd: new Date(2026, 10, 30),
      transactions: [{ date: new Date(), description: "UNKNOWN DEBIT", debitCents: 7_500 }],
    });

    const result = await runReconciliation(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      bankAccountId: fixture.bankAccountId,
    });
    expect(result.autoConfirmed).toBe(0);
    expect(await prisma.reconciliationMatch.count()).toBe(0);
    const exceptions = await prisma.reconciliationException.findMany({ where: { status: "OPEN" } });
    expect(exceptions.length).toBeGreaterThanOrEqual(1);
    // The bank debit is surfaced as an exception rather than being silently
    // accepted as verification of anything.
    expect(
      exceptions.some(
        (e) => e.bankTransactionId !== null || e.type === "BANK_PAYMENT_NOT_RECORDED" || e.type === "UNIDENTIFIED_BANK_TRANSACTION",
      ),
    ).toBe(true);
  });
});

describe("Scenario — manual match confirms when a reviewer decides", () => {
  it("verifies the payable after an explicit manual match", async () => {
    const { payable, payment } = await makePayableWithPayment({ amountCents: 8_000 });
    const { transactions } = await createStatementWithTransactions({
      bankAccountId: fixture.bankAccountId,
      periodStart: new Date(2026, 10, 1),
      periodEnd: new Date(2026, 10, 30),
      transactions: [{ date: new Date(), description: "WIRE OUT", debitCents: 8_000 }],
    });

    await manualMatch(fixture.users.admin.auth, {
      paymentId: payment.id,
      bankTransactionId: transactions[0].id,
      notes: "Verified against the wire confirmation",
    });

    const row = await prisma.payable.findUniqueOrThrow({ where: { id: payable.id } });
    expect(row.verifiedCents).toBe(8_000);
    expect(row.bankStatus).toBe("RECONCILED");
  });
});

describe("Scenario — statement import de-duplicates identical files", () => {
  it("returns the existing statement when the same file hash is imported twice", async () => {
    const preview: StatementPreview = {
      rows: [
        {
          index: 0,
          transactionDate: "2026-11-05",
          postingDate: null,
          description: "RENT NOV",
          debitCents: 10_000,
          creditCents: 0,
          balanceCents: null,
          checkNumber: null,
          reference: null,
          type: "DEBIT",
          fingerprint: "fp-1",
          isInternalTransfer: false,
          errors: [],
        },
      ],
      validCount: 1,
      errorCount: 0,
      duplicateCount: 0,
      totalDebitsCents: 10_000,
      totalCreditsCents: 0,
      openingBalanceCents: null,
      closingBalanceCents: null,
      balanceMismatchCents: null,
      warnings: [],
      mapping: {},
    };

    const base = {
      bankAccountId: fixture.bankAccountId,
      periodStart: new Date(2026, 10, 1),
      periodEnd: new Date(2026, 10, 30),
      openingBalanceCents: null,
      closingBalanceCents: null,
      storedPath: null,
      fileHash: "same-file-hash",
      preview,
    } as const;

    const first = await importStatement(fixture.users.admin.auth, { ...base, fileName: "nov.csv" });
    expect(first.imported).toBe(1);
    expect(await prisma.bankTransaction.count()).toBe(1);

    const second = await importStatement(fixture.users.admin.auth, { ...base, fileName: "nov-copy.csv" });
    expect(second.duplicateFile).toBe(true);
    expect(await prisma.bankStatement.count()).toBe(1);
    expect(await prisma.bankTransaction.count()).toBe(1);
  });
});

describe("Marked-paid bank verification notifications", () => {
  it("alerts when a covered payment is missing and clears the alert after a verified match", async () => {
    const { payment } = await makePayableWithPayment({ amountCents: 10_000 });
    const monthStart = new Date(payment.paymentDate.getFullYear(), payment.paymentDate.getMonth(), 1);
    const monthEnd = new Date(payment.paymentDate.getFullYear(), payment.paymentDate.getMonth() + 1, 0, 23, 59, 59);
    await createStatementWithTransactions({
      bankAccountId: fixture.bankAccountId,
      periodStart: monthStart,
      periodEnd: monthEnd,
      transactions: [{ date: payment.paymentDate, description: "UNRELATED SMALL PURCHASE", debitCents: 777 }],
    });

    await runReconciliation(fixture.users.admin.auth, { companyId: fixture.companyId, bankAccountId: fixture.bankAccountId });
    let result = await listUserNotifications(fixture.users.admin.auth);
    expect(result.unreadCount).toBe(1);
    expect(result.items[0].title).toBe("Marked paid, but not found in bank");
    expect((await listUserNotifications(fixture.users.storeManager.auth)).unreadCount).toBe(1);

    await runReconciliation(fixture.users.admin.auth, { companyId: fixture.companyId, bankAccountId: fixture.bankAccountId });
    result = await listUserNotifications(fixture.users.admin.auth);
    expect(result.items).toHaveLength(1);
    await markNotificationRead(fixture.users.admin.auth, result.items[0].id);
    result = await listUserNotifications(fixture.users.admin.auth);
    expect(result.unreadCount).toBe(0);
    expect(result.items).toHaveLength(1);

    const { transactions } = await createStatementWithTransactions({
      bankAccountId: fixture.bankAccountId,
      periodStart: monthStart,
      periodEnd: monthEnd,
      transactions: [{ date: payment.paymentDate, description: "RENT PAYMENT", debitCents: 10_000 }],
    });
    await manualMatch(fixture.users.admin.auth, {
      paymentId: payment.id,
      bankTransactionId: transactions[0].id,
      notes: "Matched against the uploaded statement",
    });

    result = await listUserNotifications(fixture.users.admin.auth);
    expect(result.unreadCount).toBe(0);
    expect(result.items).toHaveLength(0);
  });
});

describe("Store accounts and month-end matching", () => {
  it("finds a matching debit posted just after month end", async () => {
    const { payment } = await makePayableWithPayment({ method: "CHECK", checkNumber: "1042" });
    await prisma.payment.update({ where: { id: payment.id }, data: { paymentDate: new Date(2026, 10, 30, 12) } });
    await createStatementWithTransactions({
      bankAccountId: fixture.bankAccountId,
      periodStart: new Date(2026, 11, 1),
      periodEnd: new Date(2026, 11, 31),
      transactions: [{ date: new Date(2026, 11, 1, 12), description: "CHECK 1042 RENT", checkNumber: "1042", debitCents: 10_000 }],
    });

    await runReconciliation(fixture.users.admin.auth, { companyId: fixture.companyId, year: 2026, month: 11 });
    expect(await prisma.reconciliationMatch.count({ where: { paymentId: payment.id } })).toBe(1);
  });

  it("excludes transactions from another store even when the check number agrees", async () => {
    const { payment } = await makePayableWithPayment({ method: "CHECK", checkNumber: "1042" });
    await prisma.payment.update({ where: { id: payment.id }, data: { bankAccountId: null } });
    await prisma.bankAccount.update({ where: { id: fixture.bankAccountId }, data: { storeId: fixture.storeB.id } });
    await createStatementWithTransactions({
      bankAccountId: fixture.bankAccountId,
      periodStart: new Date(2026, 10, 1),
      periodEnd: new Date(2026, 10, 30),
      transactions: [{ date: new Date(), description: "CHECK 1042 RENT", checkNumber: "1042", debitCents: 10_000 }],
    });

    await runReconciliation(fixture.users.admin.auth, { companyId: fixture.companyId });
    expect(await prisma.reconciliationMatch.count({ where: { paymentId: payment.id } })).toBe(0);
  });
});

describe("Exception cleanup, statement summary filtering, and payments totals", () => {
  it("resolves bank-side exceptions on manual match, filters statement summaries by period, and totals cash payments", async () => {
    const { verifyCashPayment, reversePayment } = await import("@/server/services/payments");
    const { listPayments } = await import("@/server/services/paymentsQuery");
    const { listStatements, statementSummary } = await import("@/server/services/statementsQuery");
    const { periodStart, periodEnd } = await import("@/lib/dates");

    const { payment } = await makePayableWithPayment({ amountCents: 25_000, method: "ACH" });
    await createStatementWithTransactions({
      bankAccountId: fixture.bankAccountId,
      periodStart: new Date("2026-12-01T00:00:00.000Z"),
      periodEnd: new Date("2026-12-31T23:59:59.999Z"),
      transactions: [
        { date: new Date("2026-12-31T12:00:00.000Z"), description: "UNKNOWN BANK DEBIT", debitCents: 25_000 },
      ],
    });
    const txRow = await prisma.bankTransaction.findFirstOrThrow();

    await prisma.reconciliationException.create({
      data: {
        dedupeKey: `unidentified:${txRow.id}`,
        companyId: fixture.companyId,
        type: "UNIDENTIFIED_BANK_TRANSACTION",
        severity: "MEDIUM",
        status: "OPEN",
        bankTransactionId: txRow.id,
        title: "Unidentified bank transaction",
        description: "Test exception",
      },
    });

    await manualMatch(fixture.users.admin.auth, {
      paymentId: payment.id,
      bankTransactionId: txRow.id,
      notes: "Manual confirmation",
    });

    const openBankExceptions = await prisma.reconciliationException.count({
      where: { bankTransactionId: txRow.id, status: { in: ["OPEN", "IN_REVIEW", "REOPENED"] } },
    });
    expect(openBankExceptions).toBe(0);

    const [decStatements, janStatements, decSummary] = await Promise.all([
      listStatements(fixture.users.admin.auth, fixture.companyId, periodStart(2026, 12), periodEnd(2026, 12)),
      listStatements(fixture.users.admin.auth, fixture.companyId, periodStart(2027, 1), periodEnd(2027, 1)),
      statementSummary(fixture.users.admin.auth, fixture.companyId, periodStart(2026, 12), periodEnd(2026, 12)),
    ]);
    expect(decStatements).toHaveLength(1);
    expect(janStatements).toHaveLength(0);
    expect(decSummary).toMatchObject({ statements: 1, transactions: 1, reconciled: 1, unreconciled: 0 });

    const cashPayable = await createPayable(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      storeId: fixture.storeB.id,
      categoryId: fixture.categories.RENT,
      billingYear: 2026,
      billingMonth: 12,
      dueDate: future(),
      description: "Cash rent",
      amountCents: 10_000,
      source: "MANUAL",
    });
    const cashPayment = await recordPayment(fixture.users.admin.auth, {
      payableIds: [cashPayable.id],
      amountCents: 10_000,
      paymentDate: new Date("2026-12-10T12:00:00.000Z"),
      method: "CASH",
    });
    await verifyCashPayment(fixture.users.admin.auth, cashPayment.id, "Receipt checked");

    const reversedPayable = await createPayable(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      storeId: fixture.storeB.id,
      categoryId: fixture.categories.ELECTRICITY,
      billingYear: 2026,
      billingMonth: 12,
      dueDate: future(),
      description: "Reversed electric",
      amountCents: 5_000,
      source: "MANUAL",
    });
    const badPayment = await recordPayment(fixture.users.admin.auth, {
      payableIds: [reversedPayable.id],
      amountCents: 5_000,
      paymentDate: new Date("2026-12-10T12:00:00.000Z"),
      method: "ACH",
      bankAccountId: fixture.bankAccountId,
    });
    await reversePayment(fixture.users.admin.auth, badPayment.id, "Duplicate entry");

    const paymentList = await listPayments(fixture.users.admin.auth, { companyId: fixture.companyId, pageSize: 1 });
    expect(paymentList.totals).toMatchObject({
      activeCount: 2,
      recordedCents: 35_000,
      verifiedCents: 35_000,
      waitingCents: 0,
    });
    const unreconciled = await listPayments(fixture.users.admin.auth, { companyId: fixture.companyId, unreconciledOnly: true });
    expect(unreconciled.rows).toHaveLength(0);
  });
});
