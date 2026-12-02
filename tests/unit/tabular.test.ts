import { describe, expect, it } from "vitest";
import { parseAmountCell, parseFlexibleDate, parseSpreadsheet } from "@/server/import/tabular";
import { MAX_AMOUNT_CENTS } from "@/lib/money";
import { suggestStatementMapping } from "@/server/services/statements";
import { suggestImportMapping } from "@/lib/imports";

describe("statement cell parsing", () => {
  it("rejects amounts outside the database integer range", () => {
    expect(parseAmountCell("$12.34")).toBe(1234);
    expect(parseAmountCell((MAX_AMOUNT_CENTS + 1) / 100)).toBeNull();
    expect(parseAmountCell("999999999999999999999999")).toBeNull();
  });

  it("reads US and European bank amount formats and debit or credit suffixes", () => {
    expect(parseAmountCell("$1,234.56")).toBe(123456);
    expect(parseAmountCell("1.234,56 EUR")).toBe(123456);
    expect(parseAmountCell("1.234,56 CR")).toBe(123456);
    expect(parseAmountCell("1,234.56 DR")).toBe(-123456);
    expect(parseAmountCell("(42.10)")).toBe(-4210);
  });

  it("suggests common bank statement and general import columns", () => {
    expect(suggestStatementMapping(["Transaction Date", "Merchant Name", "Withdrawals", "Deposits", "Available Balance"])).toMatchObject({
      date: 0,
      description: 1,
      debit: 2,
      credit: 3,
      balance: 4,
    });
    expect(suggestImportMapping("employees", ["Full Name", "Store Location", "Hourly Pay", "Employee ID"])).toMatchObject({
      name: 0,
      store: 1,
      hourlyRate: 2,
      employeeNumber: 3,
    });
  });

  it("finds a bank transaction header below account metadata", async () => {
    const table = await parseSpreadsheet(
      Buffer.from("Account Summary,Operating Checking\nAs of,12/02/2026\nTransaction Date,Merchant Name,Withdrawals,Deposits\n12/01/2026,Internet,$89.99,\n12/02/2026,Store deposit,,$100.00\n"),
      "statement.csv",
      ["transaction date", "description", "withdrawal", "deposit"],
    );

    expect(table.headers).toEqual(["Transaction Date", "Merchant Name", "Withdrawals", "Deposits"]);
    expect(table.rows).toHaveLength(2);
  });

  it("rejects impossible dates while accepting valid statement date formats", () => {
    expect(parseFlexibleDate("2026-02-31")).toBeNull();
    expect(parseFlexibleDate("2024-02-29")?.getDate()).toBe(29);
    expect(parseFlexibleDate("11/30/2026")?.getDate()).toBe(30);
  });
});
