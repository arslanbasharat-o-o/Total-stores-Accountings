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
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(["Import data", "Instructions"]);
  });

  it("keeps the salary template aligned with salary import mapping", async () => {
    const buffer = await buildSalaryTemplate();
    const parsed = await parseSpreadsheet(buffer, "salaries.xlsx");
    const expectedHeaders = SALARY_COLUMNS.map((column) => column.label);

    expect(parsed.headers).toEqual(expectedHeaders);
    expect(parsed.rows).toEqual([]);
    const mapping = suggestSalaryMapping(parsed.headers);
    for (const field of SALARY_COLUMNS.filter((column) => column.required)) {
      expect(mapping[field.field], `${field.field} should map from its sample header`).toBe(expectedHeaders.indexOf(field.label));
    }

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(["Salary Upload", "Instructions"]);
  });
});
