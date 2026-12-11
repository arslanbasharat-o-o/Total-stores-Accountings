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

const EXAMPLE_VALUES: Partial<Record<ImportEntity, Record<string, string | number>>> = {
  stores: {
    name: "Downtown Store", code: "ST-001", storeNumber: "001", addressLine1: "100 Main Street", city: "Dallas", state: "TX", postalCode: "75201", country: "US", phone: "214-555-0100", email: "store@example.com", status: "Active", openingDate: "2026-01-15", notes: "Example row — replace before upload",
  },
  storeDetails: {
    storeAddress: "100 Main Street, Dallas, TX 75201", store: "Downtown Store", rentAmount: "2500.00", notes: "Example row — replace before upload",
  },
  employees: {
    name: "Alex Morgan", store: "Downtown Store", state: "TX", city: "Dallas", sourceSheet: "Texas", employeeNumber: "EMP-001", email: "alex@example.com", phone: "214-555-0101", address: "200 Oak Avenue", status: "Active", salaryType: "Fixed", fixedSalary: "4200.00", paymentMethod: "ACH", bankName: "Example Bank", bankAccountLast4: "4242", employmentStartDate: "2026-01-15", notes: "Example row — replace before upload",
  },
  recurring: {
    name: "Monthly rent", store: "Downtown Store", category: "RENT", expenseType: "Fixed", amount: "2500.00", frequency: "Monthly", dueDay: 1, startDate: "2026-01-01", vendor: "Example Property LLC", paymentMethod: "ACH", notes: "Example row — replace before upload",
  },
  payables: {
    store: "Downtown Store", category: "RENT", description: "December rent", amount: "2500.00", dueDate: "2026-12-01", invoiceNumber: "INV-1001", invoiceDate: "2026-11-25", billingMonth: 12, billingYear: 2026, billingPeriod: "12/2026", vendor: "Example Property LLC", notes: "Example row — replace before upload",
  },
  payments: {
    payable: "INV-1001", amount: "2500.00", paymentDate: "2026-12-01", method: "ACH", bankAccount: "Operating", transactionRef: "BANK-1001", memo: "December rent",
  },
  paymentDetails: {
    storeAddress: "100 Main Street, Dallas, TX 75201", operatingBankAccount: "Example operating account", landlordContact: "Example Property LLC", landlordBankName: "Example Bank", landlordBankAccount: "Example landlord account", landlordBankRouting: "Example routing",
  },
};

const VALIDATION_FORMULAS: Partial<Record<ImportEntity, Record<string, string>>> = {
  stores: { status: '"Active,Inactive,Closed"' },
  employees: { status: '"Active,On leave,Terminated"', salaryType: '"Fixed,Hourly"', paymentMethod: '"ACH,Check,Wire,Cash,Card,Other"' },
  recurring: { expenseType: '"Fixed,Variable,One-time"', frequency: '"Weekly,Monthly,Quarterly,Semiannual,Annual"', paymentMethod: '"ACH,Check,Wire,Cash,Card,Other"' },
  payments: { method: '"ACH,Check,Wire,Cash,Card,Other"' },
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

  const validationFormulas = VALIDATION_FORMULAS[entity] ?? {};
  for (let rowNumber = 2; rowNumber <= 200; rowNumber += 1) {
    for (const [fieldKey, formula] of Object.entries(validationFormulas)) {
      const columnNumber = fields.findIndex((field) => field.key === fieldKey) + 1;
      if (columnNumber > 0) {
        data.getCell(rowNumber, columnNumber).dataValidation = { type: "list", allowBlank: true, formulae: [formula] };
      }
    }
  }

  const example = workbook.addWorksheet("Example", { views: [{ state: "frozen", ySplit: 1 }] });
  example.columns = fields.map((field) => ({
    header: field.label,
    key: field.key,
    width: Math.max(16, Math.min(34, field.label.length + 8)),
  }));
  example.addRow(fields.map((field) => EXAMPLE_VALUES[entity]?.[field.key] ?? ""));
  example.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: fields.length } };
  example.getRow(1).height = 28;
  example.getRow(1).eachCell((cell, columnNumber) => {
    const field = fields[columnNumber - 1];
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: field.required ? "FF147D64" : "FF1C2F4A" } };
    cell.alignment = { vertical: "middle", wrapText: true };
  });
  example.getRow(2).eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8F3EF" } };
    cell.alignment = { vertical: "top", wrapText: true };
  });

  const guide = workbook.addWorksheet("Instructions");
  guide.columns = [{ width: 30 }, { width: 14 }, { width: 78 }];
  guide.mergeCells("A1:C1");
  guide.getCell("A1").value = `${ENTITY_LABELS[entity]} import template`;
  guide.getCell("A1").font = { bold: true, size: 16, color: { argb: "FF0E142B" } };
  guide.addRow(["Before uploading", "", "Keep the headers in Import data unchanged. Add one record per row and remove empty rows. Use Example as a reference only; do not upload it."]);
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
