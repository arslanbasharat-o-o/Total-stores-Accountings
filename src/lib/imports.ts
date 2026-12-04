export type ImportEntity = "stores" | "storeDetails" | "employees" | "recurring" | "payables" | "payments" | "paymentDetails";

export interface ImportField {
  key: string;
  label: string;
  aliases: string[];
  required?: boolean;
  sensitive?: boolean;
}

export const STORE_DETAIL_FIELDS: ImportField[] = [
  { key: "taxId", label: "EIN", aliases: ["ein", "tax id", "employer identification number"], sensitive: true },
  { key: "paymentProvider", label: "Payment provider", aliases: ["payment provider", "processor name"], sensitive: true },
  { key: "paymentProviderAccount", label: "Provider account ID", aliases: ["tsp id", "tspid", "vida pay", "vidapay", "vikpay", "provider account id", "processor id"], sensitive: true },
  { key: "operatingBankName", label: "Store bank name", aliases: ["operating bank name", "store bank name"], sensitive: true },
  { key: "operatingBankAccount", label: "Store bank account", aliases: ["bank account", "operating bank account", "store bank account", "account number", "acc no", "bank acc nu"], sensitive: true },
  { key: "operatingBankRouting", label: "Store bank routing", aliases: ["routing", "routing number", "routing no", "bank routing"], sensitive: true },
  { key: "landlordContact", label: "Landlord contact", aliases: ["landlord contact", "ll contact", "ll poc"], sensitive: true },
  { key: "landlordInfo", label: "Landlord contact details", aliases: ["landlord info", "ll info", "landlord contact info", "ll information"], sensitive: true },
  { key: "landlordPayee", label: "Landlord or rent payee", aliases: ["landlord / rent payee", "landlord rent payee", "rent payee", "landlord", "company / landlord name", "company name", "ll rents"], sensitive: true },
  { key: "landlordBankName", label: "Landlord bank name", aliases: ["ll bank", "landlord bank", "landlord bank name", "bank name"], sensitive: true },
  { key: "landlordBankAccount", label: "Landlord bank account", aliases: ["ll acc", "landlord account", "landlord bank account", "ll bank acc"], sensitive: true },
  { key: "landlordBankRouting", label: "Landlord bank routing", aliases: ["ll routing", "landlord routing", "landlord bank routing", "ll rounting"], sensitive: true },
  { key: "rentAmount", label: "Monthly rent", aliases: ["rent", "monthly rent", "rent amount"] },
  { key: "securityProvider", label: "Security provider", aliases: ["security provider", "alarm provider"], sensitive: true },
  { key: "securityAccount", label: "Security account", aliases: ["adt", "adt account", "security account"], sensitive: true },
  { key: "electricityProvider", label: "Electricity provider", aliases: ["electricity provider", "electric provider", "power provider", "electricity provider portal", "electricity link"], sensitive: true },
  { key: "electricityAccount", label: "Electricity account", aliases: ["electricity account", "electric account", "power account", "tep account", "electricity acc", "pnm account elec"], sensitive: true },
  { key: "internetProvider", label: "Internet provider", aliases: ["internet provider", "internet provider portal"], sensitive: true },
  { key: "internetAccount", label: "Internet account", aliases: ["internet account", "internet acc", "cox", "verizon wifi"], sensitive: true },
  { key: "spectrumAccount", label: "Spectrum account", aliases: ["spectrum account", "spectrum acc no", "spectrum account number"], sensitive: true },
  { key: "spectrumPassword", label: "Spectrum password", aliases: ["spectrum password", "spectrum pass"], sensitive: true },
  { key: "intercomPin", label: "Intercom PIN", aliases: ["intercom pin", "inter pin", "door pin"], sensitive: true },
  { key: "notes", label: "Notes", aliases: ["notes", "comments"], sensitive: true },
];

export const PAYMENT_DETAIL_FIELDS = [
  { key: "storeAddress", label: "Store Address", aliases: ["store address", "address", "location address"], required: true },
  { key: "operatingBankAccount", label: "ZM Bank Account", aliases: ["zm bank account", "operating bank account", "store bank account", "bank account"], sensitive: true },
  { key: "landlordContact", label: "Landlord Contact", aliases: ["landlord contact", "ll contact", "ll poc"], sensitive: true },
  { key: "landlordBankAccount", label: "Landlord Bank Account", aliases: ["landlord bank account", "ll acc", "ll bank acc"], sensitive: true },
  { key: "landlordBankRouting", label: "Landlord Routing", aliases: ["landlord routing", "landlord bank routing", "ll routing"], sensitive: true },
  { key: "landlordBankName", label: "Landlord Bank Name", aliases: ["landlord bank name", "landlord bank", "ll bank"], sensitive: true },
] satisfies ImportField[];

