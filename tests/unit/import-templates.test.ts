import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { IMPORT_FIELDS, type ImportEntity, suggestImportMapping } from "@/lib/imports";
import { buildImportTemplate } from "@/server/import/templates";
import { parseSpreadsheet } from "@/server/import/tabular";
import { buildSalaryTemplate, SALARY_COLUMNS, suggestSalaryMapping } from "@/server/services/salary";

const entities: ImportEntity[] = ["stores", "employees", "recurring", "payables", "payments"];

describe("downloadable import templates", () => {
  it.each(entities)("keeps the %s template aligned with its importer", async (entity) => {
    const buffer = await buildImportTemplate(entity);
    const parsed = await parseSpreadsheet(buffer, `${entity}.xlsx`, IMPORT_FIELDS[entity].flatMap((field) => field.aliases));
    const expectedHeaders = IMPORT_FIELDS[entity].map((field) => field.label);

    expect(parsed.headers).toEqual(expectedHeaders);
    expect(parsed.rows).toEqual([]);
    const mapping = suggestImportMapping(entity, parsed.headers);
    for (const field of IMPORT_FIELDS[entity].filter((item) => item.required)) {
      expect(mapping[field.key], `${entity}.${field.key} should map from its sample header`).toBe(expectedHeaders.indexOf(field.label));
    }

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(["Import data", "Example", "Instructions"]);
  });

  it("keeps the salary template aligned with salary import mapping", async () => {
    const buffer = await buildSalaryTemplate();
    const parsed = await parseSpreadsheet(buffer, "salaries.xlsx");
    const expectedHeaders = SALARY_COLUMNS.map((column) => column.label);

    expect(parsed.headers).toEqual(expectedHeaders);
    expect(parsed.headers).not.toContain("Salary Year");
    expect(parsed.headers).not.toContain("Net Salary Payable");
    expect(parsed.headers).toContain("Salary Month");
    expect(parsed.rows).toEqual([]);
    const mapping = suggestSalaryMapping(parsed.headers);
    for (const field of SALARY_COLUMNS.filter((column) => column.required)) {
      expect(mapping[field.field], `${field.field} should map from its sample header`).toBe(expectedHeaders.indexOf(field.label));
    }

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(["Salary Upload", "Example", "Instructions"]);
  });

  it("disambiguates regional LA and NM store headers without confusing store and landlord accounts", () => {
    const laHeaders = [
      "Location addresss", "VIdapay", "EIN", "Col3", "Col4",
      "LL Rents", "Bank name", "Bank Account", "Routing", "LL Information", "Rent",
      "Electricity LINK", "Electricity LOGIN", "Electricity ACC", "Internet Provider", "Internet Acc", "Store ID",
    ];
    const laMapping = suggestImportMapping("stores", laHeaders);
    expect(laMapping.landlordPayee).toBe(laHeaders.indexOf("LL Rents"));
    expect(laMapping.landlordBankName).toBe(laHeaders.indexOf("Bank name"));
    expect(laMapping.landlordBankAccount).toBe(laHeaders.indexOf("Bank Account"));
    expect(laMapping.landlordBankRouting).toBe(laHeaders.indexOf("Routing"));
    expect(laMapping.operatingBankAccount).toBeUndefined();

    const nmHeaders = [
      "STORE ADDRESS", "EIN", "Company Name", "Bank acc nu", "Routing number",
      "LL BANK", "LL Routing", "LL Bank name", "Rent", "Store ID", "PNM account ELEC", "NMG Account GAS",
    ];
    const nmMapping = suggestImportMapping("stores", nmHeaders);
    expect(nmMapping.operatingBankAccount).toBe(nmHeaders.indexOf("Bank acc nu"));
    expect(nmMapping.landlordBankName).toBe(nmHeaders.indexOf("LL Bank name"));
    expect(nmMapping.landlordBankAccount).toBe(nmHeaders.indexOf("LL BANK"));
    expect(nmMapping.gasAccount).toBe(nmHeaders.indexOf("NMG Account GAS"));
  });
});
