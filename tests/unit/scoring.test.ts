import { describe, expect, it } from "vitest";
import {
  scoreCandidate,
  type ScoringPayment,
  type ScoringTransaction,
} from "@/server/services/reconciliation";

const D = (y: number, m: number, d: number) => new Date(y, m - 1, d);

function payment(overrides: Partial<ScoringPayment> = {}): ScoringPayment {
  return {
    id: "payment-1",
    amountCents: 10_000,
    verifiedCents: 0,
    paymentDate: D(2026, 11, 5),
    method: "ACH",
    checkNumber: null,
    achReference: null,
    transactionRef: null,
    bankAccountId: "bank-1",
    vendorNames: [],
    employeeName: null,
    accountNumbers: [],
    storeCodes: [],
    storeNames: [],
    categories: [],
    ...overrides,
  };
}

function transaction(overrides: Partial<ScoringTransaction> = {}): ScoringTransaction {
  return {
    id: "tx-1",
    bankAccountId: "bank-1",
    transactionDate: D(2026, 11, 6),
    postingDate: null,
    description: "PAYMENT",
    debitCents: 10_000,
    reconciledCents: 0,
    checkNumber: null,
    reference: null,
    isInternalTransfer: false,
    ...overrides,
  };
}

const options = { toleranceDays: 60 };

describe("scoreCandidate — amount matching", () => {
  it("scores an exact amount but does not treat amount alone as strong evidence", () => {
    const score = scoreCandidate(payment(), transaction(), options);
    expect(score.amountExact).toBe(true);
    expect(score.score).toBe(52); // 40 exact + 12 within 3 days
    expect(score.strongEvidence).toBe(false);
    expect(score.reasons).toContain("Exact amount");
  });

  it("gives lower credit when the transaction is larger than the payment", () => {
    const score = scoreCandidate(payment({ amountCents: 5_000 }), transaction({ debitCents: 10_000 }), options);
    expect(score.amountExact).toBe(false);
    expect(score.reasons).toContain("Amount fits within transaction");
  });

  it("gives minimal credit when the transaction is smaller than the payment", () => {
    const score = scoreCandidate(payment({ amountCents: 10_000 }), transaction({ debitCents: 5_000 }), options);
    expect(score.amountExact).toBe(false);
    expect(score.reasons).toContain("Partial amount available");
  });
});

describe("scoreCandidate — strong evidence", () => {
  it("matches a check number exactly", () => {
    const score = scoreCandidate(
      payment({ method: "CHECK", checkNumber: "1042" }),
      transaction({ description: "CHECK 1042", checkNumber: "1042" }),
      options,
    );
    expect(score.strongEvidence).toBe(true);
    expect(score.reasons.some((r) => r.includes("Check number"))).toBe(true);
    expect(score.score).toBeGreaterThanOrEqual(70);
  });

  it("finds an ACH reference inside the description", () => {
    const score = scoreCandidate(
      payment({ achReference: "TRC998877" }),
      transaction({ description: "ACH TRC998877 RENT" }),
      options,
    );
    expect(score.strongEvidence).toBe(true);
    expect(score.reasons.some((r) => r.includes("Reference"))).toBe(true);
  });

  it("finds a store code in the description", () => {
    const score = scoreCandidate(
      payment({ storeCodes: ["STORE-001"] }),
      transaction({ description: "RENT STORE001 NOV" }),
      options,
    );
    expect(score.strongEvidence).toBe(true);
    expect(score.reasons.some((r) => r.includes("Store reference"))).toBe(true);
  });

  it("finds vendor and account-number evidence", () => {
    const vendorScore = scoreCandidate(
      payment({ vendorNames: ["ACME Property"] }),
      transaction({ description: "ACME PROPERTY RENT" }),
      options,
    );
    expect(vendorScore.strongEvidence).toBe(true);

    const accountScore = scoreCandidate(
      payment({ accountNumbers: ["778899"] }),
      transaction({ description: "PMT ACCT 778899" }),
      options,
    );
    expect(accountScore.strongEvidence).toBe(true);
  });

  it("matches partial employee name tokens and InstPmntOUT descriptions", () => {
    const score = scoreCandidate(
      payment({ employeeName: "Rogelio Macias", method: "ACH" }),
      transaction({ description: "InstPmntOUT ROGELIO 12/02 x2562" }),
      options,
    );
    expect(score.strongEvidence).toBe(true);
    expect(score.score).toBeGreaterThanOrEqual(55);
    expect(score.reasons).toContain("Employee name part found in description");
  });
});

describe("scoreCandidate — date handling", () => {
  it("penalises transactions outside the configured tolerance", () => {
    const score = scoreCandidate(
      payment({ paymentDate: D(2026, 1, 1) }),
      transaction({ transactionDate: D(2026, 11, 6) }),
      options,
    );
    expect(score.dateDiff).toBeGreaterThan(options.toleranceDays);
    expect(score.reasons).toContain("Outside date tolerance");
    expect(score.score).toBeLessThan(40);
  });

  it("prefers the closer of transaction and posting dates", () => {
    const score = scoreCandidate(
      payment({ paymentDate: D(2026, 11, 5) }),
      transaction({ transactionDate: D(2026, 11, 5), postingDate: D(2026, 11, 20) }),
      options,
    );
    expect(score.dateDiff).toBe(0);
  });
});

describe("ambiguity: identical amounts are not automatically safe", () => {
  it("gives two identical-amount candidates the same score with no strong evidence", () => {
    const a = scoreCandidate(payment(), transaction({ id: "tx-a", description: "DEBIT A" }), options);
    const b = scoreCandidate(payment(), transaction({ id: "tx-b", description: "DEBIT B" }), options);
    expect(a.score).toBe(b.score);
    expect(a.strongEvidence).toBe(false);
    expect(b.strongEvidence).toBe(false);
  });
});
