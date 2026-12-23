import { describe, expect, it } from "vitest";
import { salaryBreakdownDifferenceCents } from "@/lib/salary-difference";

describe("salary breakdown difference", () => {
  it("shows the source pay component gap in integer cents", () => {
    expect(salaryBreakdownDifferenceCents({
      regularCents: 158_891,
      overtimeCents: null,
      bonusCents: null,
      commissionCents: 12_933,
      chargebackCents: null,
      deductionsCents: null,
      netSalaryCents: 93_200,
    })).toBe(78_624);
  });

  it("returns zero when the pay components match net salary", () => {
    expect(salaryBreakdownDifferenceCents({
      regularCents: 100_000,
      overtimeCents: null,
      bonusCents: null,
      commissionCents: 5_000,
      chargebackCents: null,
      deductionsCents: 5_000,
      netSalaryCents: 100_000,
    })).toBe(0);
  });

  it("does not infer a difference from deductions without an earnings breakdown", () => {
    expect(salaryBreakdownDifferenceCents({
      regularCents: null,
      overtimeCents: null,
      bonusCents: null,
      commissionCents: null,
      chargebackCents: 10_000,
      deductionsCents: null,
      netSalaryCents: 160_000,
    })).toBeNull();
  });
});
