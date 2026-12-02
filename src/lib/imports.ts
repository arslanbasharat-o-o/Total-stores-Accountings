export type ImportEntity = "stores" | "employees" | "recurring" | "payables" | "payments";

export interface ImportField {
  key: string;
  label: string;
  aliases: string[];
  required?: boolean;
}

export const IMPORT_FIELDS: Record<ImportEntity, ImportField[]> = {
  stores: [
    { key: "name", label: "Store name", aliases: ["store", "store name", "location", "location name"], required: true },
    { key: "code", label: "Store code", aliases: ["store code", "location code", "code", "store id"] },
    { key: "storeNumber", label: "Store number", aliases: ["store number", "store no", "location number"] },
    { key: "addressLine1", label: "Address", aliases: ["address", "address line 1", "street address"] },
    { key: "city", label: "City", aliases: ["city", "town"] },
    { key: "state", label: "State", aliases: ["state", "province", "region"], required: true },
    { key: "postalCode", label: "Postal code", aliases: ["postal code", "zip", "zip code"] },
    { key: "country", label: "Country", aliases: ["country"] },
    { key: "phone", label: "Phone", aliases: ["phone", "phone number", "telephone"] },
    { key: "email", label: "Email", aliases: ["email", "email address"] },
    { key: "status", label: "Status", aliases: ["status", "store status"] },
    { key: "openingDate", label: "Opening date", aliases: ["opening date", "opened", "start date"] },
    { key: "notes", label: "Notes", aliases: ["notes", "comments"] },
  ],
  employees: [
    { key: "name", label: "Employee name", aliases: ["employee", "employee name", "name", "full name"], required: true },
    { key: "store", label: "Store", aliases: ["store", "store name", "location", "location name"], required: true },
    { key: "employeeNumber", label: "Employee number", aliases: ["employee number", "employee id", "employee no", "staff id"] },
    { key: "email", label: "Email", aliases: ["email", "email address"] },
    { key: "phone", label: "Phone", aliases: ["phone", "phone number", "telephone"] },
    { key: "address", label: "Address", aliases: ["address", "home address", "street address"] },
    { key: "status", label: "Status", aliases: ["status", "employment status"] },
    { key: "salaryType", label: "Pay type", aliases: ["pay type", "salary type", "employment type", "hourly or salary"] },
    { key: "fixedSalary", label: "Monthly salary", aliases: ["monthly salary", "salary", "fixed salary", "monthly pay"] },
    { key: "hourlyRate", label: "Hourly rate", aliases: ["hourly rate", "rate per hour", "hourly pay"] },
    { key: "paymentMethod", label: "Payment method", aliases: ["payment method", "pay method"] },
    { key: "bankName", label: "Bank name", aliases: ["bank", "bank name"] },
    { key: "payrollRef", label: "Payroll reference", aliases: ["payroll reference", "payroll id", "payroll ref"] },
    { key: "bankAccountLast4", label: "Bank account last 4", aliases: ["bank account last 4", "account last 4", "last four digits"] },
    { key: "employmentStartDate", label: "Start date", aliases: ["start date", "hire date", "employment start", "employment start date"] },
    { key: "notes", label: "Notes", aliases: ["notes", "comments"] },
  ],
  recurring: [
    { key: "name", label: "Expense name", aliases: ["expense", "expense name", "template name", "name", "description"], required: true },
    { key: "store", label: "Store", aliases: ["store", "store name", "location", "location name"], required: true },
    { key: "category", label: "Category", aliases: ["category", "expense category", "category code"], required: true },
    { key: "expenseType", label: "Expense type", aliases: ["expense type", "type"] },
    { key: "amount", label: "Default amount", aliases: ["amount", "default amount", "monthly amount", "cost"] },
    { key: "frequency", label: "Frequency", aliases: ["frequency", "billing frequency", "recurrence"] },
    { key: "dueDay", label: "Due day", aliases: ["due day", "day due", "day of month"] },
    { key: "startDate", label: "Start date", aliases: ["start date", "effective date"] },
    { key: "endDate", label: "End date", aliases: ["end date", "stop date"] },
    { key: "vendor", label: "Vendor", aliases: ["vendor", "vendor name", "supplier"] },
    { key: "paymentMethod", label: "Payment method", aliases: ["payment method", "pay method"] },
    { key: "bankAccount", label: "Bank account", aliases: ["bank account", "account nickname", "payment account"] },
    { key: "accountReference", label: "Account reference", aliases: ["account reference", "account number", "reference"] },
    { key: "expectedDescription", label: "Expected bank description", aliases: ["expected description", "bank description", "statement description"] },
    { key: "notes", label: "Notes", aliases: ["notes", "comments"] },
  ],
  payables: [
    { key: "store", label: "Store", aliases: ["store", "store name", "location", "location name"], required: true },
    { key: "category", label: "Category", aliases: ["category", "expense category", "category code"], required: true },
    { key: "description", label: "Bill description", aliases: ["description", "bill description", "expense", "vendor description"], required: true },
    { key: "amount", label: "Amount", aliases: ["amount", "bill amount", "total", "invoice total"] },
    { key: "dueDate", label: "Due date", aliases: ["due date", "payment due", "due"] , required: true },
    { key: "invoiceNumber", label: "Invoice number", aliases: ["invoice number", "invoice no", "invoice", "bill number", "reference"] },
    { key: "invoiceDate", label: "Invoice date", aliases: ["invoice date", "bill date"] },
    { key: "billingMonth", label: "Billing month", aliases: ["billing month", "period month", "month"] },
    { key: "billingYear", label: "Billing year", aliases: ["billing year", "period year", "year"] },
    { key: "billingPeriod", label: "Billing period", aliases: ["billing period", "period", "billing month and year", "month and year"] },
    { key: "vendor", label: "Vendor", aliases: ["vendor", "vendor name", "supplier"] },
    { key: "employee", label: "Employee", aliases: ["employee", "employee name", "staff name"] },
    { key: "notes", label: "Notes", aliases: ["notes", "comments"] },
  ],
  payments: [
    { key: "payable", label: "Bill / invoice number", aliases: ["invoice number", "invoice no", "bill number", "payable", "bill id"], required: true },
    { key: "amount", label: "Payment amount", aliases: ["payment amount", "amount paid", "amount", "paid"] , required: true },
    { key: "paymentDate", label: "Payment date", aliases: ["payment date", "date paid", "date", "paid date"], required: true },
    { key: "method", label: "Payment method", aliases: ["payment method", "method", "type"] },
    { key: "bankAccount", label: "Bank account", aliases: ["bank account", "account nickname", "payment account"] },
    { key: "checkNumber", label: "Check number", aliases: ["check number", "check no", "cheque number"] },
    { key: "achReference", label: "ACH reference", aliases: ["ach reference", "ach trace", "trace number"] },
    { key: "transactionRef", label: "Bank transaction reference", aliases: ["transaction reference", "transaction id", "bank reference", "confirmation number"] },
    { key: "memo", label: "Memo", aliases: ["memo", "notes", "comments"] },
  ],
};

export function suggestImportMapping(entity: ImportEntity, headers: string[]): Record<string, number> {
  const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  const normalized = headers.map(normalize);
  const mapping: Record<string, number> = {};
  for (const field of IMPORT_FIELDS[entity]) {
    const aliases = field.aliases.map(normalize);
    const exact = normalized.findIndex((header) => aliases.includes(header));
    if (exact >= 0) {
      mapping[field.key] = exact;
      continue;
    }
    const partial = normalized.findIndex((header) => aliases.some((alias) => header.includes(alias) || alias.includes(header)));
    if (partial >= 0) mapping[field.key] = partial;
  }
  return mapping;
}
