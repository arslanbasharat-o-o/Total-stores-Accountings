import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/errors";
import { parseAmountCell, parseFlexibleDate, parseMonthYear, parseSpreadsheet } from "@/server/import/tabular";
import { redactSensitiveText } from "@/server/security/private-fields";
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
    expect(parseMonthYear(new Date(2026, 11, 1))).toEqual({ year: 2026, month: 12 });
    expect(parseMonthYear(new Date("2026-12-01T00:00:00.000Z"))).toEqual({ year: 2026, month: 12 });
    expect(parseMonthYear("2026-13")).toBeNull();
  });

  it("reads XLSX sheets with blank merged cells, formulas, and trailing formatted columns", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Payroll");
    ws.addRow(["Salary details 12/7/2026", null, null]);
    ws.mergeCells("A1:C1");
    ws.addRow([null, null, null]);
    ws.mergeCells("A2:C2");
    ws.addRow(["Employee Name", "Store Name", "Net Salary"]);
    ws.addRow(["Alice", "Store 1", { formula: "500+500", result: 1000 }]);
    ws.getRow(4).getCell(220).border = { bottom: { style: "thin" } };

    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const table = await parseSpreadsheet(buf, "Salary details 12.7.2026.xlsx", ["employee name", "store name", "net salary"]);

    expect(table.headers).toEqual(["Employee Name", "Store Name", "Net Salary"]);
    expect(table.rows).toEqual([["Alice", "Store 1", 1000]]);
  });

  it("throws a 400 ApiError instead of a 500 error for unreadable workbooks", async () => {
    await expect(parseSpreadsheet(Buffer.from("not-a-valid-xlsx"), "broken.xlsx")).rejects.toBeInstanceOf(ApiError);
    await expect(parseSpreadsheet(Buffer.from("not-a-valid-xlsx"), "broken.xlsx")).rejects.toMatchObject({ status: 400 });
  });

  it("redacts SSNs and account numbers from raw extraction text while preserving amounts and dates", () => {
    const clean = redactSensitiveText("Karla Nunez\t123-45-6789\tAccount: 9876543210\t2026-12-04\t1297.50\t87031");
    expect(clean).not.toContain("123-45-6789");
    expect(clean).not.toContain("9876543210");
    expect(clean).toContain("2026-12-04");
    expect(clean).toContain("1297.50");
    expect(clean).toContain("87031");
  });
});
