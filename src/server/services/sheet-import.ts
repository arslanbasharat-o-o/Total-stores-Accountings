import { createHash } from "crypto";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { parseDateOnly } from "@/lib/dates";
import { MAX_AMOUNT_CENTS } from "@/lib/money";
import { PERMISSIONS } from "@/lib/constants";
import { canAccessStore, hasPermission, type AuthUser } from "@/lib/auth/access";
import { parseAmountCell, parseFlexibleDate, parseMonthName, parseMonthYear } from "@/server/import/tabular";
import { assertCompanyAccess } from "@/server/access";
import { createEmployee, createRecurring, createStore } from "@/server/services/masterData";
import { createPayable } from "@/server/services/payables";
import { recordPayment } from "@/server/services/payments";
import { mergeStoreBusinessDetails } from "@/server/services/store-business-profile";
import { IMPORT_FIELDS, type ImportEntity } from "@/lib/imports";

const PERMISSION_BY_ENTITY: Record<ImportEntity, string> = {
  stores: PERMISSIONS.STORE_MANAGE,
  storeDetails: PERMISSIONS.STORE_DETAILS_MANAGE,
  employees: PERMISSIONS.EMPLOYEE_MANAGE,
  recurring: PERMISSIONS.RECURRING_MANAGE,
  payables: PERMISSIONS.PAYABLE_CREATE,
  payments: PERMISSIONS.PAYMENT_CREATE,
};

const MAX_IMPORT_ROWS = 1_000;

export interface SheetImportInput {
  companyId: string;
  entity: ImportEntity;
  headers: string[];
  rows: unknown[][];
  mapping: Record<string, number>;
  defaultStoreId?: string;
}

interface RowResult {
  rowNumber: number;
  status: "created" | "skipped" | "error";
  message: string;
}

const text = (value: unknown) => value === null || value === undefined ? "" : String(value).trim();
const key = (value: unknown) => text(value).toLowerCase().replace(/\s+/g, " ");

function validateInput(input: SheetImportInput) {
  if (!Array.isArray(input.headers) || input.headers.length === 0 || input.headers.length > 200 || !input.headers.every((header) => typeof header === "string")) {
    throw new ApiError(400, "Sheet columns are invalid", "invalid_table");
  }
  if (!Array.isArray(input.rows) || input.rows.length > MAX_IMPORT_ROWS || input.rows.some((row) => !Array.isArray(row) || row.length > input.headers.length)) {
    throw new ApiError(400, `Sheets must contain between 1 and ${MAX_IMPORT_ROWS.toLocaleString()} data rows`, "invalid_table");
  }
  if (!input.mapping || typeof input.mapping !== "object" || Array.isArray(input.mapping)) throw new ApiError(400, "Column mapping is invalid", "invalid_mapping");
  const allowed = new Set(IMPORT_FIELDS[input.entity].map((field) => field.key));
  for (const [field, index] of Object.entries(input.mapping)) {
    if (!allowed.has(field) || !Number.isInteger(index) || index < 0 || index >= input.headers.length) {
      throw new ApiError(400, "Column mapping is invalid", "invalid_mapping");
    }
  }
  const missing = IMPORT_FIELDS[input.entity].filter((field) =>
    field.required && input.mapping[field.key] === undefined && !(field.key === "store" && input.defaultStoreId),
  );
  if (missing.length) throw new ApiError(400, `Choose a column for ${missing.map(({ label }) => label).join(", ")}`, "missing_mapping");
}

function selected(row: unknown[], mapping: Record<string, number>, field: string): unknown {
  const index = mapping[field];
  return index === undefined ? undefined : row[index];
}