export const IMPORT_FIELDS: Record<ImportEntity, ImportField[]> = {
  stores: [
    { key: "name", label: "Store name", aliases: ["store", "store name", "location", "location name"] },
    { key: "code", label: "Store code", aliases: ["store code", "location code", "code", "store id"] },
    { key: "storeNumber", label: "Store number", aliases: ["store number", "store no", "location number"] },
    { key: "addressLine1", label: "Address", aliases: ["address", "address line 1", "street address", "store address", "location address", "location addresss"] },
    { key: "city", label: "City", aliases: ["city", "town"] },
    { key: "state", label: "State", aliases: ["state", "province", "region"] },
    { key: "postalCode", label: "Postal code", aliases: ["postal code", "zip", "zip code"] },
    { key: "country", label: "Country", aliases: ["country"] },
    { key: "phone", label: "Phone", aliases: ["phone", "phone number", "telephone", "store phone"] },
    { key: "email", label: "Email", aliases: ["email", "email address"] },
    { key: "status", label: "Status", aliases: ["status", "store status"] },
    { key: "openingDate", label: "Opening date", aliases: ["opening date", "opened", "start date"] },
    { key: "notes", label: "Notes", aliases: ["notes", "comments"] },
    ...STORE_DETAIL_FIELDS.map((field) => field.key === "notes"
      ? { ...field, key: "privateNotes", label: "Memo", aliases: ["memo", "private notes"] }
      : field),
  ],
  storeDetails: [
    { key: "storeAddress", label: "Store address", aliases: ["store address", "location address", "location addresss", "address", "store location"], required: true },
    { key: "store", label: "Store name or code", aliases: ["store", "store name", "store code", "location"] },
    ...STORE_DETAIL_FIELDS,
  ],
  employees: [
    { key: "name", label: "Employee name", aliases: ["employee", "employee name", "emp name", "name", "full name"], required: true },
    { key: "store", label: "Store", aliases: ["store", "store name", "location", "location name"], required: true },
    { key: "employeeNumber", label: "Employee number", aliases: ["employee number", "employee id", "employee no", "staff id"] },
    { key: "email", label: "Email", aliases: ["email", "email address"] },
    { key: "phone", label: "Phone", aliases: ["phone", "phone number", "telephone"] },
    { key: "address", label: "Address", aliases: ["address", "home address", "street address"], sensitive: true },
    { key: "status", label: "Status", aliases: ["status", "employment status"] },
    { key: "salaryType", label: "Pay type", aliases: ["pay type", "salary type", "employment type", "hourly or salary"] },
    { key: "fixedSalary", label: "Monthly salary", aliases: ["monthly salary", "salary", "fixed salary", "monthly pay"] },
    { key: "hourlyRate", label: "Hourly rate", aliases: ["hourly rate", "rate per hour", "hourly pay", "hr rate"] },
    { key: "paymentMethod", label: "Payment method", aliases: ["payment method", "pay method"] },
    { key: "bankName", label: "Bank name", aliases: ["bank", "bank name"] },
    { key: "ssn", label: "SSN", aliases: ["ssn", "social security number", "social security no"], sensitive: true },
    { key: "dateOfBirth", label: "Date of birth", aliases: ["date of birth", "birth date", "dob"], sensitive: true },
    { key: "bankAccount", label: "Bank account number", aliases: ["bank account", "bank account number", "account number", "acc no"], sensitive: true },
    { key: "bankRouting", label: "Bank routing number", aliases: ["bank routing", "bank routing number", "routing number", "routing no"], sensitive: true },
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
  paymentDetails: PAYMENT_DETAIL_FIELDS,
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
  const used = new Set<number>();
  for (const field of IMPORT_FIELDS[entity]) {
    const aliases = field.aliases.map(normalize);
    const exact = normalized.findIndex((header, index) => !used.has(index) && aliases.includes(header));
    if (exact >= 0) {
      used.add(exact);
      mapping[field.key] = exact;
      continue;
    }
  }
  for (const field of IMPORT_FIELDS[entity]) {
    if (mapping[field.key] !== undefined || entity === "stores" || field.sensitive) continue;
    const aliases = field.aliases.map(normalize);
    const partialMatches = normalized.flatMap((header, index) => !used.has(index) && aliases.some((alias) => header.length >= 4 && header.includes(alias)) ? [index] : []);
    if (partialMatches.length === 1) {
      mapping[field.key] = partialMatches[0];
      used.add(partialMatches[0]);
    }
  }
  return mapping;
}
