import { describe, expect, it } from "vitest";
import { dashboardPaymentStageCounts } from "@/server/services/reports";

describe("dashboard payment stage counts", () => {
  it("keeps a recorded payment on a zero-value payable out of confirmed", () => {
    expect(dashboardPaymentStageCounts([{
      hasAmount: true,
      totalAmountCents: 0,
      paidCents: 55_000,
      verifiedCents: 0,
      cashVerifiedCents: 0,
    }])).toEqual({ total: 1, notPaid: 0, waiting: 1, confirmed: 0 });
  });

  it("confirms fully verified payments against a positive payable", () => {
    expect(dashboardPaymentStageCounts([{
      hasAmount: true,
      totalAmountCents: 100_000,
      paidCents: 50_000,
      verifiedCents: 50_000,
      cashVerifiedCents: 0,
    }])).toEqual({ total: 1, notPaid: 0, waiting: 0, confirmed: 1 });
  });
});
