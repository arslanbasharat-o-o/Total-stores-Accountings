import { describe, expect, it } from "vitest";
import { dashboardPaymentAmounts, dashboardPaymentStageCounts } from "@/server/services/reports";

describe("dashboard payment stage counts", () => {
  it("keeps a recorded payment on a zero-value payable out of confirmed", () => {
    const payable = {
      hasAmount: true,
      totalAmountCents: 0,
      paidCents: 55_000,
      verifiedCents: 0,
      cashVerifiedCents: 0,
    };

    expect(dashboardPaymentAmounts(payable)).toEqual({ recordedCents: 55_000, confirmedCents: 0, waitingCents: 55_000 });
    expect(dashboardPaymentStageCounts([payable])).toEqual({ total: 1, notPaid: 0, waiting: 1, confirmed: 0 });
  });

  it("confirms fully verified payments against a positive payable", () => {
    const payable = {
      hasAmount: true,
      totalAmountCents: 100_000,
      paidCents: 50_000,
      verifiedCents: 50_000,
      cashVerifiedCents: 0,
    };

    expect(dashboardPaymentAmounts(payable)).toEqual({ recordedCents: 50_000, confirmedCents: 50_000, waitingCents: 0 });
    expect(dashboardPaymentStageCounts([payable])).toEqual({ total: 1, notPaid: 0, waiting: 0, confirmed: 1 });
  });

  it("counts a verified payment on a zero-value payable as confirmed", () => {
    const payable = {
      hasAmount: true,
      totalAmountCents: 0,
      paidCents: 55_000,
      verifiedCents: 0,
      cashVerifiedCents: 55_000,
    };

    expect(dashboardPaymentAmounts(payable)).toEqual({ recordedCents: 55_000, confirmedCents: 55_000, waitingCents: 0 });
    expect(dashboardPaymentStageCounts([payable])).toEqual({ total: 1, notPaid: 0, waiting: 0, confirmed: 1 });
  });
});
