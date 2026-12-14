import { describe, expect, it } from "vitest";
import { normalizeFinancialInstitutionName } from "@/lib/financial-institution";

describe("normalizeFinancialInstitutionName", () => {
  it("normalizes uppercase and lowercase names with consistent spacing", () => {
    expect(normalizeFinancialInstitutionName("  BANK   OF AMERICA ")).toBe("Bank of America");
    expect(normalizeFinancialInstitutionName("wells fargo bank")).toBe("Wells Fargo Bank");
  });

  it("preserves common acronyms and legal suffixes", () => {
    expect(normalizeFinancialInstitutionName("PNC BANK, N.A.")).toBe("PNC Bank, N.A.");
    expect(normalizeFinancialInstitutionName("DBA CITY POINT LLC")).toBe("DBA City Point LLC");
  });

  it("keeps the spelling of already mixed-case institution names", () => {
    expect(normalizeFinancialInstitutionName("JPMorgan Chase Bank")).toBe("JPMorgan Chase Bank");
  });
});
