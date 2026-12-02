import { describe, expect, it } from "vitest";
import {
  MoneyError,
  allocateProportionally,
  centsToMajorString,
  formatCents,
  parseAdjustmentToCents,
  parseAmountToCents,
  sumCents,
} from "@/lib/money";

describe("parseAmountToCents", () => {
  it("parses plain decimals into exact cents", () => {
    expect(parseAmountToCents("10.99")).toBe(1099);
    expect(parseAmountToCents("0.01")).toBe(1);
    expect(parseAmountToCents("100")).toBe(10000);
  });

  it("strips currency symbols and thousands separators", () => {
    expect(parseAmountToCents("$1,234.56")).toBe(123456);
    expect(parseAmountToCents(" 1 234.5 ")).toBe(123450);
  });

  it("parses numbers without binary floating point drift", () => {
    expect(parseAmountToCents(1234.5)).toBe(123450);
    expect(parseAmountToCents(0.1 + 0.2)).toBe(30);
  });

  it("rejects negative, malformed and over-precise input", () => {
    expect(() => parseAmountToCents("-1.00")).toThrow(MoneyError);
    expect(() => parseAmountToCents("1.234")).toThrow(MoneyError);
    expect(() => parseAmountToCents("abc")).toThrow(MoneyError);
    expect(() => parseAmountToCents("")).toThrow(MoneyError);
  });
});

describe("parseAdjustmentToCents", () => {
  it("accepts signed adjustments", () => {
    expect(parseAdjustmentToCents("-25.00")).toBe(-2500);
    expect(parseAdjustmentToCents(-25)).toBe(-2500);
    expect(parseAdjustmentToCents("25.00")).toBe(2500);
  });
});

describe("sumCents", () => {
  it("adds integers exactly", () => {
    expect(sumCents([1, 2, 3])).toBe(6);
    expect(sumCents([])).toBe(0);
  });

  it("rejects non-integer cents", () => {
    expect(() => sumCents([1.5])).toThrow(MoneyError);
  });
});

describe("allocateProportionally", () => {
  it("always sums exactly to the total", () => {
    const parts = allocateProportionally(100, [1, 1, 1]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(100);
    expect(parts).toEqual([34, 33, 33]);
  });

  it("handles zero weights by splitting evenly", () => {
    const parts = allocateProportionally(10, [0, 0, 0]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(10);
  });

  it("weights allocations by capacity", () => {
    const parts = allocateProportionally(1000, [300, 700]);
    expect(parts).toEqual([300, 700]);
  });
});

describe("formatting", () => {
  it("formats cents as currency", () => {
    expect(formatCents(123456)).toBe("$1,234.56");
    expect(formatCents(-500)).toBe("-$5.00");
    expect(formatCents(null)).toBe("—");
  });

  it("converts cents back to a major-unit input string", () => {
    expect(centsToMajorString(123456)).toBe("1234.56");
    expect(centsToMajorString(5)).toBe("0.05");
  });
});