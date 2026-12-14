import { createHash } from "crypto";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { parseDateOnly } from "@/lib/dates";
import { MAX_AMOUNT_CENTS } from "@/lib/money";
import { PERMISSIONS } from "@/lib/constants";
import { canAccessStore, hasPermission, type AuthUser } from "@/lib/auth/access";
import { parseAmountCell, parseFlexibleDate, parseMonthName, parseMonthYear } from "@/server/import/tabular";
import { assertCompanyAccess, assertStoreAccess } from "@/server/access";
import { createEmployee, createRecurring, createStore, updateStore } from "@/server/services/masterData";
import { createPayable } from "@/server/services/payables";
import { recordPayment } from "@/server/services/payments";
import { getStoreBusinessDetails, mergeStoreBusinessDetails, parseStoreRent } from "@/server/services/store-business-profile";
import { isUSState, normalizeUSState } from "@/lib/us-states";
import { addressMatchKey, findMatchingStore, parseStoreAddress, verifyStoreAddressFields } from "@/lib/address";
import {
  classifyAndVerifyStoreAddressesWithAI,
  classifyBillCategoryWithAI,
  verifyStoreAddressWithAI,
  type ClassifiedStoreAddress,
} from "@/server/ai/address";
import { resolveStoresWithAI } from "@/server/ai/import-enhancer";
import { IMPORT_FIELDS, STORE_DETAIL_FIELDS, type ImportEntity } from "@/lib/imports";

const PERMISSION_BY_ENTITY: Record<ImportEntity, string> = {
  stores: PERMISSIONS.STORE_MANAGE,
  storeDetails: PERMISSIONS.STORE_DETAILS_MANAGE,
  employees: PERMISSIONS.EMPLOYEE_MANAGE,
  recurring: PERMISSIONS.RECURRING_MANAGE,
  payables: PERMISSIONS.PAYABLE_CREATE,
  payments: PERMISSIONS.PAYMENT_CREATE,
  paymentDetails: PERMISSIONS.STORE_DETAILS_MANAGE,
};

const MAX_IMPORT_ROWS = 1_000;

export interface SheetImportInput {
  companyId: string;
  entity: ImportEntity;
  headers: string[];
  rows: unknown[][];
  mapping: Record<string, number>;
  defaultStoreId?: string;
  enhance?: boolean;
}

interface RowResult {
  rowNumber: number;
  status: "created" | "updated" | "skipped" | "error";
  message: string;
  warning?: string;
  missingStoreId?: boolean;
  needsReview?: boolean;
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
  if (input.entity === "stores" && input.mapping.name === undefined && input.mapping.addressLine1 === undefined && input.mapping.code === undefined) {
    throw new ApiError(400, "Match a store address, name, or code before importing", "missing_mapping");
  }
  if (input.entity === "employees" && input.mapping.store === undefined && input.mapping.state === undefined && input.mapping.city === undefined && input.mapping.sourceSheet === undefined && !input.defaultStoreId) {
    throw new ApiError(400, "Choose a column for Store (or State / City)", "missing_mapping");
  }
  const missing = IMPORT_FIELDS[input.entity].filter((field) =>
    field.required && input.mapping[field.key] === undefined && !(field.key === "store" && input.defaultStoreId),
  );
  if (missing.length) throw new ApiError(400, `Choose a column for ${missing.map(({ label }) => label).join(", ")}`, "missing_mapping");
}

function parseEmployeePayCell(value: unknown): { cents: number | null; fixed: boolean } {
  const raw = text(value);
  if (!raw) return { cents: null, fixed: false };
  const isFixed = /\bfixed\b|\bmonthly\b/i.test(raw);
  const cleaned = raw.replace(/\([^)]*\)/g, "").replace(/[a-z]+/gi, "").replace(/[$,\s]/g, "").trim();
  const parsed = parseAmountCell(isFixed ? cleaned : raw);
  return { cents: parsed !== null && parsed > 0 && parsed <= MAX_AMOUNT_CENTS ? parsed : null, fixed: isFixed };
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
  check: "CHECK", cheque: "CHECK", ach: "ACH", eft: "ACH", electronictransfer: "ACH", zelle: "ZELLE",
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