function dateValue(value: unknown, label: string, required = false): string | null {
  if (value === null || value === undefined || text(value) === "") {
    if (required) throw new ApiError(400, `${label} is required`, "invalid_date");
    return null;
  }
  const parsed = parseFlexibleDate(value);
  if (!parsed) throw new ApiError(400, `${label} is not a valid date`, "invalid_date");
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`;
}

function amountValue(value: unknown, label: string, required = false): number | null {
  if (value === null || value === undefined || text(value) === "") {
    if (required) throw new ApiError(400, `${label} is required`, "invalid_amount");
    return null;
  }
  const amount = parseAmountCell(value);
  if (amount === null || amount <= 0 || amount > MAX_AMOUNT_CENTS) throw new ApiError(400, `${label} must be a positive amount`, "invalid_amount");
  return amount;
}

function enumChoice(value: unknown, values: Record<string, string>, fallback: string): string {
  if (!text(value)) return fallback;
  const normalized = text(value).toLowerCase().replace(/[^a-z]/g, "");
  const found = Object.entries(values).find(([alias]) => alias.replace(/[^a-z]/g, "") === normalized);
  if (!found) throw new ApiError(400, `“${text(value)}” is not a supported value`, "invalid_enum");
  return found[1];
}

const paymentMethods: Record<string, string> = {
  check: "CHECK", cheque: "CHECK", ach: "ACH", eft: "ACH", electronictransfer: "ACH",
  creditcard: "CREDIT_CARD", debitcard: "DEBIT_CARD", wire: "WIRE", wiretransfer: "WIRE",
  cash: "CASH", online: "ONLINE", other: "OTHER",
};

function stableImportCode(companyId: string, value: string, prefix: string) {
  return `${prefix}-${createHash("sha256").update(`${companyId}:${key(value)}`).digest("hex").slice(0, 20).toUpperCase()}`;
}

function findNamed<T extends { id: string; name: string }>(items: T[], value: unknown, label: string): T {
  const wanted = key(value);
  if (!wanted) throw new ApiError(400, `${label} is required`, "invalid");
  const matches = items.filter((item) => key(item.name) === wanted || key(item.id) === wanted || ("code" in item && key((item as T & { code: string }).code) === wanted));
  if (matches.length === 0) throw new ApiError(400, `Could not find ${label.toLowerCase()} “${text(value)}”`, "unmatched_reference");
  if (matches.length > 1) throw new ApiError(400, `More than one ${label.toLowerCase()} matches “${text(value)}”; use its exact ID`, "ambiguous_reference");
  return matches[0];
}

function addressKey(value: string) {
  return value.toLowerCase()
    .replace(/\b(st|street)\b/g, "street")
    .replace(/\b(rd|road)\b/g, "road")
    .replace(/\b(ave|avenue)\b/g, "avenue")
    .replace(/\b(blvd|boulevard)\b/g, "boulevard")
    .replace(/\b(dr|drive)\b/g, "drive")
    .replace(/\b(ln|lane)\b/g, "lane")
    .replace(/\b(ct|court)\b/g, "court")
    .replace(/\b(hwy|highway)\b/g, "highway")
    .replace(/\b(pkwy|parkway)\b/g, "parkway")
    .replace(/\b(n|north)\b/g, "north")
    .replace(/\b(s|south)\b/g, "south")
    .replace(/\b(e|east)\b/g, "east")
    .replace(/\b(w|west)\b/g, "west")
    .replace(/[^a-z0-9]/g, "");
}

function resolveStoreByAddress(
  stores: { id: string; name: string; addressLine1: string | null; addressLine2: string | null; city: string | null; state: string | null; postalCode: string | null }[],
  address: string,
) {
  const wanted = addressKey(address);
  if (!wanted) throw new ApiError(400, "Store address is required to match this row", "invalid_store_address");
  const matches = stores.filter((store) => {
    const parts = [store.addressLine1, store.addressLine2, store.city, store.state, store.postalCode].filter(Boolean) as string[];
    const combined = addressKey(parts.join(" "));
    if (!combined) return false;
    if (combined === wanted || combined.includes(wanted) || wanted.includes(combined)) return true;
    const street = addressKey(store.addressLine1 ?? "");
    const city = addressKey(store.city ?? "");
    const state = addressKey(store.state ?? "");
    const postalCode = addressKey(store.postalCode ?? "");
    return Boolean(
      street &&
      wanted.includes(street) &&
      (!city || wanted.includes(city)) &&
      (!state || wanted.includes(state)) &&
      (!postalCode || wanted.includes(postalCode)),
    );
  });
  if (!matches.length) throw new ApiError(400, "No store matches this address. Add or correct the store location first.", "unmatched_store_address");
  if (matches.length > 1) throw new ApiError(400, "More than one store matches this address. Map a store name or code column.", "ambiguous_store_address");
  return matches[0];
}

function parseBoolean(value: unknown, fallback = true): boolean {
  if (value === null || value === undefined || text(value) === "") return fallback;
  const normalized = key(value);
  if (["yes", "true", "1", "active", "enabled"].includes(normalized)) return true;
  if (["no", "false", "0", "inactive", "disabled"].includes(normalized)) return false;
  throw new ApiError(400, `“${text(value)}” is not a valid yes/no value`, "invalid_boolean");
}

export async function importSheetRows(user: AuthUser, input: SheetImportInput) {
  if (!Object.hasOwn(IMPORT_FIELDS, input.entity)) throw new ApiError(400, "Choose a supported import type", "invalid_import_type");
  if (!hasPermission(user, PERMISSION_BY_ENTITY[input.entity])) throw new ApiError(403, "You do not have permission to import this data", "forbidden");
  assertCompanyAccess(user, input.companyId);
  validateInput(input);

  const [stores, categories, vendors, bankAccounts, employees, payables] = await Promise.all([
    prisma.store.findMany({ where: { companyId: input.companyId }, select: { id: true, name: true, code: true, storeNumber: true, currency: true, addressLine1: true, addressLine2: true, city: true, state: true, postalCode: true } }),
    prisma.expenseCategory.findMany({ where: { active: true }, select: { id: true, name: true, code: true } }),
    prisma.vendor.findMany({ where: { companyId: input.companyId, active: true }, select: { id: true, name: true, code: true } }),
    prisma.bankAccount.findMany({ where: { companyId: input.companyId, active: true }, select: { id: true, nickname: true, last4: true, storeId: true } }),
    prisma.employee.findMany({ where: { store: { companyId: input.companyId } }, select: { id: true, name: true, employeeNumber: true, storeId: true } }),
    prisma.payable.findMany({ where: { companyId: input.companyId }, select: { id: true, invoiceNumber: true, storeId: true, vendorId: true, cancelledAt: true } }),
  ]);
  if (input.defaultStoreId && !stores.some((store) => store.id === input.defaultStoreId)) {
    throw new ApiError(400, "The selected store is not available for this company", "invalid_store");
  }
  if (input.defaultStoreId) {
    const selectedStore = stores.find((store) => store.id === input.defaultStoreId)!;
    if (!canAccessStore(user, selectedStore.id)) throw new ApiError(403, "You do not have access to the selected store", "store_forbidden");
  }

  const results: RowResult[] = [];
  const importedDetailStores = new Set<string>();
  for (let index = 0; index < input.rows.length; index += 1) {
    const row = input.rows[index];
    const rowNumber = index + 2;
    if (!row.some((cell) => text(cell))) continue;
    try {
      const get = (field: string) => selected(row, input.mapping, field);
      if (input.entity === "stores") {
        const name = text(get("name"));
        if (!name) throw new ApiError(400, "Store name is required", "invalid");
        const code = text(get("code")) || stableImportCode(input.companyId, `${name}|${text(get("city"))}|${text(get("postalCode"))}`, "SHEET");
        const duplicate = await prisma.store.findFirst({ where: { companyId: input.companyId, code }, select: { id: true } });
        if (duplicate) { results.push({ rowNumber, status: "skipped", message: `Store code ${code} already exists` }); continue; }
        await createStore(user, {
          companyId: input.companyId, code, name, storeNumber: text(get("storeNumber")), addressLine1: text(get("addressLine1")),
          city: text(get("city")), state: text(get("state")), postalCode: text(get("postalCode")), country: text(get("country")),
          phone: text(get("phone")), email: text(get("email")), status: enumChoice(get("status"), { active: "ACTIVE", open: "ACTIVE", inactive: "INACTIVE", closed: "CLOSED" }, "ACTIVE"),
          openingDate: dateValue(get("openingDate"), "Opening date"), notes: text(get("notes")),
        });
      } else if (input.entity === "employees") {
        const name = text(get("name"));
        const store = text(get("store"))
          ? findNamed(stores, get("store"), "Store")
          : input.defaultStoreId
            ? findNamed(stores, input.defaultStoreId, "Store")
            : findNamed(stores, get("store"), "Store");
        if (!name) throw new ApiError(400, "Employee name is required", "invalid");
        const employeeNumber = text(get("employeeNumber")) || stableImportCode(input.companyId, `${store.id}|${text(get("email")) || name}`, "SHEET-EMP");
        const duplicate = await prisma.employee.findUnique({ where: { employeeNumber }, select: { id: true } });
        if (duplicate) { results.push({ rowNumber, status: "skipped", message: `Employee number ${employeeNumber} already exists` }); continue; }
        const hourlyRateCents = amountValue(get("hourlyRate"), "Hourly rate");
        const fixedSalaryCents = amountValue(get("fixedSalary"), "Monthly salary");
        const inferredSalaryType = text(get("salaryType")) || (hourlyRateCents !== null ? "HOURLY" : "FIXED");
        const privateEmployeeFields = Object.fromEntries(
          (["ssn", "dateOfBirth", "bankAccount", "bankRouting"] as const).flatMap((field) => {
            const value = text(get(field));
            return input.mapping[field] === undefined || !value ? [] : [[field, value]];
          }),
        );
        await createEmployee(user, {
          name, storeId: store.id, employeeNumber, email: text(get("email")), phone: text(get("phone")),
          address: text(get("address")),
          status: enumChoice(get("status"), { active: "ACTIVE", leave: "ON_LEAVE", onleave: "ON_LEAVE", terminated: "TERMINATED", inactive: "TERMINATED" }, "ACTIVE"),
          salaryType: enumChoice(inferredSalaryType, { hourly: "HOURLY", hourlybased: "HOURLY", fixed: "FIXED", salary: "FIXED", monthly: "FIXED" }, "FIXED"),
          fixedSalaryCents, hourlyRateCents, paymentMethod: text(get("paymentMethod")) ? enumChoice(get("paymentMethod"), paymentMethods, "ACH") : null,
          bankName: text(get("bankName")),
          payrollRef: text(get("payrollRef")), bankAccountLast4: text(get("bankAccountLast4")),
          ...privateEmployeeFields,
          employmentStartDate: dateValue(get("employmentStartDate"), "Employment start date"), notes: text(get("notes")),
        });
      } else if (input.entity === "storeDetails") {
        const address = text(get("storeAddress"));
        const store = text(get("store"))
          ? findNamed(stores, get("store"), "Store")
          : resolveStoreByAddress(stores, address);
        if (!address && !text(get("store"))) throw new ApiError(400, "Store address is required to match this row", "invalid_store_address");
        if (importedDetailStores.has(store.id)) throw new ApiError(400, "This store appears more than once in the workbook", "duplicate_store_details");
        importedDetailStores.add(store.id);
        const providerHeader = input.mapping.paymentProviderAccount === undefined ? "" : input.headers[input.mapping.paymentProviderAccount];
        const securityHeader = input.mapping.securityAccount === undefined ? "" : input.headers[input.mapping.securityAccount];
        await mergeStoreBusinessDetails(user, store.id, {
          taxId: text(get("taxId")),
          paymentProvider: text(get("paymentProvider")) || (/^vikpay$/i.test(providerHeader) ? "Vikpay" : /^tsp id$/i.test(providerHeader) ? "TSP" : ""),
          paymentProviderAccount: text(get("paymentProviderAccount")),
          operatingBankName: text(get("operatingBankName")),
          operatingBankAccount: text(get("operatingBankAccount")),
          operatingBankRouting: text(get("operatingBankRouting")),
          landlordContact: text(get("landlordContact")),
          landlordInfo: text(get("landlordInfo")),
          landlordPayee: text(get("landlordPayee")),
          landlordBankName: text(get("landlordBankName")),
          landlordBankAccount: text(get("landlordBankAccount")),
          landlordBankRouting: text(get("landlordBankRouting")),
          rentAmount: text(get("rentAmount")),
          securityProvider: text(get("securityProvider")) || (/^adt$/i.test(securityHeader) ? "ADT" : ""),
          securityAccount: text(get("securityAccount")),
          electricityProvider: text(get("electricityProvider")),
          electricityAccount: text(get("electricityAccount")),
          internetProvider: text(get("internetProvider")),
          internetAccount: text(get("internetAccount")),
          spectrumAccount: text(get("spectrumAccount")),
          spectrumPassword: text(get("spectrumPassword")),
          intercomPin: text(get("intercomPin")),
          notes: text(get("notes")),
        });
      } else if (input.entity === "recurring") {
        const store = findNamed(stores, get("store"), "Store");
        const category = findNamed(categories, get("category"), "Category");
        const name = text(get("name"));
        if (!name) throw new ApiError(400, "Expense name is required", "invalid");
        const vendorId = text(get("vendor")) ? findNamed(vendors, get("vendor"), "Vendor").id : null;
        const bankAccountId = text(get("bankAccount")) ? findNamed(bankAccounts.map((account) => ({ id: account.id, name: account.nickname, code: account.last4 })), get("bankAccount"), "Bank account").id : null;
        const frequency = enumChoice(get("frequency"), { weekly: "WEEKLY", monthly: "MONTHLY", quarterly: "QUARTERLY", semiannual: "SEMI_ANNUAL", annual: "ANNUAL", yearly: "ANNUAL" }, "MONTHLY");
        const expenseType = enumChoice(get("expenseType"), { fixed: "FIXED", variable: "VARIABLE", onetime: "ONE_TIME", once: "ONE_TIME" }, "FIXED");
        const defaultAmountCents = amountValue(get("amount"), "Default amount", expenseType === "FIXED");
        const startDate = dateValue(get("startDate"), "Start date") ?? new Date().toISOString();
        const startDateOnly = parseDateOnly(startDate);
        const duplicate = await prisma.recurringExpenseTemplate.findFirst({
          where: { companyId: input.companyId, storeId: store.id, categoryId: category.id, vendorId, frequency: frequency as never, name: { equals: name, mode: "insensitive" }, startDate: startDateOnly },
          select: { id: true },
        });
        if (duplicate) { results.push({ rowNumber, status: "skipped", message: `Recurring expense “${name}” already exists for this store` }); continue; }
        const dueDayText = text(get("dueDay"));
        const dueDay = dueDayText ? Number(dueDayText) : 10;
        if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) throw new ApiError(400, "Due day must be from 1 to 31", "invalid_due_day");
        await createRecurring(user, {
          companyId: input.companyId, storeId: store.id, categoryId: category.id, vendorId, bankAccountId, name, expenseType,
          defaultAmountCents, frequency, dueDay, startDate, endDate: dateValue(get("endDate"), "End date"),
          paymentMethod: text(get("paymentMethod")) ? enumChoice(get("paymentMethod"), paymentMethods, "ACH") : null,
          accountReference: text(get("accountReference")), expectedDescription: text(get("expectedDescription")), notes: text(get("notes")), active: parseBoolean(get("active")),
        });
      } else if (input.entity === "payables") {
        const store = findNamed(stores, get("store"), "Store");
        const category = findNamed(categories, get("category"), "Category");
        const description = text(get("description"));
        if (!description) throw new ApiError(400, "Bill description is required", "invalid");
        const dueDate = dateValue(get("dueDate"), "Due date", true)!;
        const invoiceNumber = text(get("invoiceNumber")) || null;
        const vendorId = text(get("vendor")) ? findNamed(vendors, get("vendor"), "Vendor").id : null;
        const employeeId = text(get("employee")) ? findNamed(employees.filter((employee) => employee.storeId === store.id), get("employee"), "Employee").id : null;
        if (invoiceNumber) {
          const duplicate = await prisma.payable.findFirst({ where: { companyId: input.companyId, storeId: store.id, invoiceNumber: { equals: invoiceNumber, mode: "insensitive" }, vendorId }, select: { id: true } });
          if (duplicate) { results.push({ rowNumber, status: "skipped", message: `Invoice ${invoiceNumber} already exists for this store and vendor` }); continue; }
        }
        const due = new Date(dueDate);
        const period = parseMonthYear(get("billingPeriod"));
        const monthText = text(get("billingMonth"));
        const monthNumber = monthText ? (Number(monthText) || parseMonthName(monthText)) : period?.month ?? due.getMonth() + 1;
        const yearNumber = text(get("billingYear")) ? Number(get("billingYear")) : period?.year ?? due.getFullYear();
        if (!monthNumber || monthNumber < 1 || monthNumber > 12 || !yearNumber || !Number.isInteger(yearNumber)) throw new ApiError(400, "Billing month or year is invalid", "invalid_period");
        const invoiceDate = dateValue(get("invoiceDate"), "Invoice date");
        await createPayable(user, {
          companyId: input.companyId, storeId: store.id, categoryId: category.id, vendorId, employeeId,
          billingYear: yearNumber, billingMonth: monthNumber, invoiceNumber,
          invoiceDate: invoiceDate ? parseDateOnly(invoiceDate) : null,
          dueDate: parseDateOnly(dueDate), description, amountCents: amountValue(get("amount"), "Amount"), source: "MANUAL", notes: text(get("notes")) || null,
        });
      } else {
        const payableText = text(get("payable"));
        if (!payableText) throw new ApiError(400, "Bill or invoice number is required", "invalid");
        const candidates = payables.filter((payable) => payable.id === payableText || key(payable.invoiceNumber) === key(payableText));
        if (candidates.length === 0) throw new ApiError(400, `Could not find a bill for “${payableText}”`, "unmatched_reference");
        if (candidates.length > 1) throw new ApiError(400, `More than one bill uses invoice “${payableText}”; use the bill ID`, "ambiguous_reference");
        const amountCents = amountValue(get("amount"), "Payment amount", true)!;
        const paymentDate = dateValue(get("paymentDate"), "Payment date", true)!;
        const bankAccountId = text(get("bankAccount")) ? findNamed(bankAccounts.map((account) => ({ id: account.id, name: account.nickname, code: account.last4 })), get("bankAccount"), "Bank account").id : null;
        await recordPayment(user, {
          payableIds: [candidates[0].id], amountCents, paymentDate: parseDateOnly(paymentDate),
          method: enumChoice(get("method"), paymentMethods, "ACH") as never,
          bankAccountId, checkNumber: text(get("checkNumber")) || null, achReference: text(get("achReference")) || null,
          transactionRef: text(get("transactionRef")) || null, memo: text(get("memo")) || null,
        });
      }
      results.push({ rowNumber, status: "created", message: "Imported" });
    } catch (error) {
      const message = error instanceof ApiError ? error.message : error instanceof Error ? error.message : "This row could not be imported";
      results.push({ rowNumber, status: "error", message });
    }
  }

  return {
    results,
    created: results.filter(({ status }) => status === "created").length,
    skipped: results.filter(({ status }) => status === "skipped").length,
    errors: results.filter(({ status }) => status === "error").length,
  };
}
