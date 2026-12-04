import ExcelJS from "exceljs";
import { IMPORT_FIELDS, type ImportEntity } from "@/lib/imports";

const ENTITY_LABELS: Record<ImportEntity, string> = {
  stores: "Stores",
  storeDetails: "Store details",
  employees: "Employees",
  recurring: "Regular bills",
  payables: "Bills",
  payments: "Payments",
  paymentDetails: "Store payment details",
};

const FIELD_NOTES: Partial<Record<ImportEntity, Record<string, string>>> = {
  paymentDetails: {
    storeAddress: "Enter the address of a store already in the app.",
    operatingBankAccount: "Enter the ZM account used by this store. Keep leading zeroes.",
  },
  storeDetails: {
    storeAddress: "Used to match this row to a store already in the system.",
    rentAmount: "Monthly amount in dollars. Use the regular expense flow to create a bill.",
  },
  stores: {
    state: "Required. Use a US state code (TX) or the full state name.",
    status: "Use Active, Inactive, or Closed.",
    openingDate: "Use YYYY-MM-DD.",
  },
  employees: {
    salaryType: "Use Hourly or Fixed. Hourly employees need an hourly rate.",
    fixedSalary: "Monthly amount in dollars. Use this for Fixed pay.",
    hourlyRate: "Amount per hour in dollars. Use this for Hourly pay.",
    status: "Use Active, On leave, or Terminated.",
    employmentStartDate: "Use YYYY-MM-DD.",
  },
  recurring: {
    expenseType: "Use Fixed, Variable, or One-time.",
    amount: "Required for fixed bills; leave blank for variable bills without a default.",
    frequency: "Use Weekly, Monthly, Quarterly, Semiannual, or Annual.",
    dueDay: "Day of the month from 1 to 31.",
    startDate: "Use YYYY-MM-DD.",
    endDate: "Use YYYY-MM-DD or leave blank.",
  },
  payables: {
    amount: "Enter the amount in dollars, such as 125.00.",
    dueDate: "Use YYYY-MM-DD.",
    billingPeriod: "Use MM/YYYY, such as 12/2026.",
  },
  payments: {
    amount: "Enter the amount in dollars, such as 125.00.",
    paymentDate: "Use YYYY-MM-DD.",
    method: "Use ACH, Check, Wire, Cash, Card, or Other.",
  },
};

function noteFor(entity: ImportEntity, fieldKey: string, required: boolean): string {
  const specific = FIELD_NOTES[entity]?.[fieldKey];
  if (specific) return specific;
  return required ? "Required for every row." : "Optional. Leave blank if it does not apply.";
}

export async function buildImportTemplate(entity: ImportEntity): Promise<Buffer> {
  const fields = IMPORT_FIELDS[entity];
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Total Stores Management";
  workbook.subject = `${ENTITY_LABELS[entity]} import template`;
  workbook.title = `${ENTITY_LABELS[entity]} import template`;
  workbook.created = new Date();

  const data = workbook.addWorksheet("Import data");
  data.views = [{ state: "frozen", ySplit: 1 }];
  data.columns = fields.map((field) => ({
    header: field.label,
    key: field.key,
    width: Math.max(16, Math.min(34, field.label.length + 8)),
  }));
  if (entity === "paymentDetails") {
    for (const key of ["operatingBankAccount", "landlordBankAccount", "landlordBankRouting"]) data.getColumn(key).numFmt = "@";
  }
  data.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: fields.length } };
  data.getRow(1).height = 28;
  data.getRow(1).eachCell((cell, columnNumber) => {
    const field = fields[columnNumber - 1];
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: field.required ? "FF2E67FF" : "FF0E142B" },
    };
    cell.alignment = { vertical: "middle", wrapText: true };
    cell.note = field.required ? "Required field" : "Optional field";
  });

  const guide = workbook.addWorksheet("Instructions");
  guide.columns = [{ width: 30 }, { width: 14 }, { width: 78 }];
  guide.mergeCells("A1:C1");
  guide.getCell("A1").value = `${ENTITY_LABELS[entity]} import template`;
  guide.getCell("A1").font = { bold: true, size: 16, color: { argb: "FF0E142B" } };
  guide.addRow(["Before uploading", "", "Keep the headers in Import data unchanged. Add one record per row and remove empty rows."]);
  guide.addRow(["Amounts", "", "Enter money in dollars, not cents. Dates should use YYYY-MM-DD unless a column note says otherwise."]);
  guide.addRow(["Required columns", "", fields.filter((field) => field.required).map((field) => field.label).join(", ") || "None"]);
  guide.addRow([]);
  guide.addRow(["Column", "Required", "How to fill it in"]);
  const header = guide.getRow(6);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0E142B" } };
  for (const field of fields) {
    guide.addRow([field.label, field.required ? "Yes" : "No", noteFor(entity, field.key, Boolean(field.required))]);
  }
  guide.eachRow((row) => {
    row.alignment = { vertical: "top", wrapText: true };
  });

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