function resolveStoreByAddress(
  stores: { id: string; name: string; addressLine1: string | null; addressLine2: string | null; city: string | null; state: string | null; postalCode: string | null }[],
  address: string,
  exactOnly = false,
) {
  const wanted = addressMatchKey(address);
  if (!wanted) throw new ApiError(400, "Store address is required to match this row", "invalid_store_address");
  const matches = stores.filter((store) => {
    const parts = [store.addressLine1, store.addressLine2, store.city, store.state, store.postalCode].filter(Boolean) as string[];
    const combined = addressMatchKey(parts.join(" "));
    if (!combined) return false;
    if (exactOnly) {
      if (!store.addressLine1) return false;
      const streetOnly = addressMatchKey(store.addressLine1);
      const withoutUnit = addressMatchKey([store.addressLine1, store.city, store.state, store.postalCode].filter(Boolean).join(" "));
      return wanted === combined || wanted === streetOnly || (!store.addressLine2 && wanted === withoutUnit);
    }
    if (combined === wanted || combined.includes(wanted) || wanted.includes(combined)) return true;
    const street = addressMatchKey(store.addressLine1 ?? "");
    const city = addressMatchKey(store.city ?? "");
    const state = addressMatchKey(store.state ?? "");
    const postalCode = addressMatchKey(store.postalCode ?? "");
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

function storeDetailsFromRow(input: SheetImportInput, get: (field: string) => unknown) {
  return Object.fromEntries(STORE_DETAIL_FIELDS.map(({ key }) => [
    key, text(get(key === "notes" && input.entity === "stores" ? "privateNotes" : key)),
  ]));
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

  const classifiedStores = new Map<number, ClassifiedStoreAddress>();
  if (input.entity === "stores") {
    const storeRowIndexes: number[] = [];
    const storeAddressInputs = input.rows.flatMap((row, rowIdx) => {
      if (!row.some((cell) => text(cell))) return [];
      storeRowIndexes.push(rowIdx);
      return [{
        name: text(selected(row, input.mapping, "name")),
        rawAddress: text(selected(row, input.mapping, "addressLine1")),
        city: text(selected(row, input.mapping, "city")),
        state: text(selected(row, input.mapping, "state")),
        postalCode: text(selected(row, input.mapping, "postalCode")),
        country: text(selected(row, input.mapping, "country")),
      }];
    });
    if (storeAddressInputs.length > 0) {
      const classified = await classifyAndVerifyStoreAddressesWithAI(storeAddressInputs);
      storeRowIndexes.forEach((rowIdx, idx) => classifiedStores.set(rowIdx, classified[idx]));
    }
  }
  const verifiedStoreCache = new Map<string, ClassifiedStoreAddress>();
  const aiStoreResolutions = input.enhance && ["employees", "recurring", "payables"].includes(input.entity) && input.mapping.store !== undefined
    ? await resolveStoresWithAI({
        storeTexts: input.rows.flatMap((row) => {
          const rawStore = text(selected(row, input.mapping, "store"));
          if (!rawStore || findMatchingStore(stores, rawStore)) return [];
          return [rawStore];
        }),
        stores,
      })
    : new Map();

  const resolveOrEnhanceStore = async (rawStoreValue: unknown, rowWarnings: string[]): Promise<(typeof stores)[number]> => {
    const rawStore = text(rawStoreValue);
    if (!rawStore) throw new ApiError(400, "Store is required", "invalid");
    try {
      return findNamed(stores, rawStore, "Store");
    } catch (err) {
      if (!(err instanceof ApiError && err.code === "unmatched_reference")) throw err;
    }
    const matched = findMatchingStore(stores, rawStore);
    if (matched) return matched;
    const aiMatch = aiStoreResolutions.get(rawStore);
    if (aiMatch?.matchedStoreId) {
      const byAi = stores.find((s) => s.id === aiMatch.matchedStoreId);
      if (byAi) return byAi;
    }
    if (input.enhance && hasPermission(user, PERMISSIONS.STORE_MANAGE) && user.storeIds.length === 0) {
      const parsed = parseStoreAddress({ rawAddress: rawStore });
      const cleanName = aiMatch?.name || parsed.name || parsed.addressLine1 || rawStore;
      const addressLine1 = aiMatch?.addressLine1 || parsed.addressLine1 || rawStore;
      const city = aiMatch?.city || parsed.city;
      const state = aiMatch?.state || parsed.state;
      const postalCode = aiMatch?.postalCode || parsed.postalCode;
      const code = stableImportCode(input.companyId, addressLine1 || cleanName, "ST");
      const created = await createStore(user, {
        companyId: input.companyId,
        code,
        name: cleanName,
        addressLine1,
        city,
        state,
        postalCode,
        status: "ACTIVE",
      });
      const entry = {
        id: created.id,
        name: created.name,
        code,
        storeNumber: null,
        currency: "USD",
        addressLine1: addressLine1 || null,
        addressLine2: null,
        city: city || null,
        state: state || null,
        postalCode: postalCode || null,
      };
      stores.push(entry);
      rowWarnings.push(`Added store "${entry.name}".`);
      return entry;
    }
    const fallback = resolveStoreByAddress(stores, rawStore, false);
    return stores.find((item) => item.id === fallback.id)!;
  };

  const results: RowResult[] = [];
  const importedDetailStores = new Set<string>();
  for (let index = 0; index < input.rows.length; index += 1) {
    const row = input.rows[index];
    const rowNumber = index + 2;
    if (!row.some((cell) => text(cell))) continue;
    const warnings: string[] = [];
    let missingStoreId = false;
    try {
      const get = (field: string) => selected(row, input.mapping, field);
      if (input.entity === "stores") {
        const address = text(get("addressLine1"));
        const rawStoreName = text(get("name"));
        const suppliedIdRaw = text(get("code")) || text(get("storeNumber"));
        const explicitStateRaw = text(get("state"));
        const explicitState = normalizeUSState(explicitStateRaw);
        if (!address && !suppliedIdRaw && (!rawStoreName || /^(home|put\s+|add\s+|total\b|note\b)/i.test(rawStoreName))) {
          results.push({ rowNumber, status: "skipped", message: "Skipped non-store summary or note row" });
          continue;
        }
        if (/^(home|put\s+|add\s+)/i.test(address) && !explicitState && !suppliedIdRaw) {
          results.push({ rowNumber, status: "skipped", message: "Skipped note row" });
          continue;
        }
        if (explicitStateRaw && !isUSState(explicitState)) throw new ApiError(400, "Check the state in this row", "invalid_state");
        const deterministic = parseStoreAddress({ rawAddress: address });
        if (explicitState && deterministic.state && deterministic.state !== explicitState) {
          throw new ApiError(400, "The state column does not match the address", "invalid_state");
        }
        const classified = classifiedStores.get(index) ?? {
          ...parseStoreAddress({
            name: text(get("name")),
            rawAddress: address,
            city: text(get("city")),
            state: explicitState,
            postalCode: text(get("postalCode")),
            country: text(get("country")),
          }),
          verification: verifyStoreAddressFields({}),
          aiVerified: false,
        };
        const state = normalizeUSState(explicitState || classified.state);
        if (state && !isUSState(state)) throw new ApiError(400, "Check the state in this row", "invalid_state");
        const name = text(get("name")) || classified.addressLine1 || address || text(get("code"));
        if (!name) throw new ApiError(400, "Enter a store address, name, or code", "invalid");
        const suppliedId = text(get("code")) || text(get("storeNumber"));
        const code = (suppliedId || stableImportCode(input.companyId, `${addressMatchKey(address || name)}|${state}|${classified.postalCode || text(get("postalCode"))}`, "SHEET")).toUpperCase();
        const addressId = addressMatchKey(address);
        const line1Id = addressMatchKey(classified.addressLine1);
        const matches = stores.filter((store) =>
          store.code.toUpperCase() === code || (suppliedId && key(store.storeNumber) === key(suppliedId)) ||
          ((addressId || line1Id) && (!state || !store.state || normalizeUSState(store.state) === state) &&
            [[store.addressLine1], [store.addressLine1, store.city, store.state, store.postalCode]]
              .some((parts) => {
                const candidateKey = addressMatchKey(parts.filter(Boolean).join(" "));
                return Boolean(candidateKey && (candidateKey === addressId || (line1Id && candidateKey === line1Id)));
              })),
        );
        if (matches.length > 1) throw new ApiError(400, "The code and address match different stores. Review this row.", "ambiguous_store");
        const match = matches[0];
        if (match?.state && state && normalizeUSState(match.state) !== state) throw new ApiError(400, "The store code belongs to a different state", "store_conflict");
        missingStoreId = !suppliedId && !match?.storeNumber;
        if (missingStoreId) warnings.push(`Add the store ID for ${name} in Stores.`);
        const details = storeDetailsFromRow(input, get);
        // AL regional sheet puts company name in LL Info when LL Rents/Company Name is blank.
        if (!details.landlordPayee && details.landlordContact && details.landlordInfo && /\b(llc|inc|ltd|corp|holdings|group|properties|investments|partners|trust|realty)\b/i.test(details.landlordInfo)) {
          details.landlordPayee = details.landlordInfo;
        }
        const verification = verifyStoreAddressFields({
          addressLine1: classified.addressLine1 || match?.addressLine1,
          city: classified.city || match?.city,
          state: state || match?.state,
          postalCode: classified.postalCode || match?.postalCode,
        });
        if (!state && !match?.state) warnings.push("Add the state to include this store in state reports.");
        else if (address && !verification.verified) warnings.push(`Address needs review: missing ${verification.issues.join(", ")}.`);
        if (!match && input.mapping.rentAmount !== undefined && !details.rentAmount) warnings.push("Add monthly rent before setting up a rent bill.");
        if (details.rentAmount) {
          const rentNumeric = Number(details.rentAmount.replace(/[$,\s]/g, ""));
          if (details.rentAmount === "0" || rentNumeric === 0) {
            details.rentAmount = "";
          } else {
            try {
              parseStoreRent(details.rentAmount);
            } catch {
              warnings.push(`Monthly rent “${details.rentAmount}” saved to notes for review.`);
              details.notes = [details.notes, `Rent note: ${details.rentAmount}`].filter(Boolean).join(" · ");
              details.rentAmount = "";
            }
          }
        }
        const hasDetails = Object.values(details).some(Boolean);
        if (hasDetails && !hasPermission(user, PERMISSIONS.STORE_DETAILS_MANAGE)) {
          throw new ApiError(403, "You do not have permission to import private store details", "forbidden");
        }
        if (match) {
          assertStoreAccess(user, match.id);
          if (importedDetailStores.has(match.id)) throw new ApiError(400, "This store appears more than once in the worksheet", "duplicate_store");
          const shouldReplaceUnsplitLine1 = Boolean(
            classified.addressLine1 &&
            match.addressLine1 &&
            match.addressLine1.includes(",") &&
            classified.addressLine1 !== match.addressLine1 &&
            (classified.city || classified.postalCode),
          );
          const fields = {
            ...(suppliedId && suppliedId !== match.storeNumber ? { storeNumber: suppliedId } : {}),
            ...(text(get("name")) && text(get("name")) !== match.name ? { name: text(get("name")) } : {}),
            ...((!match.addressLine1 || shouldReplaceUnsplitLine1) && (classified.addressLine1 || address)
              ? { addressLine1: classified.addressLine1 || address }
              : {}),
            ...(!match.addressLine2 && classified.addressLine2 ? { addressLine2: classified.addressLine2 } : {}),
            ...(!match.state && state ? { state } : {}),
            ...(!match.city && classified.city ? { city: classified.city } : {}),
            ...(!match.postalCode && classified.postalCode ? { postalCode: classified.postalCode } : {}),
          };
          if (!hasDetails && Object.keys(fields).length === 0) {
            results.push({ rowNumber, status: "skipped", message: "This store already exists", warning: warnings.join(" ") || undefined, missingStoreId });
            continue;
          }
          if (hasDetails) {
            const current = await getStoreBusinessDetails(user, match.id);
            const incoming = Object.fromEntries(Object.entries(details).filter(([, value]) => value));
            await updateStore(user, match.id, { ...fields, businessDetails: { ...current, ...incoming } }, { registerOperatingAccount: Boolean(details.operatingBankAccount) });
          } else {
            await updateStore(user, match.id, fields);
          }
          importedDetailStores.add(match.id);
          results.push({ rowNumber, status: "updated", message: "Store details updated", warning: warnings.join(" ") || undefined, missingStoreId });
          continue;
        }
        const city = classified.city || text(get("city"));
        const postalCode = classified.postalCode || text(get("postalCode"));
        const addressLine1 = classified.addressLine1 || address;
        const addressLine2 = classified.addressLine2;
        const created = await createStore(user, {
          companyId: input.companyId, code, name, storeNumber: suppliedId, addressLine1, addressLine2,
          city, state, postalCode, country: text(get("country")),
          phone: text(get("phone")), email: text(get("email")), status: enumChoice(get("status"), { active: "ACTIVE", open: "ACTIVE", inactive: "INACTIVE", closed: "CLOSED" }, "ACTIVE"),
          openingDate: dateValue(get("openingDate"), "Opening date"), notes: text(get("notes")),
          ...(hasDetails ? { businessDetails: details } : {}),
        }, { registerOperatingAccount: Boolean(details.operatingBankAccount) });
        stores.push({ ...created, code, storeNumber: suppliedId || null, currency: "USD", addressLine1, addressLine2: addressLine2 || null, city, state, postalCode });
        if (hasDetails) importedDetailStores.add(created.id);
      } else if (input.entity === "employees") {
        const name = text(get("name"));
        if (!name) throw new ApiError(400, "Employee name is required", "invalid");
        const parsedRate = parseEmployeePayCell(get("hourlyRate"));
        const rawFixed = amountValue(get("fixedSalary"), "Monthly salary");
        const hourlyRateCents = parsedRate.fixed ? null : parsedRate.cents;
        const fixedSalaryCents = parsedRate.fixed ? (parsedRate.cents ?? rawFixed) : rawFixed;
        const rawSalaryType = text(get("salaryType"));
        const inferredSalaryType = rawSalaryType || (parsedRate.fixed ? "FIXED" : hourlyRateCents !== null ? "HOURLY" : "FIXED");
        const status = enumChoice(get("status"), { active: "ACTIVE", leave: "ON_LEAVE", onleave: "ON_LEAVE", terminated: "TERMINATED", inactive: "TERMINATED" }, "ACTIVE");
        const salaryType = enumChoice(inferredSalaryType, { hourly: "HOURLY", hourlybased: "HOURLY", fixed: "FIXED", salary: "FIXED", monthly: "FIXED" }, "FIXED");
        const rawAddress = text(get("address"));
        const addressIsCash = /^cash$/i.test(rawAddress);
        const paymentMethod = text(get("paymentMethod"))
          ? enumChoice(get("paymentMethod"), paymentMethods, "ACH")
          : addressIsCash
            ? "CASH"
            : null;
        const employmentStartDate = dateValue(get("employmentStartDate"), "Employment start date");
        const privateEmployeeFields: Record<string, string> = {};
        for (const field of ["ssn", "dateOfBirth", "bankAccount", "bankRouting"] as const) {
          let value = text(get(field));
          if (input.mapping[field] === undefined || !value) continue;
          if (field === "dateOfBirth") {
            const parsedDob = parseFlexibleDate(value);
            if (!parsedDob) {
              if (input.enhance) {
                warnings.push(`Birth date “${value}” skipped for review.`);
                continue;
              }
              throw new ApiError(400, "Date of birth is not a valid date", "invalid_date");
            }
            value = `${parsedDob.getFullYear()}-${String(parsedDob.getMonth() + 1).padStart(2, "0")}-${String(parsedDob.getDate()).padStart(2, "0")}`;
          }
          if (field === "bankRouting") {
            const digits = value.replace(/\D/g, "");
            if (input.enhance && digits.length === 8) value = `0${digits}`;
            else if (input.enhance && digits.length !== 9) {
              warnings.push(`Routing number “${value}” skipped for review.`);
              continue;
            }
          }
          if (field === "bankAccount") {
            const digits = value.replace(/\D/g, "");
            if (input.enhance && (digits.length < 4 || digits.length > 34)) {
              warnings.push(`Bank account “${value}” skipped for review.`);
              continue;
            }
          }
          if (field === "ssn") {
            const digits = value.replace(/\D/g, "");
            if (input.enhance && digits.length !== 9) {
              warnings.push(`SSN skipped for review.`);
              continue;
            }
          }
          privateEmployeeFields[field] = value;
        }
        const empStateRaw = text(get("state"));
        const empState = normalizeUSState(empStateRaw);
        const empCity = text(get("city"));
        const empSourceSheet = text(get("sourceSheet"));
        let store: (typeof stores)[number] | undefined;
        if (text(get("store"))) {
          store = await resolveOrEnhanceStore(get("store"), warnings);
        } else if (empCity || empState || empSourceSheet) {
          const stateStores = empState && isUSState(empState)
            ? stores.filter((s) => normalizeUSState(s.state ?? "") === empState)
            : [];
          const cityMatch = empCity
            ? (stateStores.length ? stateStores : stores).filter((s) => (s.city ?? "").trim().toLowerCase() === empCity.toLowerCase())
            : [];
          store = cityMatch[0] ?? (stateStores.length ? stateStores[0] : undefined);
          if (!store && empSourceSheet) store = findMatchingStore(stores, empSourceSheet);
          if (!store && input.defaultStoreId) store = findNamed(stores, input.defaultStoreId, "Store");
          if (!store) {
            const fallbackLabel = [empCity, empState && isUSState(empState) ? empState : empStateRaw].filter(Boolean).join(", ") || empSourceSheet;
            if (fallbackLabel) store = await resolveOrEnhanceStore(fallbackLabel, warnings);
          }
        }
        if (!store) {
          store = input.defaultStoreId ? findNamed(stores, input.defaultStoreId, "Store") : findNamed(stores, get("store"), "Store");
        }
        const employeeNumber = text(get("employeeNumber")) || stableImportCode(input.companyId, `${store.id}|${text(get("email")) || name}`, "SHEET-EMP");
        const duplicate = await prisma.employee.findUnique({ where: { employeeNumber }, select: { id: true } });
        if (duplicate) { results.push({ rowNumber, status: "skipped", message: `Employee number ${employeeNumber} already exists` }); continue; }
        await createEmployee(user, {
          name, storeId: store.id, employeeNumber, email: text(get("email")), phone: text(get("phone")),
          address: addressIsCash ? "" : rawAddress,
          status,
          salaryType,
          fixedSalaryCents, hourlyRateCents, paymentMethod,
          bankName: text(get("bankName")),
          payrollRef: text(get("payrollRef")), bankAccountLast4: text(get("bankAccountLast4")),
          ...privateEmployeeFields,
          employmentStartDate, notes: text(get("notes")),
        });
      } else if (input.entity === "storeDetails" || input.entity === "paymentDetails") {
        const address = text(get("storeAddress"));
        const store = text(get("store"))
          ? findNamed(stores, get("store"), "Store")
          : resolveStoreByAddress(stores, address, input.entity === "paymentDetails");
        if (!address && !text(get("store"))) throw new ApiError(400, "Store address is required to match this row", "invalid_store_address");
        if (importedDetailStores.has(store.id)) throw new ApiError(400, "This store appears more than once in the workbook", "duplicate_store_details");
        importedDetailStores.add(store.id);
        await mergeStoreBusinessDetails(user, store.id, storeDetailsFromRow(input, get), {
          registerOperatingAccount: input.entity === "paymentDetails" && Boolean(text(get("operatingBankAccount"))),
        });
        if (input.entity === "paymentDetails") {
          results.push({ rowNumber, status: "updated", message: "Store payment details updated" });
          continue;
        }
      } else if (input.entity === "recurring") {
        const category = findNamed(categories, get("category"), "Category");
        const name = text(get("name"));
        if (!name) throw new ApiError(400, "Expense name is required", "invalid");
        const vendorId = text(get("vendor")) ? findNamed(vendors, get("vendor"), "Vendor").id : null;
        const bankAccountId = text(get("bankAccount")) ? findNamed(bankAccounts.map((account) => ({ id: account.id, name: account.nickname, code: account.last4 })), get("bankAccount"), "Bank account").id : null;
        const frequency = enumChoice(get("frequency"), { weekly: "WEEKLY", monthly: "MONTHLY", quarterly: "QUARTERLY", semiannual: "SEMI_ANNUAL", annual: "ANNUAL", yearly: "ANNUAL" }, "MONTHLY");
        const expenseType = enumChoice(get("expenseType"), { fixed: "FIXED", variable: "VARIABLE", onetime: "ONE_TIME", once: "ONE_TIME" }, "FIXED");
        const defaultAmountCents = amountValue(get("amount"), "Default amount", expenseType === "FIXED");
        const startDate = dateValue(get("startDate"), "Start date", true)!;
        const startDateOnly = parseDateOnly(startDate);
        const endDate = dateValue(get("endDate"), "End date");
        const paymentMethod = text(get("paymentMethod")) ? enumChoice(get("paymentMethod"), paymentMethods, "ACH") : null;
        const active = parseBoolean(get("active"));
        const dueDayText = text(get("dueDay"));
        const dueDay = Number(dueDayText);
        if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) throw new ApiError(400, "Due day must be from 1 to 31", "invalid_due_day");
        const store = await resolveOrEnhanceStore(get("store"), warnings);
        const duplicate = await prisma.recurringExpenseTemplate.findFirst({
          where: { companyId: input.companyId, storeId: store.id, categoryId: category.id, vendorId, frequency: frequency as never, name: { equals: name, mode: "insensitive" }, startDate: startDateOnly },
          select: { id: true },
        });
        if (duplicate) { results.push({ rowNumber, status: "skipped", message: `Recurring expense “${name}” already exists for this store` }); continue; }
        await createRecurring(user, {
          companyId: input.companyId, storeId: store.id, categoryId: category.id, vendorId, bankAccountId, name, expenseType,
          defaultAmountCents, frequency, dueDay, startDate, endDate,
          paymentMethod,
          accountReference: text(get("accountReference")), expectedDescription: text(get("expectedDescription")), notes: text(get("notes")), active,
        });
      } else if (input.entity === "payables") {
        const description = text(get("description"));
        if (!description) throw new ApiError(400, "Bill description is required", "invalid");
        const rawCategory = text(get("category"));
        let category: (typeof categories)[number] | null = null;
        if (rawCategory) {
          try {
            category = findNamed(categories, rawCategory, "Category");
          } catch (err) {
            if (!input.enhance || !(err instanceof ApiError && err.code === "unmatched_reference")) throw err;
          }
        }
        if (!category) {
          category = await classifyBillCategoryWithAI({
            description: rawCategory ? `${rawCategory} — ${description}` : description,
            vendorName: text(get("vendor")) || null,
            categories,
          }) ?? (input.enhance ? categories.find((c) => c.code === "OTHER") ?? categories[0] ?? null : null) ?? findNamed(categories, rawCategory, "Category");
        }
        const dueDate = dateValue(get("dueDate"), "Due date", true)!;
        const invoiceNumber = text(get("invoiceNumber")) || null;
        const vendorId = text(get("vendor")) ? findNamed(vendors, get("vendor"), "Vendor").id : null;
        const amountCents = amountValue(get("amount"), "Amount");
        const due = new Date(dueDate);
        const period = parseMonthYear(get("billingPeriod"));
        const monthText = text(get("billingMonth"));
        const monthNumber = monthText ? (Number(monthText) || parseMonthName(monthText)) : period?.month ?? due.getMonth() + 1;
        const yearNumber = text(get("billingYear")) ? Number(get("billingYear")) : period?.year ?? due.getFullYear();
        if (!monthNumber || monthNumber < 1 || monthNumber > 12 || !yearNumber || !Number.isInteger(yearNumber)) throw new ApiError(400, "Billing month or year is invalid", "invalid_period");
        const invoiceDate = dateValue(get("invoiceDate"), "Invoice date");
        const store = await resolveOrEnhanceStore(get("store"), warnings);
        let verifiedStore = verifiedStoreCache.get(store.id);
        if (!verifiedStore) {
          verifiedStore = await verifyStoreAddressWithAI(store);
          verifiedStoreCache.set(store.id, verifiedStore);
          const nextState = verifiedStore.state && isUSState(verifiedStore.state) ? verifiedStore.state : store.state;
          const patch = {
            ...(verifiedStore.addressLine1 && verifiedStore.addressLine1 !== store.addressLine1 ? { addressLine1: verifiedStore.addressLine1 } : {}),
            ...(verifiedStore.addressLine2 && !store.addressLine2 ? { addressLine2: verifiedStore.addressLine2 } : {}),
            ...(verifiedStore.city && !store.city ? { city: verifiedStore.city } : {}),
            ...(nextState && !store.state ? { state: nextState } : {}),
            ...(verifiedStore.postalCode && !store.postalCode ? { postalCode: verifiedStore.postalCode } : {}),
          };
          if (Object.keys(patch).length > 0 && hasPermission(user, PERMISSIONS.STORE_MANAGE)) {
            await prisma.store.update({ where: { id: store.id }, data: patch }).catch(() => undefined);
            Object.assign(store, patch);
          }
        }
        if (!verifiedStore.verification.verified) {
          warnings.push(`Store address for ${store.name} needs review: missing ${verifiedStore.verification.issues.join(", ")}.`);
        }
        const employeeId = text(get("employee")) ? findNamed(employees.filter((employee) => employee.storeId === store.id), get("employee"), "Employee").id : null;
        if (invoiceNumber) {
          const duplicate = await prisma.payable.findFirst({ where: { companyId: input.companyId, storeId: store.id, invoiceNumber: { equals: invoiceNumber, mode: "insensitive" }, vendorId }, select: { id: true } });
          if (duplicate) { results.push({ rowNumber, status: "skipped", message: `Invoice ${invoiceNumber} already exists for this store and vendor` }); continue; }
        }
        await createPayable(user, {
          companyId: input.companyId, storeId: store.id, categoryId: category.id, vendorId, employeeId,
          billingYear: yearNumber, billingMonth: monthNumber, invoiceNumber,
          invoiceDate: invoiceDate ? parseDateOnly(invoiceDate) : null,
          dueDate: parseDateOnly(dueDate), description, amountCents, source: "MANUAL", notes: text(get("notes")) || null,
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
        if (!text(get("method"))) throw new ApiError(400, "Choose the payment method before recording this payment", "missing_method");
        await recordPayment(user, {
          payableIds: [candidates[0].id], amountCents, paymentDate: parseDateOnly(paymentDate),
          method: enumChoice(get("method"), paymentMethods, "ACH") as never,
          bankAccountId, checkNumber: text(get("checkNumber")) || null, achReference: text(get("achReference")) || null,
          transactionRef: text(get("transactionRef")) || null, memo: text(get("memo")) || null,
        });
      }
      results.push({ rowNumber, status: "created", message: "Imported", warning: warnings.join(" ") || undefined, missingStoreId });
    } catch (error) {
      const message = error instanceof ApiError ? error.message : "This row could not be imported. Check the values and try again.";
      const needsReview = error instanceof ApiError && error.status >= 400 && error.status < 500 && !error.code.startsWith("duplicate") && !["forbidden", "store_forbidden"].includes(error.code);
      results.push({ rowNumber, status: "error", message, needsReview });
    }
  }

  return {
    results,
    created: results.filter(({ status }) => status === "created").length,
    updated: results.filter(({ status }) => status === "updated").length,
    skipped: results.filter(({ status }) => status === "skipped").length,
    errors: results.filter(({ status }) => status === "error").length,
  };
}
