import { describe, expect, it } from "vitest";
import { derivePayableStatus, type PayableStatusFields } from "@/lib/status";

function payable(overrides: Partial<PayableStatusFields> = {}): PayableStatusFields {
  return {
    obligationStatus: "UPCOMING",
    paymentStatus: "UNPAID",
    bankStatus: "UNRECONCILED",
    totalAmountCents: 10000,
    paidCents: 0,
    verifiedCents: 0,
    cashVerifiedCents: 0,
    reversedCents: 0,
    ...overrides,
  };
}

describe("derivePayableStatus", () => {
  it("shows an obligation awaiting a variable amount", () => {
    expect(derivePayableStatus(payable({ obligationStatus: "AWAITING_AMOUNT" }))).toBe("AWAITING_AMOUNT");
  });

  it("shows upcoming / due / overdue from the obligation stage", () => {
    expect(derivePayableStatus(payable({ obligationStatus: "UPCOMING" }))).toBe("UPCOMING");
    expect(derivePayableStatus(payable({ obligationStatus: "DUE" }))).toBe("DUE");
    expect(derivePayableStatus(payable({ obligationStatus: "OVERDUE" }))).toBe("OVERDUE");
  });

  it("marks paid is NOT the same as bank verified", () => {
    const status = derivePayableStatus(
      payable({ obligationStatus: "OVERDUE", paymentStatus: "PAID", paidCents: 10000 }),
    );
    expect(status).toBe("MARKED_PAID");
    expect(status).not.toBe("BANK_VERIFIED");
  });

  it("requires full verified amount before showing bank verified", () => {
    expect(
      derivePayableStatus(
        payable({
          paymentStatus: "PAID",
          paidCents: 10000,
          bankStatus: "RECONCILED",
          verifiedCents: 6000,
        }),
      ),
    ).toBe("PARTIALLY_BANK_VERIFIED");

    expect(
      derivePayableStatus(
        payable({
          paymentStatus: "PAID",
          paidCents: 10000,
          bankStatus: "RECONCILED",
          verifiedCents: 10000,
        }),
      ),
    ).toBe("BANK_VERIFIED");
  });

  it("distinguishes cash-evidence verification from a bank match", () => {
    expect(
      derivePayableStatus(
        payable({
          paymentStatus: "PAID",
          paidCents: 10000,
          bankStatus: "CASH_EVIDENCE_VERIFIED",
          cashVerifiedCents: 10000,
        }),
      ),
    ).toBe("CASH_EVIDENCE_VERIFIED");
  });

  it("shows partial payment before full settlement", () => {
    expect(derivePayableStatus(payable({ paymentStatus: "PARTIALLY_PAID", paidCents: 4000 }))).toBe(
      "PARTIALLY_PAID",
    );
  });

  it("prioritises cancellation, duplication and mismatch flags", () => {
    expect(derivePayableStatus(payable({ cancelledAt: new Date() }))).toBe("CANCELLED");
    expect(derivePayableStatus(payable({ duplicateSuspected: true }))).toBe("DUPLICATE_SUSPECTED");
    expect(derivePayableStatus(payable({ paymentMismatch: true }))).toBe("PAYMENT_MISMATCH");
  });

  it("shows a reversal when no money remains allocated", () => {
    expect(
      derivePayableStatus(
        payable({ obligationStatus: "OVERDUE", paymentStatus: "REVERSED", reversedCents: 10000, paidCents: 0 }),
      ),
    ).toBe("PAYMENT_REVERSED");
  });
});