export interface TableColumnDefinition {
  id: string;
  label: string;
  sensitive?: boolean;
}

export interface TableColumnGroup {
  key: string;
  label: string;
  columns: TableColumnDefinition[];
}

export const TABLE_COLUMN_CATALOG: TableColumnGroup[] = [
  {
    key: "payables.rent",
    label: "Expenses · Rent",
    columns: [
      { id: "Store", label: "Store" },
      { id: "Total", label: "Total" },
      { id: "Due", label: "Due" },
      { id: "Remaining", label: "Remaining" },
      { id: "Period", label: "Period" },
      { id: "Status", label: "Status" },
      { id: "Landlord", label: "Landlord" },
      { id: "Landlord contact", label: "Landlord contact", sensitive: true },
      { id: "Landlord bank", label: "Landlord bank", sensitive: true },
      { id: "Landlord bank account", label: "Landlord bank account", sensitive: true },
      { id: "Routing", label: "Routing", sensitive: true },
      { id: "Actions", label: "Actions" },
    ],
  },
  {
    key: "payables.utilities",
    label: "Expenses · Electricity, Internet & Other",
    columns: [
      { id: "Store", label: "Store" },
      { id: "Category", label: "Category" },
      { id: "Total", label: "Total" },
      { id: "Paid", label: "Paid" },
      { id: "Due", label: "Due" },
      { id: "Remaining", label: "Remaining" },
      { id: "Period", label: "Period" },
      { id: "Status", label: "Status" },
      { id: "Provider", label: "Provider" },
      { id: "Account #", label: "Account #", sensitive: true },
      { id: "Login / Info", label: "Login / Info", sensitive: true },
      { id: "Landlord / Payee", label: "Landlord / Payee" },
      { id: "Bank / Account", label: "Bank / Account", sensitive: true },
      { id: "Other info", label: "Other info", sensitive: true },
      { id: "Actions", label: "Actions" },
    ],
  },
  {
    key: "salaries",
    label: "Salaries",
    columns: [
      { id: "Employee", label: "Employee" },
      { id: "Rate", label: "Rate", sensitive: true },
      { id: "Store", label: "Store" },
      { id: "Pay period", label: "Pay period" },
      { id: "Hours", label: "Hours" },
      { id: "Regular", label: "Regular" },
      { id: "Overtime", label: "Overtime" },
      { id: "Bonus", label: "Bonus" },
      { id: "Commission", label: "Commission" },
      { id: "Chargeback", label: "Chargeback" },
      { id: "Deductions", label: "Deductions" },
      { id: "Net payable", label: "Net payable" },
      { id: "Difference", label: "Difference" },
      { id: "Due", label: "Due" },
      { id: "Payment", label: "Payment" },
      { id: "Bank match", label: "Bank match" },
      { id: "Actions", label: "Actions" },
    ],
  },
  {
    key: "payments",
    label: "Payments · Recorded",
    columns: [
      { id: "Reference", label: "Reference" },
      { id: "Date", label: "Date" },
      { id: "Payee", label: "Payee" },
      { id: "Store", label: "Store" },
      { id: "Expense", label: "Expense" },
      { id: "Method", label: "Method" },
      { id: "Amount", label: "Amount" },
      { id: "Confirmed", label: "Confirmed" },
      { id: "Status", label: "Status" },
      { id: "Actions", label: "Actions" },
    ],
  },
  {
    key: "payables_to_pay",
    label: "Payments · Expenses to pay",
    columns: [
      { id: "Store", label: "Store" },
      { id: "Expense", label: "Expense" },
      { id: "Category", label: "Category" },
      { id: "Due", label: "Due" },
      { id: "Total", label: "Total" },
      { id: "Remaining", label: "Remaining" },
      { id: "Status", label: "Status" },
      { id: "Actions", label: "Actions" },
    ],
  },
  {
    key: "cash",
    label: "Cash management",
    columns: [
      { id: "Store", label: "Store" },
      { id: "Date", label: "Date" },
      { id: "Cash", label: "Cash" },
      { id: "Adnan cash", label: "Adnan cash" },
      { id: "Employee cash", label: "Employee cash" },
      { id: "Expenses", label: "Expenses" },
      { id: "Expected cash", label: "Expected cash" },
      { id: "Cash count", label: "Cash count" },
      { id: "Over / short", label: "Over / short" },
      { id: "Status", label: "Status" },
      { id: "Picked up", label: "Picked up" },
      { id: "Picked up by", label: "Picked up by" },
      { id: "Notes", label: "Notes" },
      { id: "Updated by", label: "Updated by" },
      { id: "Actions", label: "Actions" },
    ],
  },
  {
    key: "bank_accounts",
    label: "Bank accounts",
    columns: [
      { id: "Account", label: "Account" },
      { id: "Bank", label: "Bank" },
      { id: "Account #", label: "Account #", sensitive: true },
      { id: "Type", label: "Type" },
      { id: "Store", label: "Store" },
      { id: "Statements", label: "Statements" },
      { id: "Status", label: "Status" },
      { id: "Actions", label: "Actions" },
    ],
  },
  {
    key: "statements",
    label: "Statements",
    columns: [
      { id: "Account", label: "Account" },
      { id: "Bank", label: "Bank" },
      { id: "Account #", label: "Account #", sensitive: true },
      { id: "File", label: "File" },
      { id: "Period", label: "Period" },
      { id: "Opening", label: "Opening" },
      { id: "Closing", label: "Closing" },
      { id: "Transactions", label: "Transactions" },
      { id: "Status", label: "Status" },
      { id: "Uploaded", label: "Uploaded" },
      { id: "Uploaded by", label: "Uploaded by" },
      { id: "Actions", label: "Actions" },
    ],
  },
  {
    key: "stores",
    label: "Stores",
    columns: [
      { id: "Store ID", label: "Store ID" },
      { id: "Name", label: "Name" },
      { id: "City", label: "City" },
      { id: "State", label: "State" },
      { id: "Address", label: "Address" },
      { id: "ZIP", label: "ZIP" },
      { id: "Employees", label: "Employees" },
      { id: "Expenses", label: "Expenses" },
      { id: "Status", label: "Status" },
      { id: "Actions", label: "Actions" },
    ],
  },
  {
    key: "employees",
    label: "Employees",
    columns: [
      { id: "Name", label: "Name" },
      { id: "State", label: "State" },
      { id: "Phone", label: "Phone" },
      { id: "Email", label: "Email" },
      { id: "Store", label: "Store" },
      { id: "Pay type", label: "Pay type" },
      { id: "Rate / salary", label: "Rate / salary", sensitive: true },
      { id: "Payment method", label: "Payment method" },
      { id: "Bank", label: "Bank", sensitive: true },
      { id: "Account", label: "Account", sensitive: true },
      { id: "Bank verification", label: "Bank verification" },
      { id: "Start date", label: "Start date" },
      { id: "Status", label: "Status" },
      { id: "Documents", label: "Documents" },
      { id: "Actions", label: "Actions" },
    ],
  },
];

const CATALOG_MAP = new Map(TABLE_COLUMN_CATALOG.map((group) => [group.key, group]));

export type ColumnPermissionsMap = Record<string, string[]>;

export function sanitizeColumnPermissions(input: unknown): ColumnPermissionsMap | null {
  if (input === null || input === undefined) return null;
  if (typeof input !== "object" || Array.isArray(input)) return null;
  const result: ColumnPermissionsMap = {};
  for (const [key, rawCols] of Object.entries(input as Record<string, unknown>)) {
    const def = CATALOG_MAP.get(key);
    if (!def || !Array.isArray(rawCols)) continue;
    const valid = new Set(def.columns.map((c) => c.id));
    const filtered = rawCols.filter((c): c is string => typeof c === "string" && valid.has(c));
    result[key] = [...new Set(filtered)];
  }
  return Object.keys(result).length ? result : null;
}

export function mergeColumnPermissions(
  roleColumns: ColumnPermissionsMap | null | undefined,
  userOverrides: ColumnPermissionsMap | null | undefined,
): ColumnPermissionsMap | null {
  if (!roleColumns && !userOverrides) return null;
  return { ...(roleColumns ?? {}), ...(userOverrides ?? {}) };
}
