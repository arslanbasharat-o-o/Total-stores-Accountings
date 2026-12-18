import { createHash } from "node:crypto";
import type { PaymentMethod, Prisma } from "@prisma/client";
import ExcelJS from "exceljs";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import { accessibleStoreFilter, canAccessStore, hasSalaryPermission, type AuthUser } from "@/lib/auth/access";
import { addressMatchKey, findMatchingStore, parseStoreAddress } from "@/lib/address";
import { isUSState, normalizeUSState } from "@/lib/us-states";
import { periodLabel } from "@/lib/dates";
import { DEFAULT_BRAND_NAME } from "@/lib/branding";
import { formatCents } from "@/lib/money";
import { autoMapColumns, parseFlexibleDate, parseMonthName, parseMonthYear } from "@/server/import/tabular";
import { recalcPayable } from "@/server/services/payables";
import { assertCompanyAccess } from "@/server/access";
import { MAX_AMOUNT_CENTS } from "@/lib/money";
import { hasPermission } from "@/lib/auth/access";
import { NON_CASH_PAYMENT_METHOD_VALUES, PAYMENT_METHOD_LABELS, PERMISSIONS } from "@/lib/constants";
import { redactSensitiveRows } from "@/server/security/private-fields";
import { suggestMissingMappingWithAI } from "@/server/import/ai-mapping";
import { enhanceSalaryRowsWithAI, type SalaryEnhancementRowInput } from "@/server/ai/import-enhancer";
import { fixedSalaryForPeriod, salaryPeriodDates, salaryPeriodLabel, type SalaryPeriodIndex } from "@/lib/salary-periods";

const MAX_SALARY_IMPORT_ROWS = 2_000;

function validateSalaryImportShape(input: { periodYear: number; periodMonth: number; periodIndex?: number; headers: string[]; rows: unknown[][]; mapping: Record<string, number> }) {
  if (!Number.isInteger(input.periodYear) || input.periodYear < 2000 || input.periodYear > 2100 || !Number.isInteger(input.periodMonth) || input.periodMonth < 1 || input.periodMonth > 12) {
    throw new ApiError(400, "Salary period is invalid", "invalid_period");
  }
  if (input.periodIndex !== undefined && ![1, 2].includes(input.periodIndex)) throw new ApiError(400, "Choose the first or second salary period", "invalid_period");
  if (!Array.isArray(input.headers) || input.headers.length < 1 || input.headers.length > 200 || !input.headers.every((header) => typeof header === "string")) {
    throw new ApiError(400, "Salary file columns are invalid", "invalid_table");
  }
  if (!Array.isArray(input.rows)) throw new ApiError(400, "Salary file rows are invalid", "invalid_table");
  if (input.rows.length > MAX_SALARY_IMPORT_ROWS) throw new ApiError(413, `Salary files are limited to ${MAX_SALARY_IMPORT_ROWS.toLocaleString()} rows`, "too_many_rows");
  if (input.rows.some((row) => !Array.isArray(row) || row.length > input.headers.length)) {
    throw new ApiError(400, "Salary file contains invalid rows", "invalid_table");
  }
  if (!input.mapping || typeof input.mapping !== "object" || Array.isArray(input.mapping)) {
    throw new ApiError(400, "Salary column mapping is invalid", "mapping");
  }
  for (const [field, index] of Object.entries(input.mapping)) {
    if (!(field in SALARY_SYNONYMS)) throw new ApiError(400, `Unknown salary column mapping: ${field}`, "mapping");
    if (!Number.isInteger(index) || index < 0 || index >= input.headers.length) {
      throw new ApiError(400, `Salary column mapping for ${field} is invalid`, "mapping");
    }
  }
}

export const SALARY_COLUMNS = [
  { field: "employeeName", label: "Employee Name", required: true },
  { field: "storeName", label: "Store Name", required: true },
  { field: "month", label: "Salary Month", required: true },
  { field: "payPeriod", label: "Pay Period", required: false },
  { field: "workingHours", label: "Working Hours", required: false },
  { field: "regular", label: "Regular Salary", required: false },
  { field: "overtime", label: "Overtime", required: false },
  { field: "bonus", label: "Bonus", required: false },
  { field: "commission", label: "Commission", required: false },
  { field: "chargeback", label: "Chargeback", required: false },
  { field: "deductions", label: "Deductions", required: false },
  { field: "dueDate", label: "Due Date", required: false },
  { field: "notes", label: "Notes", required: false },
] as const;

const SALARY_SYNONYMS: Record<string, string[]> = {
  employeeId: ["employee id", "employeeid", "emp id", "employee number", "employee no", "emp no", "id"],
  employeeName: ["employee name", "employee", "emp name", "name", "full name"],
  storeName: ["store name", "store", "location", "location name", "store code"],
  storeCode: ["store name", "store code", "store", "storecode", "store number", "store no", "location", "location name"],
  state: ["state", "province"],
  city: ["city", "town"],
  sourceSheet: ["source sheet", "sheet", "market", "region"],
  month: ["salary month", "month", "pay period month"],
  year: ["salary year", "year", "pay period year"],
  payPeriod: ["pay period", "salary period", "pay interval", "salary interval", "period dates"],
  workingHours: ["working hours", "hours", "hours worked", "worked hours"],
  regular: ["regular salary", "regular", "basic salary", "base salary", "gross salary", "hour pay", "calculated base pay", "calculated base salary"],
  overtime: ["overtime", "ot", "overtime pay"],
  bonus: ["bonus", "additional bonus", "add bonus", "incentive"],
  commission: ["commission", "commission pay", "commission amount"],
  chargeback: ["chargeback", "charge back", "chargeback amount"],
  deductions: ["deductions", "deduction", "adjustments"],
  net: ["net salary payable", "net salary", "net pay", "salary payable", "net amount", "total pay", "total salary", "amount", "salary"],
  dueDate: ["due date", "duedate", "payment date"],
  notes: ["notes", "note", "comments", "remark", "remarks", "location note"],
};

export const SALARY_HEADER_HINTS = Object.values(SALARY_SYNONYMS).flat();

export function suggestSalaryMapping(headers: string[]): Record<string, number> {
  const mapping = autoMapColumns(headers, SALARY_SYNONYMS);
  if (mapping.storeCode !== undefined) mapping.storeName = mapping.storeCode;
  return mapping;
}

export async function suggestSalaryMappingWithAI(headers: string[]) {
  return suggestMissingMappingWithAI(
    headers,
    SALARY_COLUMNS.map(({ field, label }) => ({ key: field, label, aliases: SALARY_SYNONYMS[field] ?? [] })),
    suggestSalaryMapping(headers),
  );
}

function str(value: unknown): string {
  return value === null || value === undefined ? "" : String(value).trim();
}

function parseSalaryPeriodIndex(value: unknown): SalaryPeriodIndex | null {
  const normalized = str(value).toLowerCase().replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();
  if (!normalized) return null;
  if (["0", "monthly", "full month", "whole month"].includes(normalized)) return 0;
  if (["1", "1st", "first", "first half", "1-15", "1st-15th", "1-15th"].includes(normalized)) return 1;
  if (["2", "2nd", "second", "second half", "16-end", "16-last", "16-month-end", "16-last day"].includes(normalized)) return 2;
  return null;
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const raw = String(value).trim();
  if (/^(fixed|salary|n\/?a)$/i.test(raw)) return null;
  const n = Number(raw.replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? n : null;
}

function amount(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    const cents = Math.round(value * 100);
    return Number.isSafeInteger(cents) && Math.abs(cents) <= MAX_AMOUNT_CENTS ? cents : null;
  }
  let s = String(value).trim().replace(/\([^)]*\)/g, "").replace(/\bfixed\b|\bmonthly\b/gi, "").replace(/[$,\s]/g, "");
  if (!s) return null;
  let neg = false;
  if (s.startsWith("(") && s.endsWith(")")) {
    neg = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith("-")) {
    neg = true;
    s = s.slice(1);
  }
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const cents = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  const signedCents = neg ? -cents : cents;
  return Number.isSafeInteger(signedCents) && Math.abs(signedCents) <= MAX_AMOUNT_CENTS ? signedCents : null;
}

function stableSalaryCode(companyId: string, value: string, prefix: string): string {
  return `${prefix}-${createHash("sha256").update(`${companyId}:${value.trim().toLowerCase().replace(/\s+/g, " ")}`).digest("hex").slice(0, 12).toUpperCase()}`;
}

function titleCaseName(value: string): string {
  return value.trim().replace(/\s+/g, " ").split(" ").filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

interface PendingStoreDraft {
  code: string;
  name: string;
  addressLine1: string;
  city: string;
  state: string;
  postalCode: string;
}

interface PendingEmployeeDraft {
  employeeNumber: string;
  name: string;
  salaryType: "HOURLY" | "FIXED";
  hourlyRateCents: number | null;
  fixedSalaryCents: number | null;
}

interface SalaryPreviewRow {
  index: number;
  rowNumber: number;
  employeeDbId: string | null;
  employeeNumber: string;
  employeeName: string;
  storeId: string | null;
  storeCode: string;
  storeName: string;
  periodYear: number;
  periodMonth: number;
  periodIndex: SalaryPeriodIndex;
  netSalaryCents: number | null;
  dueDate: string;
  workingHours: number | null;
  regularCents: number | null;
  overtimeCents: number | null;
  bonusCents: number | null;
  commissionCents: number | null;
  chargebackCents: number | null;
  deductionsCents: number | null;
  notes: string;
  raw: unknown[];
  errors: string[];
  warnings: string[];
  action: "CREATE" | "UPDATE_BREAKDOWN" | "UPDATE_UNPAID" | "ADJUST_PAID" | "SKIP_DUPLICATE" | "ERROR";
  existingSalaryRecordId?: string;
  existingPayableId?: string;
  existingPaidCents?: number;
  needsStoreAssignment?: boolean;
  inferredHourlyRateCents?: number | null;
  pendingStore?: PendingStoreDraft | null;
  pendingEmployee?: PendingEmployeeDraft | null;
  storeAddressUpdate?: { city?: string; state?: string; postalCode?: string; addressLine1?: string } | null;
}

export interface SalaryPreview {
  rows: SalaryPreviewRow[];
  validCount: number;
  errorCount: number;
  createCount: number;
  updateCount: number;
  adjustCount: number;
  duplicateCount: number;
  totalSalaryCents: number;
  periodYear: number;
  periodMonth: number;
  periodIndex: SalaryPeriodIndex;
  warnings: string[];
}

export function salaryPreviewForClient(preview: SalaryPreview) {
  return {
    ...preview,
    rows: preview.rows.map((row) => ({
      index: row.index,
      rowNumber: row.rowNumber,
      employeeName: row.employeeName,
      storeName: row.storeName,
      periodYear: row.periodYear,
      periodMonth: row.periodMonth,
      periodIndex: row.periodIndex,
      netSalaryCents: row.netSalaryCents,
      workingHours: row.workingHours,
      regularCents: row.regularCents,
      overtimeCents: row.overtimeCents,
      bonusCents: row.bonusCents,
      commissionCents: row.commissionCents,
      chargebackCents: row.chargebackCents,
      deductionsCents: row.deductionsCents,
      dueDate: row.dueDate,
      errors: row.errors,
      warnings: row.warnings,
      action: row.action,
    })),
  };
}

export interface SalaryImportOptions {
  enhance?: boolean;
}

export async function previewSalaryImport(
  user: AuthUser,
  input: {
    companyId: string;
    periodYear: number;
    periodMonth: number;
    periodIndex?: number;
    headers: string[];
    rows: unknown[][];
    mapping: Record<string, number>;
  },
  options?: SalaryImportOptions,
): Promise<SalaryPreview> {
  if (!hasPermission(user, PERMISSIONS.SALARY_IMPORT)) throw new ApiError(403, "You do not have permission to import salaries", "forbidden");
  assertCompanyAccess(user, input.companyId);
  validateSalaryImportShape(input);
  if (!input.mapping.employeeId && input.mapping.employeeId !== 0 && !input.mapping.employeeName && input.mapping.employeeName !== 0) {
    throw new ApiError(400, "Map the Employee Name column", "mapping");
  }

  const enhance = Boolean(options?.enhance);
  const canCreateStores = enhance && hasPermission(user, PERMISSIONS.STORE_MANAGE) && user.storeIds.length === 0;
  const canCreateEmployees = enhance && hasPermission(user, PERMISSIONS.EMPLOYEE_MANAGE);

  const storeScope = accessibleStoreFilter(user);
  const stores = await prisma.store.findMany({
    where: { companyId: input.companyId, ...(storeScope.id ? { id: storeScope.id } : {}) },
  });
  const storeById = new Map(stores.map((s) => [s.id, s]));
  const storeByCode = new Map(stores.map((s) => [s.code.toLowerCase(), s]));
  const storesByName = new Map<string, typeof stores>();
  for (const store of stores) {
    const key = store.name.trim().toLowerCase();
    storesByName.set(key, [...(storesByName.get(key) ?? []), store]);
  }
  const employees = await prisma.employee.findMany({
    where: {
      OR: [
        { store: { companyId: input.companyId, ...(storeScope.id ? { id: storeScope.id } : {}) } },
        { storeAssignments: { some: { store: { companyId: input.companyId, ...(storeScope.id ? { id: storeScope.id } : {}) } } } },
      ],
    },
    include: { store: true, storeAssignments: true },
  });
  const employeeById = new Map(employees.map((e) => [e.id, e]));
  const byNumber = new Map(employees.map((e) => [e.employeeNumber.toLowerCase(), e]));
  const byName = new Map<string, typeof employees>();
  for (const e of employees) {
    const key = e.name.trim().toLowerCase();
    byName.set(key, [...(byName.get(key) ?? []), e]);
  }

  const seen = new Map<string, number>();
  const rows: SalaryPreviewRow[] = [];
  const warnings: string[] = [];

  const get = (row: unknown[], field: string) => {
    const idx = input.mapping[field] ?? (field === "storeName" ? input.mapping.storeCode : undefined);
    return idx === undefined ? undefined : row[idx];
  };

  // Detect unanimous explicit period across rows when enhanced import is enabled.
  let effectiveYear = input.periodYear;
  let effectiveMonth = input.periodMonth;
  const effectivePeriodIndex: SalaryPeriodIndex = (input.periodIndex ?? 1) as SalaryPeriodIndex;
  if (enhance) {
    const detectedPeriods = new Set<string>();
    let allExplicitPeriodsValid = true;
    for (const raw of input.rows) {
      const monthCell = get(raw, "month");
      const yearCell = get(raw, "year");
      let rowYear = input.periodYear;
      let rowMonth = input.periodMonth;
      let hasPeriodCell = false;
      if (monthCell !== undefined && str(monthCell)) {
        hasPeriodCell = true;
        const parsed = parseMonthYear(monthCell);
        if (parsed) {
          rowMonth = parsed.month;
          rowYear = parsed.year;
        } else {
          const bare = parseMonthName(monthCell);
          if (bare) rowMonth = bare;
          else allExplicitPeriodsValid = false;
        }
      }
      if (yearCell !== undefined && str(yearCell)) {
        hasPeriodCell = true;
        const y = Number(yearCell);
        if (Number.isInteger(y) && y >= 2000 && y <= 2100) rowYear = y;
        else allExplicitPeriodsValid = false;
      }
      if (hasPeriodCell && allExplicitPeriodsValid) {
        detectedPeriods.add(`${rowYear}-${rowMonth}`);
      }
    }
    if (allExplicitPeriodsValid && detectedPeriods.size === 1) {
      const [onlyPeriod] = [...detectedPeriods];
      const [yr, mo] = onlyPeriod.split("-").map(Number);
      if (yr !== input.periodYear || mo !== input.periodMonth) {
        effectiveYear = yr;
        effectiveMonth = mo;
        warnings.push(`Billing period automatically aligned to ${periodLabel(effectiveYear, effectiveMonth)} from the uploaded sheet.`);
      }
    }
  }

  // Batch AI enhancement for unresolved stores, addresses, names, and hourly rates.
  const aiInputs: SalaryEnhancementRowInput[] = [];
  if (enhance) {
    input.rows.forEach((raw, i) => {
      const employeeNameRaw = str(get(raw, "employeeName"));
      const storeCodeRaw = str(get(raw, "storeName"));
      const deterministicStore = storeCodeRaw
        ? (storesByName.get(storeCodeRaw.toLowerCase())?.length === 1 ? storesByName.get(storeCodeRaw.toLowerCase())![0] : storeByCode.get(storeCodeRaw.toLowerCase())) ?? findMatchingStore(stores, storeCodeRaw)
        : undefined;
      const deterministicEmp = employeeNameRaw ? (byName.get(employeeNameRaw.toLowerCase())?.length === 1 ? byName.get(employeeNameRaw.toLowerCase())![0] : undefined) : undefined;
      const hours = num(get(raw, "workingHours"));
      const regularVal = num(get(raw, "regular"));
      const netVal = num(get(raw, "net"));
      if (!deterministicStore || !deterministicEmp || (storeCodeRaw && !storeCodeRaw.includes(",")) || (hours && regularVal && netVal)) {
        aiInputs.push({
          index: i,
          employeeName: employeeNameRaw,
          storeText: storeCodeRaw,
          workingHours: hours,
          regularValue: regularVal,
          netValue: netVal,
          notes: str(get(raw, "notes")) || undefined,
        });
      }
    });
  }
  const aiEnhanced = enhance && aiInputs.length > 0
    ? await enhanceSalaryRowsWithAI({
        rows: aiInputs,
        stores: stores.map((s) => ({
          id: s.id,
          code: s.code,
          name: s.name,
          addressLine1: s.addressLine1,
          city: s.city,
          state: s.state,
          postalCode: s.postalCode,
        })),
        employees: employees.map((e) => ({ id: e.id, name: e.name, storeId: e.storeId })),
      })
    : new Map();

  input.rows.forEach((raw, i) => {
    const errors: string[] = [];
    const rowWarnings: string[] = [];
    const employeeNumber = str(get(raw, "employeeId"));
    const employeeNameRaw = str(get(raw, "employeeName"));
    const explicitStoreRaw = str(get(raw, "storeName"));
    const rowStateRaw = str(get(raw, "state"));
    const rowCityRaw = str(get(raw, "city"));
    const rowSourceSheetRaw = str(get(raw, "sourceSheet"));
    const normalizedRowState = normalizeUSState(rowStateRaw);
    const fallbackStoreLabel = [rowCityRaw, normalizedRowState && isUSState(normalizedRowState) ? normalizedRowState : rowStateRaw]
      .filter(Boolean)
      .join(", ") || rowSourceSheetRaw;
    const storeCodeRaw = explicitStoreRaw || (enhance ? fallbackStoreLabel : "");
    const aiRow = aiEnhanced.get(i);

    // Period resolution.
    let year = effectiveYear;
    let month = effectiveMonth;
    let periodIndex = effectivePeriodIndex;
    const monthCell = get(raw, "month");
    const yearCell = get(raw, "year");
    if (monthCell !== undefined && str(monthCell)) {
      const parsed = parseMonthYear(monthCell);
      if (parsed) {
        month = parsed.month;
        year = parsed.year;
      } else {
        // A separate year column is common; accept a bare month name/number.
        const bare = parseMonthName(monthCell);
        if (bare) month = bare;
        else errors.push(`Invalid salary month "${str(monthCell)}"`);
      }
    }
    if (yearCell !== undefined && str(yearCell)) {
      const y = Number(yearCell);
      if (!Number.isInteger(y) || y < 2000 || y > 2100) errors.push(`Invalid salary year "${str(yearCell)}"`);
      else year = y;
    }
    const payPeriodCell = get(raw, "payPeriod");
    if (payPeriodCell !== undefined && str(payPeriodCell)) {
      const parsedPeriodIndex = parseSalaryPeriodIndex(payPeriodCell);
      if (parsedPeriodIndex === null || parsedPeriodIndex === 0) {
        errors.push(`Invalid pay period "${str(payPeriodCell)}". Use 1–15 or 16–end.`);
      } else if (parsedPeriodIndex !== effectivePeriodIndex) {
        errors.push(`Row pay period does not match the selected ${effectivePeriodIndex === 1 ? "1–15" : "16–end"} period`);
      } else periodIndex = parsedPeriodIndex;
    }
    if (year !== effectiveYear || month !== effectiveMonth) {
      errors.push(
        `Row period ${month}/${year} does not match the selected period ${effectiveMonth}/${effectiveYear}`,
      );
    }

    const namedStores = explicitStoreRaw ? storesByName.get(explicitStoreRaw.toLowerCase()) ?? [] : [];
    let store = namedStores.length === 1 ? namedStores[0] : explicitStoreRaw ? storeByCode.get(explicitStoreRaw.toLowerCase()) : undefined;
    if (!store && explicitStoreRaw) {
      store = findMatchingStore(stores, explicitStoreRaw);
    }
    if (!store && !explicitStoreRaw && (rowCityRaw || rowStateRaw || rowSourceSheetRaw)) {
      const stateStores = normalizedRowState && isUSState(normalizedRowState)
        ? stores.filter((s) => normalizeUSState(s.state ?? "") === normalizedRowState)
        : [];
      const cityMatches = rowCityRaw
        ? (stateStores.length ? stateStores : stores).filter((s) => (s.city ?? "").trim().toLowerCase() === rowCityRaw.toLowerCase())
        : [];
      store = cityMatches[0] ?? (stateStores.length === 1 ? stateStores[0] : undefined);
      if (!store && rowSourceSheetRaw) store = findMatchingStore(stores, rowSourceSheetRaw);
    }
    if (!store && aiRow?.matchedStoreId) {
      store = storeById.get(aiRow.matchedStoreId);
    }
    if (!store && aiRow && storeCodeRaw) {
      const candidateText = [aiRow.addressLine1, aiRow.city, aiRow.state, aiRow.postalCode].filter(Boolean).join(", ");
      if (candidateText) store = findMatchingStore(stores, candidateText);
    }

    let pendingStore: PendingStoreDraft | null = null;
    let storeAddressUpdate: SalaryPreviewRow["storeAddressUpdate"] = null;
    if (store && aiRow) {
      const updatePatch: NonNullable<SalaryPreviewRow["storeAddressUpdate"]> = {};
      if (!store.addressLine1 && aiRow.addressLine1) updatePatch.addressLine1 = aiRow.addressLine1;
      if (!store.city && aiRow.city) updatePatch.city = aiRow.city;
      if (!store.state && aiRow.state && isUSState(normalizeUSState(aiRow.state))) updatePatch.state = normalizeUSState(aiRow.state);
      if (!store.postalCode && aiRow.postalCode) updatePatch.postalCode = aiRow.postalCode;
      if (Object.keys(updatePatch).length > 0) storeAddressUpdate = updatePatch;
    } else if (!store && namedStores.length > 1) {
      errors.push(`Store name "${storeCodeRaw}" is shared. Use the exact store name that identifies one store.`);
    } else if (!store && storeCodeRaw) {
      if (canCreateStores) {
        const parsed = parseStoreAddress({ rawAddress: storeCodeRaw });
        const normalizedState = aiRow?.state ? normalizeUSState(aiRow.state) : parsed.state;
        const validState = normalizedState && isUSState(normalizedState) ? normalizedState : parsed.state;
        const addressLine1 = aiRow?.addressLine1 || parsed.addressLine1 || storeCodeRaw;
        const city = aiRow?.city || parsed.city || "";
        const postalCode = aiRow?.postalCode || parsed.postalCode || "";
        const cleanName = aiRow?.storeName || parsed.name || addressLine1;
        pendingStore = {
          code: stableSalaryCode(input.companyId, addressLine1 || cleanName, "ST"),
          name: cleanName,
          addressLine1,
          city,
          state: validState,
          postalCode,
        };
        rowWarnings.push(`New store "${cleanName}" will be added and verified from this sheet.`);
      } else {
        errors.push(`Unknown store "${storeCodeRaw}"`);
      }
    }

    // Match names first. Older files can still fall back to the internal employee number or AI match.
    let employee = undefined as (typeof employees)[number] | undefined;
    let ambiguousEmployeeName = false;
    if (!employee && employeeNameRaw) {
      const matches = byName.get(employeeNameRaw.trim().toLowerCase()) ?? [];
      if (matches.length === 1) employee = matches[0];
      else if (matches.length > 1) {
        const narrowed = store ? matches.filter((m) => m.storeId === store!.id) : matches;
        if (narrowed.length === 1) employee = narrowed[0];
        else ambiguousEmployeeName = true;
      }
    }
    if (!employee && aiRow?.matchedEmployeeId) {
      employee = employeeById.get(aiRow.matchedEmployeeId);
    }
    if (!employee && !employeeNameRaw && employeeNumber) employee = byNumber.get(employeeNumber.toLowerCase());

    if (!store && !pendingStore && employee?.store) store = employee.store ?? undefined;
    if (!store && !pendingStore) errors.push("Store could not be determined");

    let needsStoreAssignment = false;
    if (employee && store && employee.storeId && employee.storeId !== store.id) {
      const assigned = employee.storeAssignments.some((a) => a.storeId === store!.id);
      if (assigned) rowWarnings.push(`Employee is also assigned to ${store.name}.`);
      else if (canCreateEmployees) {
        needsStoreAssignment = true;
        rowWarnings.push(`Employee will be assigned to ${store.name}.`);
      } else {
        errors.push(`Employee is not assigned to ${store.name}`);
      }
    }

    const hours = num(get(raw, "workingHours"));
    if (hours !== null && (hours < 0 || hours > 744 || Math.abs(hours * 100 - Math.round(hours * 100)) > 1e-6)) {
      errors.push("Working hours must be between 0 and 744, with at most two decimal places");
    }
    const component = (field: string, label: string, allowNegative = false) => {
      const cell = get(raw, field);
      const parsed = amount(cell);
      if (cell !== undefined && str(cell) && parsed === null) errors.push(`${label} is invalid`);
      if (parsed !== null && parsed < 0 && !allowNegative) errors.push(`${label} cannot be negative`);
      return parsed;
    };
    let regular = component("regular", "Regular pay");
    const overtime = component("overtime", "Overtime pay") ?? 0;
    const bonus = component("bonus", "Bonus") ?? 0;
    const commission = component("commission", "Commission") ?? 0;
    const chargebackValue = component("chargeback", "Chargeback", true);
    const chargeback = chargebackValue === null ? 0 : Math.abs(chargebackValue);
    const deductions = component("deductions", "Deductions") ?? 0;
    const netCell = get(raw, "net");
    const netProvided = netCell !== undefined && str(netCell) !== "";
    let net = netProvided ? amount(netCell) : null;
    if (netProvided && net === null) errors.push("Net salary payable is invalid");

    let inferredHourlyRateCents: number | null = null;
    if (
      hours !== null &&
      hours > 1 &&
      regular !== null &&
      regular > 0 &&
      net !== null &&
      net > 0 &&
      regular < net / 2 &&
      (aiRow?.regularIsHourlyRate || Math.abs(hours * (regular / 100) - net / 100) <= Math.max(5, (net / 100) * 0.03))
    ) {
      inferredHourlyRateCents = regular;
      regular = Math.max(0, net - overtime - bonus - commission + deductions + chargeback);
      rowWarnings.push(`Detected ${formatCents(inferredHourlyRateCents)}/hr rate across ${hours} hours.`);
    } else if (net === null && !employee && enhance && hours !== null && hours > 0 && regular !== null && regular > 0 && regular <= 25_000) {
      inferredHourlyRateCents = regular;
      regular = Math.round(hours * regular);
      net = regular + overtime + commission + bonus - deductions - chargeback;
      rowWarnings.push(`Calculated from ${hours} hours × ${formatCents(inferredHourlyRateCents)}/hour.`);
    }

    if (!netProvided && employee) {
      if (employee.salaryType === "HOURLY") {
        const effectiveRate = employee.hourlyRateCents || inferredHourlyRateCents;
        if (hours === null || hours <= 0) {
          errors.push("Enter working hours to calculate this hourly salary");
        } else if (!effectiveRate || effectiveRate <= 0) {
          errors.push("This employee needs a valid hourly rate before salary can be calculated");
        } else {
          const hourlyBaseCents = Math.round(hours * effectiveRate);
          regular = regular ?? hourlyBaseCents;
          net = regular + overtime + commission + bonus - deductions - chargeback;
          rowWarnings.push(`Calculated from ${hours} hours × ${formatCents(effectiveRate)}/hour, plus commission and bonus, less deductions and chargebacks.`);
        }
      } else if (employee.fixedSalaryCents !== null && employee.fixedSalaryCents > 0) {
        regular = regular ?? fixedSalaryForPeriod(employee.fixedSalaryCents, periodIndex);
        net = regular + overtime + commission + bonus - deductions - chargeback;
        rowWarnings.push(`Calculated from the saved fixed salary for the ${periodIndex === 1 ? "1–15" : "16–end"} pay period, plus commission and bonus, less deductions and chargebacks.`);
      }
    }

    if (netProvided && net !== null && regular !== null) {
      const calculated = regular + overtime + commission + bonus - deductions - chargeback;
      if (calculated !== net) rowWarnings.push("The listed pay components do not add up to the sheet's total pay. Check the source row before importing.");
    }

    if (net === null && !errors.some((error) => /Net salary payable|working hours|hourly rate/.test(error))) {
      errors.push("Enter a net salary or provide enough employee and hours data to calculate it");
    } else if (net !== null && net === 0 && enhance) {
      rowWarnings.push("Zero pay ($0.00) skipped.");
    } else if (net !== null && net <= 0) {
      errors.push("Net salary payable must be greater than zero");
    } else if (net !== null && net > 100_000_000) {
      errors.push("Net salary payable is unreasonably large");
    }

    let pendingEmployee: PendingEmployeeDraft | null = null;
    if (!employee) {
      if (net === 0 && enhance) {
        // Zero-pay row is skipped below without requiring an existing employee record.
      } else if (!ambiguousEmployeeName && employeeNameRaw && canCreateEmployees && (store || pendingStore) && net !== null && net > 0) {
        const cleanEmployeeName = aiRow?.normalizedEmployeeName || titleCaseName(employeeNameRaw);
        const storeIdentity = store?.id ?? pendingStore?.code ?? storeCodeRaw;
        pendingEmployee = {
          employeeNumber: employeeNumber || stableSalaryCode(input.companyId, `${storeIdentity}|${cleanEmployeeName}`, "SHEET-EMP"),
          name: cleanEmployeeName,
          salaryType: inferredHourlyRateCents ? "HOURLY" : "FIXED",
          hourlyRateCents: inferredHourlyRateCents,
          fixedSalaryCents: inferredHourlyRateCents ? null : net,
        };
        rowWarnings.push(`New employee "${cleanEmployeeName}" will be added.`);
      } else {
        errors.push(
          ambiguousEmployeeName
            ? `Employee name "${employeeNameRaw}" is not unique. Use a unique name and store combination.`
            : employeeNameRaw
              ? `Employee "${employeeNameRaw}" was not found`
              : "Employee name is missing",
        );
      }
    }

    const dueDateCell = get(raw, "dueDate");
    const parsedDue = dueDateCell ? parseFlexibleDate(dueDateCell) : null;
    if (dueDateCell && str(dueDateCell) && !parsedDue) rowWarnings.push("Due date could not be parsed; the pay period due date was used");
    const dueDate = parsedDue ?? salaryPeriodDates(year, month, periodIndex).dueDate;

    if (store && !canAccessStore(user, store.id)) errors.push("You do not have access to this store");

    // Duplicate within the uploaded file.
    const employeeKey = employee?.id ?? (pendingEmployee ? `new-emp:${addressMatchKey(pendingEmployee.name)}` : "");
    const storeKey = store?.id ?? (pendingStore ? `new-store:${addressMatchKey(pendingStore.addressLine1 || pendingStore.name)}` : "");
    if (employeeKey && storeKey) {
      const dupKey = `${employeeKey}:${storeKey}:${year}:${month}:${periodIndex}`;
      if (seen.has(dupKey)) errors.push(`Duplicate salary row for this employee in the file (first seen row ${seen.get(dupKey)})`);
      else seen.set(dupKey, i + 1);
    }

    rows.push({
      index: i,
      rowNumber: i + 2,
      employeeDbId: employee?.id ?? null,
      employeeNumber: employee?.employeeNumber ?? pendingEmployee?.employeeNumber ?? employeeNumber,
      employeeName: employee?.name ?? pendingEmployee?.name ?? employeeNameRaw,
      storeId: store?.id ?? null,
      storeCode: store?.code ?? pendingStore?.code ?? storeCodeRaw,
      storeName: store?.name ?? pendingStore?.name ?? "",
      periodYear: year,
      periodMonth: month,
      periodIndex,
      netSalaryCents: net,
      dueDate: dueDate.toISOString(),
      workingHours: hours !== null ? Math.round(hours * 100) / 100 : null,
      regularCents: regular,
      overtimeCents: overtime,
      bonusCents: bonus,
      commissionCents: commission,
      chargebackCents: chargeback,
      deductionsCents: deductions,
      notes: str(get(raw, "notes")),
      raw: redactSensitiveRows(input.headers, [raw], "")[0],
      errors,
      warnings: rowWarnings,
      action: "CREATE",
      needsStoreAssignment,
      inferredHourlyRateCents,
      pendingStore,
      pendingEmployee,
      storeAddressUpdate,
    });
  });

  // Existing salary records for the selected period (across stores).
  const existing = await prisma.salaryRecord.findMany({
    where: {
      periodYear: effectiveYear,
      periodMonth: effectiveMonth,
      store: { companyId: input.companyId, ...(storeScope.id ? { id: storeScope.id } : {}) },
    },
    include: { payable: true },
  });
  const existingMap = new Map(existing.map((r) => [`${r.employeeId}:${r.storeId}:${r.periodYear}:${r.periodMonth}:${r.periodIndex}`, r]));

  for (const row of rows) {
    if (row.errors.length > 0) {
      row.action = "ERROR";
      continue;
    }
    if (enhance && row.netSalaryCents === 0) {
      row.action = "SKIP_DUPLICATE";
      continue;
    }
    const exactMatch = row.employeeDbId && row.storeId
      ? existingMap.get(`${row.employeeDbId}:${row.storeId}:${row.periodYear}:${row.periodMonth}:${row.periodIndex}`)
      : undefined;
    const legacyMonthlyMatch = row.employeeDbId && row.storeId && row.periodIndex !== 0
      ? existingMap.get(`${row.employeeDbId}:${row.storeId}:${row.periodYear}:${row.periodMonth}:0`)
      : undefined;
    const match = exactMatch ?? legacyMonthlyMatch;
    if (match) {
      row.existingSalaryRecordId = match.id;
      row.existingPayableId = match.payable?.id;
      row.existingPaidCents = match.payable?.paidCents ?? 0;
      if (match.periodIndex === 0 && row.periodIndex !== 0) {
        row.action = "SKIP_DUPLICATE";
        row.warnings.push("A legacy monthly salary already exists for this employee and store; the monthly record was preserved.");
        continue;
      }
      const sameBreakdown = match.workingHoursHundredths === (row.workingHours === null ? null : Math.round(row.workingHours * 100))
        && match.regularCents === row.regularCents
        && match.overtimeCents === row.overtimeCents
        && match.bonusCents === row.bonusCents
        && match.commissionCents === row.commissionCents
        && match.chargebackCents === row.chargebackCents
        && match.deductionsCents === row.deductionsCents
        && match.notes === (row.notes || null);
      const sameDueDate = match.dueDate.toISOString() === row.dueDate;
      if (match.netSalaryCents === row.netSalaryCents && sameBreakdown && sameDueDate) row.action = "SKIP_DUPLICATE";
      else if (match.netSalaryCents === row.netSalaryCents) row.action = "UPDATE_BREAKDOWN";
      else if ((match.payable?.paidCents ?? 0) === 0 && (match.payable?.verifiedCents ?? 0) === 0) row.action = "UPDATE_UNPAID";
      else row.action = "ADJUST_PAID";
    } else {
      row.action = "CREATE";
    }
  }

  const valid = rows.filter((r) => r.action !== "ERROR");
  return {
    rows,
    validCount: valid.length,
    errorCount: rows.length - valid.length,
    createCount: valid.filter((r) => r.action === "CREATE").length,
    updateCount: valid.filter((r) => r.action === "UPDATE_BREAKDOWN" || r.action === "UPDATE_UNPAID").length,
    adjustCount: valid.filter((r) => r.action === "ADJUST_PAID").length,
    duplicateCount: valid.filter((r) => r.action === "SKIP_DUPLICATE").length,
    totalSalaryCents: valid.reduce((sum, r) => sum + (r.netSalaryCents ?? 0), 0),
    periodYear: effectiveYear,
    periodMonth: effectiveMonth,
    periodIndex: effectivePeriodIndex,
    warnings,
  };
}

type SplitMethod = (typeof NON_CASH_PAYMENT_METHOD_VALUES)[number];

function normalizeSalarySplit(
  input: {
    cashSplitCents?: number | null;
    bankSplitCents?: number | null;
    bankSplitMethod?: string | null;
  },
  netSalaryCents: number,
): { cashSplitCents: number | null; bankSplitCents: number | null; bankSplitMethod: SplitMethod | null } {
  const hasAny =
    (input.cashSplitCents !== undefined && input.cashSplitCents !== null) ||
    (input.bankSplitCents !== undefined && input.bankSplitCents !== null) ||
    Boolean(input.bankSplitMethod);
  if (!hasAny) {
    return { cashSplitCents: null, bankSplitCents: null, bankSplitMethod: null };
  }
  const cashCents = Number(input.cashSplitCents);
  const bankCents = Number(input.bankSplitCents);
  if (!Number.isSafeInteger(cashCents) || cashCents <= 0 || !Number.isSafeInteger(bankCents) || bankCents <= 0) {
    throw new ApiError(400, "Both Cash and Bank/Zelle split amounts must be positive", "invalid_amount");
  }
  if (cashCents + bankCents !== netSalaryCents) {
    throw new ApiError(400, "Cash and Bank/Zelle split amounts must add up to Net salary payable", "invalid_amount");
  }
  const method = typeof input.bankSplitMethod === "string" ? input.bankSplitMethod.trim().toUpperCase() : "";
  if (!NON_CASH_PAYMENT_METHOD_VALUES.includes(method as SplitMethod)) {
    throw new ApiError(400, "Choose a non-cash payment method (such as Zelle or ACH) for the bank split", "invalid");
  }
  return { cashSplitCents: cashCents, bankSplitCents: bankCents, bankSplitMethod: method as SplitMethod };
}

async function createSalaryAndPayable(
  tx: Prisma.TransactionClient,
  input: {
    companyId: string;
    storeId: string;
    employeeId: string;
    employeeName: string;
    employeePaymentMethod?: PaymentMethod | null;
    salaryCategoryId: string;
    createdById: string;
    periodYear: number;
    periodMonth: number;
    periodIndex: SalaryPeriodIndex;
    workingHours: number | null;
    regularCents: number | null;
    overtimeCents: number | null;
    bonusCents: number | null;
    commissionCents: number | null;
    chargebackCents: number | null;
    deductionsCents: number | null;
    netSalaryCents: number;
    cashSplitCents?: number | null;
    bankSplitCents?: number | null;
    bankSplitMethod?: SplitMethod | null;
    dueDate: Date;
    importId?: string | null;
    notes?: string | null;
  },
) {
  const split = input.cashSplitCents && input.bankSplitCents && input.bankSplitMethod
    ? { cashSplitCents: input.cashSplitCents, bankSplitCents: input.bankSplitCents, bankSplitMethod: input.bankSplitMethod }
    : null;
  const salary = await tx.salaryRecord.create({
    data: {
      employeeId: input.employeeId,
      storeId: input.storeId,
      periodYear: input.periodYear,
      periodMonth: input.periodMonth,
      periodIndex: input.periodIndex,
      workingHours: input.workingHours === null ? null : Math.round(input.workingHours),
      workingHoursHundredths: input.workingHours === null ? null : Math.round(input.workingHours * 100),
      regularCents: input.regularCents,
      overtimeCents: input.overtimeCents,
      bonusCents: input.bonusCents,
      commissionCents: input.commissionCents,
      chargebackCents: input.chargebackCents,
      deductionsCents: input.deductionsCents,
      netSalaryCents: input.netSalaryCents,
      cashSplitCents: split?.cashSplitCents ?? null,
      bankSplitCents: split?.bankSplitCents ?? null,
      bankSplitMethod: (split?.bankSplitMethod ?? null) as PaymentMethod | null,
      dueDate: input.dueDate,
      importId: input.importId ?? null,
      notes: input.notes || null,
    },
  });
  const baseDescription = `Salary - ${input.employeeName} - ${salaryPeriodLabel(input.periodYear, input.periodMonth, input.periodIndex)}`;
  if (split) {
    const bankLabel = PAYMENT_METHOD_LABELS[split.bankSplitMethod] ?? split.bankSplitMethod;
    const cashPayable = await tx.payable.create({
      data: {
        companyId: input.companyId,
        storeId: input.storeId,
        categoryId: input.salaryCategoryId,
        employeeId: input.employeeId,
        salaryRecordId: salary.id,
        preferredMethod: "CASH",
        source: "SALARY",
        billingYear: input.periodYear,
        billingMonth: input.periodMonth,
        dueDate: input.dueDate,
        description: `${baseDescription} (Cash)`,
        originalAmountCents: split.cashSplitCents,
        totalAmountCents: split.cashSplitCents,
        hasAmount: true,
        createdById: input.createdById,
        obligationStatus: "UPCOMING",
      },
    });
    const bankPayable = await tx.payable.create({
      data: {
        companyId: input.companyId,
        storeId: input.storeId,
        categoryId: input.salaryCategoryId,
        employeeId: input.employeeId,
        splitSalaryRecordId: salary.id,
        preferredMethod: split.bankSplitMethod as PaymentMethod,
        source: "SALARY",
        billingYear: input.periodYear,
        billingMonth: input.periodMonth,
        dueDate: input.dueDate,
        description: `${baseDescription} (${bankLabel})`,
        originalAmountCents: split.bankSplitCents,
        totalAmountCents: split.bankSplitCents,
        hasAmount: true,
        createdById: input.createdById,
        obligationStatus: "UPCOMING",
      },
    });
    await recalcPayable(tx, cashPayable.id);
    await recalcPayable(tx, bankPayable.id);
    return { salary, payable: cashPayable, splitPayable: bankPayable };
  }
  const payable = await tx.payable.create({
    data: {
      companyId: input.companyId,
      storeId: input.storeId,
      categoryId: input.salaryCategoryId,
      employeeId: input.employeeId,
      salaryRecordId: salary.id,
      preferredMethod: input.employeePaymentMethod ?? null,
      source: "SALARY",
      billingYear: input.periodYear,
      billingMonth: input.periodMonth,
      dueDate: input.dueDate,
      description: baseDescription,
      originalAmountCents: input.netSalaryCents,
      totalAmountCents: input.netSalaryCents,
      hasAmount: true,
      createdById: input.createdById,
      obligationStatus: "UPCOMING",
    },
  });
  await recalcPayable(tx, payable.id);
  return { salary, payable, splitPayable: null };
}

export interface ConfirmSalaryInput {
  companyId: string;
  periodYear: number;
  periodMonth: number;
  periodIndex?: number;
  fileName: string;
  storedPath: string | null;
  fileHash: string;
  headers: string[];
  rows: unknown[][];
  mapping: Record<string, number>;
  overrides?: Record<string, { employeeId?: string; storeId?: string; netSalaryCents?: number; dueDate?: string }>;
  preview: SalaryPreview;
}

export async function confirmSalaryImport(
  user: AuthUser,
  input: ConfirmSalaryInput,
  options?: SalaryImportOptions & { precomputedPreview?: SalaryPreview },
) {
  if (!hasPermission(user, PERMISSIONS.SALARY_IMPORT)) throw new ApiError(403, "You do not have permission to import salaries", "forbidden");
  assertCompanyAccess(user, input.companyId);
  validateSalaryImportShape(input);
  if (!input.fileHash || !input.fileName.trim()) throw new ApiError(400, "Salary file identity is missing", "invalid_upload");
  // Idempotency: the same file cannot create a second import batch.
  const existingImport = await prisma.salaryImport.findFirst({
    where: { companyId: input.companyId, fileHash: input.fileHash, status: "CONFIRMED" },
  });
  if (existingImport) {
    return { importId: existingImport.id, duplicateFile: true, created: 0, updated: 0, adjusted: 0, skipped: 0 };
  }

  const fresh = options?.precomputedPreview ?? await previewSalaryImport(user, {
    companyId: input.companyId,
    periodYear: input.periodYear,
    periodMonth: input.periodMonth,
    periodIndex: input.periodIndex,
    headers: input.headers,
    rows: input.rows,
    mapping: input.mapping,
  }, options);
  if (fresh.errorCount === fresh.rows.length) {
    throw new ApiError(400, "No valid rows to import", "no_valid_rows");
  }

  // Apply explicit corrections made in the preview UI.
  if (input.overrides !== undefined) {
    if (!input.overrides || typeof input.overrides !== "object" || Array.isArray(input.overrides)) {
      throw new ApiError(400, "Salary row corrections are invalid", "invalid_override");
    }
    for (const [key, override] of Object.entries(input.overrides)) {
      const rowIndex = /^\d+$/.test(key) ? Number(key) : -1;
      const row = fresh.rows[rowIndex];
      if (!row || !override || typeof override !== "object" || Array.isArray(override)) {
        throw new ApiError(400, "A salary row correction is invalid", "invalid_override");
      }
      const allowedOverrideFields = new Set(["employeeId", "storeId", "netSalaryCents", "dueDate"]);
      if (Object.keys(override).some((field) => !allowedOverrideFields.has(field))) {
        throw new ApiError(400, "A salary row correction contains an unknown field", "invalid_override");
      }
      if (override.employeeId !== undefined && typeof override.employeeId !== "string") {
        throw new ApiError(400, "Corrected employee is invalid", "invalid_override");
      }
      if (override.storeId !== undefined && typeof override.storeId !== "string") {
        throw new ApiError(400, "Corrected store is invalid", "invalid_override");
      }
      if (override.dueDate !== undefined && typeof override.dueDate !== "string") {
        throw new ApiError(400, "Corrected due date is invalid", "invalid_override");
      }
      if (override.netSalaryCents !== undefined) {
        if (!Number.isSafeInteger(override.netSalaryCents) || override.netSalaryCents <= 0 || override.netSalaryCents > MAX_AMOUNT_CENTS) {
          throw new ApiError(400, "Corrected net salary is invalid", "invalid_override");
        }
        row.netSalaryCents = override.netSalaryCents;
      }
      if (override.employeeId) {
        const storeScope = accessibleStoreFilter(user);
        const emp = await prisma.employee.findFirst({
          where: {
            id: override.employeeId,
            OR: [
              { store: { companyId: input.companyId, ...(storeScope.id ? { id: storeScope.id } : {}) } },
              { storeAssignments: { some: { store: { companyId: input.companyId, ...(storeScope.id ? { id: storeScope.id } : {}) } } } },
            ],
          },
          include: { store: true, storeAssignments: true },
        });
        if (emp) {
          row.employeeDbId = emp.id;
          row.employeeNumber = emp.employeeNumber;
          row.employeeName = emp.name;
          row.pendingEmployee = null;
        } else row.errors.push("Selected employee not found");
      }
      if (override.storeId) {
        const storeScope = accessibleStoreFilter(user);
        const store = await prisma.store.findFirst({
          where: {
            id: override.storeId,
            companyId: input.companyId,
            ...(storeScope.id ? { id: storeScope.id } : {}),
          },
        });
        if (store) {
          row.storeId = store.id;
          row.storeCode = store.code;
          row.storeName = store.name;
          row.pendingStore = null;
        } else row.errors.push("Selected store not found");
      }
      if (override.dueDate) {
        const d = parseFlexibleDate(override.dueDate);
        if (!d) throw new ApiError(400, "Corrected due date is invalid", "invalid_override");
        row.dueDate = d.toISOString();
      }
      if (row.employeeDbId && row.storeId) {
        const employee = await prisma.employee.findFirst({
          where: {
            id: row.employeeDbId,
            OR: [
              { storeId: row.storeId },
              { storeAssignments: { some: { storeId: row.storeId } } },
            ],
          },
        });
        if (!employee) row.errors.push("Selected employee is not assigned to the selected store");
      }
      row.action = row.errors.length ? "ERROR" : row.action === "ERROR" ? "CREATE" : row.action;
    }
  }

  const validRows = fresh.rows.filter(
    (r) => r.action !== "ERROR" && (r.employeeDbId || r.pendingEmployee) && (r.storeId || r.pendingStore) && (r.netSalaryCents ?? 0) > 0,
  );
  if (validRows.length === 0) throw new ApiError(400, "No valid rows to import", "no_valid_rows");

  const salaryCategory = await prisma.expenseCategory.findUnique({ where: { code: "SALARIES" } });
  if (!salaryCategory) throw new ApiError(500, "The Salaries expense category is missing", "configuration");

  const totalSalaryCents = validRows.reduce((sum, r) => sum + (r.netSalaryCents ?? 0), 0);
  if (!Number.isSafeInteger(totalSalaryCents) || totalSalaryCents > MAX_AMOUNT_CENTS) {
    throw new ApiError(400, "The salary import total exceeds the maximum supported amount", "invalid_amount");
  }

  const companyRecord = await prisma.company.findUnique({ where: { id: input.companyId }, select: { currency: true } });
  const companyCurrency = companyRecord?.currency ?? "USD";
  const canUpdateStores = hasPermission(user, PERMISSIONS.STORE_MANAGE);
  const canCreateStores = Boolean(options?.enhance) && canUpdateStores && user.storeIds.length === 0;
  const canManageEmployees = Boolean(options?.enhance) && hasPermission(user, PERMISSIONS.EMPLOYEE_MANAGE);

  return prisma.$transaction(async (tx) => {
    // Serialize retries of the same import and payroll period writes. Advisory
    // locks keep the check-and-insert sequence atomic without holding table locks.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${input.companyId}), hashtext(${input.fileHash})) IS NOT NULL AS locked`;
    const duplicateBatch = await tx.salaryImport.findFirst({
      where: { companyId: input.companyId, fileHash: input.fileHash, status: "CONFIRMED" },
    });
    if (duplicateBatch) {
      return { importId: duplicateBatch.id, duplicateFile: true, created: 0, updated: 0, adjusted: 0, skipped: 0 };
    }

    const createdStores = new Map<string, { id: string; code: string; name: string }>();
    const createdEmployees = new Map<string, { id: string; employeeNumber: string; name: string }>();
    const enrichedStores = new Set<string>();

    for (const row of validRows) {
      if (!row.storeId && row.pendingStore) {
        if (!canCreateStores) {
          throw new ApiError(403, "You do not have permission to create stores during import", "forbidden");
        }
        const cacheKey = `${row.pendingStore.code}:${addressMatchKey(row.pendingStore.addressLine1 || row.pendingStore.name)}`;
        let resolvedStore = createdStores.get(cacheKey);
        if (!resolvedStore) {
          const existingStore = await tx.store.findUnique({
            where: { companyId_code: { companyId: input.companyId, code: row.pendingStore.code } },
            select: { id: true, code: true, name: true },
          });
          if (existingStore) {
            resolvedStore = existingStore;
          } else {
            const parsed = parseStoreAddress({
              name: row.pendingStore.name,
              addressLine1: row.pendingStore.addressLine1,
              city: row.pendingStore.city,
              state: row.pendingStore.state,
              postalCode: row.pendingStore.postalCode,
            });
            const created = await tx.store.create({
              data: {
                companyId: input.companyId,
                code: row.pendingStore.code,
                name: parsed.name || row.pendingStore.name,
                addressLine1: parsed.addressLine1 || row.pendingStore.addressLine1 || null,
                city: parsed.city || row.pendingStore.city || null,
                state: (parsed.state && isUSState(parsed.state) ? parsed.state : null) || (row.pendingStore.state && isUSState(row.pendingStore.state) ? row.pendingStore.state : null),
                postalCode: parsed.postalCode || row.pendingStore.postalCode || null,
                status: "ACTIVE",
                currency: companyCurrency,
              },
              select: { id: true, code: true, name: true },
            });
            await writeAudit({
              userId: user.id,
              userEmail: user.email,
              action: "STORE_CREATED",
              entityType: "Store",
              entityId: created.id,
              after: created,
              reason: "Auto-created from AI-enhanced salary import",
            }, tx);
            resolvedStore = created;
          }
          createdStores.set(cacheKey, resolvedStore);
        }
        row.storeId = resolvedStore.id;
        row.storeCode = resolvedStore.code;
        row.storeName = resolvedStore.name;
      } else if (row.storeId && row.storeAddressUpdate && canUpdateStores && !enrichedStores.has(row.storeId)) {
        enrichedStores.add(row.storeId);
        await tx.store.update({
          where: { id: row.storeId },
          data: row.storeAddressUpdate,
        }).catch(() => undefined);
      }

      if (!row.employeeDbId && row.pendingEmployee && row.storeId) {
        if (!canManageEmployees) {
          throw new ApiError(403, "You do not have permission to create employees during import", "forbidden");
        }
        const empKey = row.pendingEmployee.employeeNumber;
        let resolvedEmployee = createdEmployees.get(empKey);
        if (!resolvedEmployee) {
          const existingEmp = await tx.employee.findUnique({
            where: { employeeNumber: empKey },
            select: {
              id: true,
              employeeNumber: true,
              name: true,
              store: { select: { companyId: true } },
              storeAssignments: { select: { store: { select: { companyId: true } } } },
            },
          });
          const belongsToCompany = existingEmp
            ? existingEmp.store?.companyId === input.companyId || existingEmp.storeAssignments.some((a) => a.store.companyId === input.companyId)
            : false;
          if (existingEmp && !belongsToCompany) {
            throw new ApiError(409, `Employee number ${empKey} is already used by another workspace`, "employee_conflict");
          }
          if (existingEmp && belongsToCompany) {
            resolvedEmployee = { id: existingEmp.id, employeeNumber: existingEmp.employeeNumber, name: existingEmp.name };
          } else {
            const startDate = new Date(Date.UTC(row.periodYear, row.periodMonth - 1, 1, 18));
            const created = await tx.employee.create({
              data: {
                employeeNumber: empKey,
                name: row.pendingEmployee.name,
                storeId: row.storeId,
                employmentStartDate: startDate,
                status: "ACTIVE",
                salaryType: row.pendingEmployee.salaryType,
                hourlyRateCents: row.pendingEmployee.hourlyRateCents,
                fixedSalaryCents: row.pendingEmployee.fixedSalaryCents,
              },
              select: { id: true, employeeNumber: true, name: true },
            });
            await tx.employeeStoreAssignment.create({
              data: { employeeId: created.id, storeId: row.storeId, effectiveFrom: startDate, allocationPercent: 100 },
            });
            await writeAudit({
              userId: user.id,
              userEmail: user.email,
              action: "EMPLOYEE_CREATED",
              entityType: "Employee",
              entityId: created.id,
              after: created,
              reason: "Auto-created from AI-enhanced salary import",
            }, tx);
            resolvedEmployee = created;
          }
          createdEmployees.set(empKey, resolvedEmployee);
        }
        row.employeeDbId = resolvedEmployee.id;
        row.employeeNumber = resolvedEmployee.employeeNumber;
        row.employeeName = resolvedEmployee.name;
      } else if (row.employeeDbId && row.storeId && row.needsStoreAssignment && canManageEmployees) {
        const existingAssignment = await tx.employeeStoreAssignment.findFirst({
          where: { employeeId: row.employeeDbId, storeId: row.storeId },
          select: { id: true },
        });
        if (!existingAssignment) {
          await tx.employeeStoreAssignment.create({
            data: {
              employeeId: row.employeeDbId,
              storeId: row.storeId,
              effectiveFrom: new Date(Date.UTC(row.periodYear, row.periodMonth - 1, 1, 18)),
              allocationPercent: 100,
            },
          });
        }
      }
    }

    const payrollKeys = [...new Set(validRows.map((row) => `${row.employeeDbId}:${row.storeId}:${row.periodYear}:${row.periodMonth}:${row.periodIndex}`))].sort();
    for (const key of payrollKeys) {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${key})) IS NOT NULL AS locked`;
    }

    const batch = await tx.salaryImport.create({
      data: {
        companyId: input.companyId,
        status: "CONFIRMED",
        fileName: input.fileName,
        storedPath: input.storedPath,
        fileHash: input.fileHash,
        periodYear: fresh.periodYear,
        periodMonth: fresh.periodMonth,
        periodIndex: fresh.periodIndex,
        mapping: input.mapping as never,
        rowCount: fresh.rows.length,
        validCount: validRows.length,
        errorCount: fresh.errorCount,
        totalSalaryCents,
        uploadedById: user.id,
        confirmedAt: new Date(),
      },
    });

    let created = 0;
    let updated = 0;
    let adjusted = 0;
    let skipped = 0;

    for (const row of fresh.rows) {
      const importRow = await tx.salaryImportRow.create({
        data: {
          importId: batch.id,
          rowNumber: row.rowNumber,
          raw: row.raw as never,
          employeeId: row.employeeDbId,
          employeeName: row.employeeName,
          storeCode: row.storeCode,
          periodYear: row.periodYear,
          periodMonth: row.periodMonth,
          periodIndex: row.periodIndex,
          netSalaryCents: row.netSalaryCents,
          dueDate: row.dueDate ? new Date(row.dueDate) : null,
          valid: row.action !== "ERROR",
          errors: row.errors.length ? (row.errors as never) : undefined,
        },
      });
      if (row.action === "SKIP_DUPLICATE") {
        if (row.existingSalaryRecordId) {
          await tx.salaryImportRow.update({ where: { id: importRow.id }, data: { salaryRecordId: row.existingSalaryRecordId } });
        }
        skipped += 1;
        continue;
      }
      if (row.action === "ERROR") continue;

      const net = row.netSalaryCents!;
      const store = await tx.store.findFirst({ where: { id: row.storeId!, companyId: input.companyId } });
      if (!store) continue;

      const existing = await tx.salaryRecord.findFirst({
        where: {
          employeeId: row.employeeDbId!,
          storeId: store.id,
          periodYear: row.periodYear,
          periodMonth: row.periodMonth,
          periodIndex: row.periodIndex,
        },
        include: { payable: true },
      });
      if (existing?.payable) {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`payment-payable:${existing.payable.id}`})) IS NOT NULL AS locked`;
      }

      if (!existing) {
        const { salary } = await createSalaryAndPayable(tx, {
          companyId: store.companyId,
          storeId: store.id,
          employeeId: row.employeeDbId!,
          employeeName: row.employeeName,
          salaryCategoryId: salaryCategory.id,
          createdById: user.id,
          periodYear: row.periodYear,
          periodMonth: row.periodMonth,
          periodIndex: row.periodIndex,
          workingHours: row.workingHours,
          regularCents: row.regularCents,
          overtimeCents: row.overtimeCents,
          bonusCents: row.bonusCents,
          commissionCents: row.commissionCents,
          chargebackCents: row.chargebackCents,
          deductionsCents: row.deductionsCents,
          netSalaryCents: net,
          dueDate: new Date(row.dueDate),
          importId: batch.id,
          notes: row.notes || null,
        });
        await tx.salaryImportRow.update({ where: { id: importRow.id }, data: { salaryRecordId: salary.id } });
        created += 1;
        continue;
      }

      const salaryBreakdown = {
        workingHours: row.workingHours === null ? null : Math.round(row.workingHours),
        workingHoursHundredths: row.workingHours === null ? null : Math.round(row.workingHours * 100),
        regularCents: row.regularCents,
        overtimeCents: row.overtimeCents,
        bonusCents: row.bonusCents,
        commissionCents: row.commissionCents,
        chargebackCents: row.chargebackCents,
        deductionsCents: row.deductionsCents,
      };
      if (existing.netSalaryCents === net) {
        const breakdownChanged = Object.entries(salaryBreakdown).some(([key, value]) => existing[key as keyof typeof existing] !== value);
        if (breakdownChanged || existing.dueDate.toISOString() !== row.dueDate) {
          await tx.salaryRecord.update({
            where: { id: existing.id },
            data: { ...salaryBreakdown, dueDate: new Date(row.dueDate), importId: batch.id, notes: row.notes || null },
          });
          updated += 1;
        } else skipped += 1;
        await tx.salaryImportRow.update({ where: { id: importRow.id }, data: { salaryRecordId: existing.id } });
        continue;
      }

      const payable = existing.payable;
      await tx.salaryRecord.update({
        where: { id: existing.id },
        data: { ...salaryBreakdown, netSalaryCents: net, dueDate: new Date(row.dueDate), importId: batch.id, notes: row.notes || null },
      });

      if (!payable) {
        // Salary record exists without a payable (legacy/import edge case).
        const p = await tx.payable.create({
          data: {
            companyId: store.companyId,
            storeId: existing.storeId,
            categoryId: salaryCategory.id,
            employeeId: existing.employeeId,
            salaryRecordId: existing.id,
            source: "SALARY",
            billingYear: existing.periodYear,
            billingMonth: existing.periodMonth,
            dueDate: existing.dueDate,
            description: `Salary - ${row.employeeName} - ${salaryPeriodLabel(row.periodYear, row.periodMonth, row.periodIndex)}`,
            originalAmountCents: net,
            totalAmountCents: net,
            hasAmount: true,
            createdById: user.id,
          },
        });
        await recalcPayable(tx, p.id);
        updated += 1;
      } else if (payable.paidCents === 0 && payable.verifiedCents === 0) {
        await tx.payable.update({
          where: { id: payable.id },
          data: { originalAmountCents: net, totalAmountCents: net, hasAmount: true },
        });
        await recalcPayable(tx, payable.id);
        await writeAudit(
          {
            userId: user.id,
            userEmail: user.email,
            action: "SALARY_UPDATED",
            entityType: "Payable",
            entityId: payable.id,
            before: { netSalaryCents: existing.netSalaryCents },
            after: { netSalaryCents: net },
            reason: "Corrected salary sheet",
          },
          tx,
        );
        updated += 1;
      } else {
        const delta = net - existing.netSalaryCents;
        if (delta !== 0) {
          await tx.payableAdjustment.create({
            data: {
              payableId: payable.id,
              amountCents: delta,
              reason: `Salary correction after payment (${salaryPeriodLabel(row.periodYear, row.periodMonth, row.periodIndex)})`,
              createdById: user.id,
            },
          });
          await tx.payable.update({
            where: { id: payable.id },
            data: {
              adjustmentCents: { increment: delta },
              totalAmountCents: { increment: delta },
              hasAmount: true,
            },
          });
          await recalcPayable(tx, payable.id);
        }
        adjusted += 1;
      }
      await tx.salaryImportRow.update({ where: { id: importRow.id }, data: { salaryRecordId: existing.id } });
    }

    await tx.salaryImport.update({
      where: { id: batch.id },
      data: { validCount: created + updated + adjusted + skipped },
    });

    await writeAudit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "SALARY_IMPORT_CONFIRMED",
        entityType: "SalaryImport",
        entityId: batch.id,
        after: {
          fileName: input.fileName,
          periodYear: input.periodYear,
          periodMonth: input.periodMonth,
          periodIndex: fresh.periodIndex,
          created,
          updated,
          adjusted,
          skipped,
          totalSalaryCents,
        },
      },
      tx,
    );

    return { importId: batch.id, duplicateFile: false, created, updated, adjusted, skipped };
  }, { maxWait: 10_000, timeout: 120_000 });
}

export interface ManualSalaryItemInput {
  employeeId: string;
  storeId: string;
  periodYear: number;
  periodMonth: number;
  periodIndex?: SalaryPeriodIndex;
  dueDate?: string | null;
  workingHours?: number | null;
  regularCents?: number | null;
  overtimeCents?: number | null;
  bonusCents?: number | null;
  commissionCents?: number | null;
  chargebackCents?: number | null;
  deductionsCents?: number | null;
  netSalaryCents?: number | null;
  paymentMethod?: string | null;
  cashSplitCents?: number | null;
  bankSplitCents?: number | null;
  bankSplitMethod?: string | null;
  notes?: string | null;
}

function normalizeOptionalPaymentMethod(value: unknown): PaymentMethod | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value !== "string") throw new ApiError(400, "Payment method is invalid", "invalid");
  const normalized = value.trim().toUpperCase();
  if (!normalized) return null;
  if (!(normalized in PAYMENT_METHOD_LABELS)) {
    throw new ApiError(400, `Unsupported payment method: ${value}`, "invalid");
  }
  return normalized as PaymentMethod;
}

function validateNonNegativeCents(value: number | null | undefined, label: string, requiredNull = false): number | null {
  if (value === undefined || value === null) return requiredNull ? null : 0;
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_AMOUNT_CENTS) {
    throw new ApiError(400, `${label} must be a non-negative whole-cent amount`, "invalid_amount");
  }
  return value;
}

/** Create one or more manual salary records and matching salary bills without an uploaded sheet. */
export async function createManualSalaries(
  user: AuthUser,
  input: { companyId: string; items: ManualSalaryItemInput[] },
) {
  if (!hasSalaryPermission(user, "create") && !hasPermission(user, PERMISSIONS.PAYABLE_EDIT)) {
    throw new ApiError(403, "You do not have permission to add salary records", "forbidden");
  }
  assertCompanyAccess(user, input.companyId);
  if (!Array.isArray(input.items) || input.items.length === 0 || input.items.length > 200) {
    throw new ApiError(400, "Provide between 1 and 200 salary records", "invalid");
  }

  const salaryCategory = await prisma.expenseCategory.findUnique({ where: { code: "SALARIES" } });
  if (!salaryCategory) throw new ApiError(500, "The Salaries expense category is missing", "configuration");

  const storeScope = accessibleStoreFilter(user);
  const [stores, employees] = await Promise.all([
    prisma.store.findMany({
      where: { companyId: input.companyId, ...(storeScope.id ? { id: storeScope.id } : {}) },
      select: { id: true, companyId: true, name: true, state: true },
    }),
    prisma.employee.findMany({
      where: {
        OR: [
          { companyId: input.companyId },
          { store: { companyId: input.companyId } },
          { storeAssignments: { some: { store: { companyId: input.companyId } } } },
        ],
      },
      include: { storeAssignments: { select: { storeId: true } }, store: { select: { state: true } } },
    }),
  ]);
  const storeMap = new Map(stores.map((s) => [s.id, s]));
  const employeeMap = new Map(employees.map((e) => [e.id, e]));
  const canManageEmployees = hasPermission(user, PERMISSIONS.EMPLOYEE_MANAGE);

  const normalized = input.items.map((item, idx) => {
    const rowLabel = input.items.length > 1 ? `Row ${idx + 1}: ` : "";
    if (!item || typeof item !== "object") throw new ApiError(400, `${rowLabel}Invalid salary record`, "invalid");
    const periodYear = Number(item.periodYear);
    const periodMonth = Number(item.periodMonth);
    const periodIndex = Number(item.periodIndex ?? 1);
    if (!Number.isInteger(periodYear) || periodYear < 2000 || periodYear > 2100 || !Number.isInteger(periodMonth) || periodMonth < 1 || periodMonth > 12) {
      throw new ApiError(400, `${rowLabel}Choose a valid billing month and year`, "invalid_period");
    }
    if (periodIndex !== 1 && periodIndex !== 2) throw new ApiError(400, `${rowLabel}Choose the first or second salary period`, "invalid_period");
    const employee = employeeMap.get(String(item.employeeId ?? ""));
    if (!employee) {
      throw new ApiError(404, `${rowLabel}Employee not found in this company`, "not_found");
    }
    let store = storeMap.get(String(item.storeId ?? ""));
    if (!store) {
      // State-based employees are not bound to one store; use a store in their state for the obligation.
      const employeeState = employee.state ?? employee.store?.state ?? null;
      if (employeeState) store = [...storeMap.values()].find((candidate) => candidate.state === employeeState);
    }
    if (!store || !canAccessStore(user, store.id)) {
      throw new ApiError(403, `${rowLabel}Choose an accessible store`, "store_forbidden");
    }
    const isAssigned =
      employee.storeId === store.id ||
      employee.storeAssignments.some((a) => a.storeId === store.id) ||
      (!employee.storeId && Boolean(employee.state) && employee.state === store.state);
    if (!isAssigned && !canManageEmployees) {
      throw new ApiError(403, `${rowLabel}${employee.name} is not assigned to ${store.name}`, "forbidden");
    }

    const workingHours = item.workingHours === undefined || item.workingHours === null ? null : Number(item.workingHours);
    if (workingHours !== null && (!Number.isFinite(workingHours) || workingHours < 0 || workingHours > 744 || Math.abs(workingHours * 100 - Math.round(workingHours * 100)) > 1e-6)) {
      throw new ApiError(400, `${rowLabel}Working hours must be between 0 and 744 (up to 2 decimal places)`, "invalid");
    }
    let regularCents = validateNonNegativeCents(item.regularCents, `${rowLabel}Regular pay`, true);
    const overtimeCents = validateNonNegativeCents(item.overtimeCents, `${rowLabel}Overtime`) ?? 0;
    const bonusCents = validateNonNegativeCents(item.bonusCents, `${rowLabel}Bonus`) ?? 0;
    const commissionCents = validateNonNegativeCents(item.commissionCents, `${rowLabel}Commission`) ?? 0;
    const chargebackCents = validateNonNegativeCents(item.chargebackCents, `${rowLabel}Chargeback`) ?? 0;
    const deductionsCents = validateNonNegativeCents(item.deductionsCents, `${rowLabel}Deductions`) ?? 0;

    if (regularCents === null) {
      if (employee.salaryType === "HOURLY" && workingHours !== null && workingHours > 0 && employee.hourlyRateCents) {
        regularCents = Math.round(workingHours * employee.hourlyRateCents);
      } else if (employee.salaryType === "FIXED" && employee.fixedSalaryCents) {
        regularCents = fixedSalaryForPeriod(employee.fixedSalaryCents, periodIndex as SalaryPeriodIndex);
      }
    }

    let netSalaryCents = item.netSalaryCents === undefined || item.netSalaryCents === null ? null : Number(item.netSalaryCents);
    if (netSalaryCents === null) {
      netSalaryCents = (regularCents ?? 0) + overtimeCents + bonusCents + commissionCents - chargebackCents - deductionsCents;
    }
    if (netSalaryCents === null || !Number.isSafeInteger(netSalaryCents) || netSalaryCents < 0 || netSalaryCents > MAX_AMOUNT_CENTS) {
      throw new ApiError(400, `${rowLabel}Net salary payable cannot be negative`, "invalid_amount");
    }
    const split = normalizeSalarySplit(
      {
        cashSplitCents: item.cashSplitCents ?? null,
        bankSplitCents: item.bankSplitCents ?? null,
        bankSplitMethod: item.bankSplitMethod ?? null,
      },
      netSalaryCents,
    );
    const explicitPaymentMethod = normalizeOptionalPaymentMethod(item.paymentMethod);

    let dueDate = salaryPeriodDates(periodYear, periodMonth, periodIndex as SalaryPeriodIndex).dueDate;
    if (item.dueDate) {
      const parsed = parseFlexibleDate(item.dueDate);
      if (!parsed) throw new ApiError(400, `${rowLabel}Due date is invalid`, "invalid_date");
      dueDate = parsed;
    }

    return {
      employee,
      store,
      needsAssignment: !isAssigned,
      periodYear,
      periodMonth,
      periodIndex: periodIndex as SalaryPeriodIndex,
      dueDate,
      workingHours: workingHours !== null ? Math.round(workingHours * 100) / 100 : null,
      regularCents,
      overtimeCents,
      bonusCents,
      commissionCents,
      chargebackCents,
      deductionsCents,
      netSalaryCents,
      paymentMethod: explicitPaymentMethod !== undefined ? explicitPaymentMethod : employee.paymentMethod,
      ...split,
      notes: item.notes?.trim() ? item.notes.trim().slice(0, 1000) : null,
    };
  });

  // Approved employee chargebacks must always reduce pay, even if a form or
  // imported sheet omitted them. Only the shortfall is applied to avoid double counting.
  const [approved, existingChargebacks] = await Promise.all([
    prisma.employeeChargeback.groupBy({
      by: ["employeeId", "deductionYear", "deductionMonth"],
      where: {
        companyId: input.companyId,
        status: "APPROVED",
        OR: normalized.map((row) => ({
          employeeId: row.employee.id,
          deductionYear: row.periodYear,
          deductionMonth: row.periodMonth,
        })),
      },
      _sum: { amountCents: true },
    }),
    prisma.salaryRecord.groupBy({
      by: ["employeeId", "periodYear", "periodMonth", "periodIndex"],
      where: {
        status: { not: "CANCELLED" },
        OR: normalized.map((row) => ({
          employeeId: row.employee.id,
          periodYear: row.periodYear,
          periodMonth: row.periodMonth,
          periodIndex: row.periodIndex,
        })),
      },
      _sum: { chargebackCents: true },
    }),
  ]);
  const approvedByEmployee = new Map(
    approved.map((row) => [`${row.employeeId}:${row.deductionYear}:${row.deductionMonth}`, row._sum.amountCents ?? 0]),
  );
  const appliedByEmployeeTerm = new Map(
    existingChargebacks.map((row) => [
      `${row.employeeId}:${row.periodYear}:${row.periodMonth}:${row.periodIndex}`,
      row._sum.chargebackCents ?? 0,
    ]),
  );
  for (const row of normalized) {
    const termKey = `${row.employee.id}:${row.periodYear}:${row.periodMonth}:${row.periodIndex}`;
    const approvedMonthlyCents = approvedByEmployee.get(`${row.employee.id}:${row.periodYear}:${row.periodMonth}`) ?? 0;
    const alreadyAppliedCents = appliedByEmployeeTerm.get(termKey) ?? 0;
    const remainingTermCap = Math.max(0, fixedSalaryForPeriod(approvedMonthlyCents, row.periodIndex) - alreadyAppliedCents);
    if (remainingTermCap > (row.chargebackCents ?? 0)) {
      const extra = remainingTermCap - (row.chargebackCents ?? 0);
      row.chargebackCents = remainingTermCap;
      row.netSalaryCents -= extra;
      if (row.netSalaryCents < 0) {
        throw new ApiError(
          400,
          `Approved chargebacks exceed the salary for ${row.employee.name} (${salaryPeriodLabel(row.periodYear, row.periodMonth, row.periodIndex)})`,
          "invalid_amount",
        );
      }
    }
    appliedByEmployeeTerm.set(termKey, alreadyAppliedCents + (row.chargebackCents ?? 0));
  }

  const seenKeys = new Set<string>();
  for (const row of normalized) {
    const key = `${row.employee.id}:${row.store.id}:${row.periodYear}:${row.periodMonth}:${row.periodIndex}`;
    if (seenKeys.has(key)) {
      throw new ApiError(400, `Duplicate entry for ${row.employee.name} at ${row.store.name} (${salaryPeriodLabel(row.periodYear, row.periodMonth, row.periodIndex)})`, "duplicate");
    }
    seenKeys.add(key);
  }

  const batchTotal = normalized.reduce((sum, row) => sum + row.netSalaryCents, 0);
  if (!Number.isSafeInteger(batchTotal) || batchTotal > MAX_AMOUNT_CENTS) {
    throw new ApiError(400, "Total batch salary exceeds the maximum supported amount", "invalid_amount");
  }

  return prisma.$transaction(async (tx) => {
    const lockKeys = [...seenKeys].sort();
    for (const key of lockKeys) {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${key})) IS NOT NULL AS locked`;
    }

    const createdRecords: { id: string; payableId: string; employeeName: string; storeName: string; netSalaryCents: number }[] = [];
    for (const row of normalized) {
      const existing = await tx.salaryRecord.findUnique({
        where: {
          employeeId_storeId_periodYear_periodMonth_periodIndex: {
            employeeId: row.employee.id,
            storeId: row.store.id,
            periodYear: row.periodYear,
            periodMonth: row.periodMonth,
            periodIndex: row.periodIndex,
          },
        },
        select: { id: true },
      });
      const legacyMonthly = row.periodIndex === 0 ? null : await tx.salaryRecord.findFirst({
        where: {
          employeeId: row.employee.id,
          storeId: row.store.id,
          periodYear: row.periodYear,
          periodMonth: row.periodMonth,
          periodIndex: 0,
        },
        select: { id: true },
      });
      if (existing) {
        throw new ApiError(
          409,
          `Salary record already exists for ${row.employee.name} at ${row.store.name} (${salaryPeriodLabel(row.periodYear, row.periodMonth, row.periodIndex)}). Edit the existing record instead.`,
          "duplicate_salary",
        );
      }
      if (legacyMonthly) {
        throw new ApiError(
          409,
          `A legacy monthly salary already exists for ${row.employee.name} at ${row.store.name} (${periodLabel(row.periodYear, row.periodMonth)}). Edit the monthly record instead.`,
          "legacy_monthly_salary",
        );
      }

      if (row.needsAssignment) {
        await tx.employeeStoreAssignment.create({
          data: {
            employeeId: row.employee.id,
            storeId: row.store.id,
            effectiveFrom: new Date(Date.UTC(row.periodYear, row.periodMonth - 1, 1, 18)),
            allocationPercent: 100,
          },
        });
      }

      const { salary, payable } = await createSalaryAndPayable(tx, {
        companyId: input.companyId,
        storeId: row.store.id,
        employeeId: row.employee.id,
        employeeName: row.employee.name,
        employeePaymentMethod: row.paymentMethod,
        salaryCategoryId: salaryCategory.id,
        createdById: user.id,
        periodYear: row.periodYear,
        periodMonth: row.periodMonth,
        periodIndex: row.periodIndex,
        workingHours: row.workingHours,
        regularCents: row.regularCents,
        overtimeCents: row.overtimeCents,
        bonusCents: row.bonusCents,
        commissionCents: row.commissionCents,
        chargebackCents: row.chargebackCents,
        deductionsCents: row.deductionsCents,
        netSalaryCents: row.netSalaryCents,
        cashSplitCents: row.cashSplitCents,
        bankSplitCents: row.bankSplitCents,
        bankSplitMethod: row.bankSplitMethod,
        dueDate: row.dueDate,
        importId: null,
        notes: row.notes,
      });

      await writeAudit(
        {
          userId: user.id,
          userEmail: user.email,
          action: "SALARY_MANUAL_CREATED",
          entityType: "SalaryRecord",
          entityId: salary.id,
          after: {
            employeeId: row.employee.id,
            employeeName: row.employee.name,
            storeId: row.store.id,
            periodYear: row.periodYear,
            periodMonth: row.periodMonth,
            netSalaryCents: row.netSalaryCents,
          },
        },
        tx,
      );

      createdRecords.push({
        id: salary.id,
        payableId: payable.id,
        employeeName: row.employee.name,
        storeName: row.store.name,
        netSalaryCents: row.netSalaryCents,
      });
    }

    return { created: createdRecords.length, records: createdRecords };
  });
}

/** Update an existing salary record (and sync its linked unpaid payable). */
export async function updateManualSalary(
  user: AuthUser,
  salaryRecordId: string,
  patch: Partial<Omit<ManualSalaryItemInput, "employeeId" | "periodYear" | "periodMonth" | "periodIndex">>,
) {
  if (!hasSalaryPermission(user, "edit") && !hasPermission(user, PERMISSIONS.PAYABLE_EDIT)) {
    throw new ApiError(403, "You do not have permission to edit salary records", "forbidden");
  }

  const existing = await prisma.salaryRecord.findUnique({
    where: { id: salaryRecordId },
    include: { store: true, employee: true, payable: true, splitPayables: { where: { cancelledAt: null } } },
  });
  if (!existing) throw new ApiError(404, "Salary record not found", "not_found");
  assertCompanyAccess(user, existing.store.companyId);
  if (!canAccessStore(user, existing.storeId)) {
    throw new ApiError(403, "You do not have access to this store", "store_forbidden");
  }

  const nextStoreId = patch.storeId === undefined ? existing.storeId : String(patch.storeId ?? "").trim();
  if (!nextStoreId) throw new ApiError(400, "Choose a store for this salary record", "invalid_store");
  if (nextStoreId !== existing.storeId) {
    const nextStore = await prisma.store.findUnique({
      where: { id: nextStoreId },
      select: { id: true, companyId: true, name: true },
    });
    if (!nextStore) throw new ApiError(404, "Store not found", "not_found");
    assertCompanyAccess(user, nextStore.companyId);
    if (!canAccessStore(user, nextStore.id)) {
      throw new ApiError(403, "You do not have access to this store", "store_forbidden");
    }
    const assignment = await prisma.employeeStoreAssignment.findFirst({
      where: { employeeId: existing.employeeId, storeId: nextStore.id, effectiveTo: null },
      select: { id: true },
    });
    if (existing.employee.storeId !== nextStore.id && !assignment && !hasPermission(user, PERMISSIONS.EMPLOYEE_MANAGE)) {
      throw new ApiError(403, `${existing.employee.name} is not assigned to ${nextStore.name}`, "employee_store_forbidden");
    }
  }

  const workingHours = patch.workingHours === undefined
    ? (existing.workingHoursHundredths !== null ? existing.workingHoursHundredths / 100 : existing.workingHours)
    : patch.workingHours === null
      ? null
      : Number(patch.workingHours);
  if (workingHours !== null && (!Number.isFinite(workingHours) || workingHours < 0 || workingHours > 744 || Math.abs(workingHours * 100 - Math.round(workingHours * 100)) > 1e-6)) {
    throw new ApiError(400, "Working hours must be between 0 and 744 (up to 2 decimal places)", "invalid");
  }

  const breakdownChanged = [
    "workingHours",
    "regularCents",
    "overtimeCents",
    "bonusCents",
    "commissionCents",
    "chargebackCents",
    "deductionsCents",
  ].some((field) => Object.hasOwn(patch, field));
  let regularCents = patch.regularCents === undefined ? existing.regularCents : validateNonNegativeCents(patch.regularCents, "Regular pay", true);
  const overtimeCents = patch.overtimeCents === undefined ? existing.overtimeCents : validateNonNegativeCents(patch.overtimeCents, "Overtime");
  const bonusCents = patch.bonusCents === undefined ? existing.bonusCents : validateNonNegativeCents(patch.bonusCents, "Bonus");
  const commissionCents = patch.commissionCents === undefined ? existing.commissionCents : validateNonNegativeCents(patch.commissionCents, "Commission");
  const chargebackCents = patch.chargebackCents === undefined ? existing.chargebackCents : validateNonNegativeCents(patch.chargebackCents, "Chargeback");
  const deductionsCents = patch.deductionsCents === undefined ? existing.deductionsCents : validateNonNegativeCents(patch.deductionsCents, "Deductions");
  if (Object.hasOwn(patch, "workingHours") && !Object.hasOwn(patch, "regularCents") && existing.employee.salaryType === "HOURLY" && workingHours !== null && workingHours > 0 && existing.employee.hourlyRateCents) {
    regularCents = Math.round(workingHours * existing.employee.hourlyRateCents);
  } else if (breakdownChanged && regularCents === null) {
    if (existing.employee.salaryType === "HOURLY" && workingHours !== null && workingHours > 0 && existing.employee.hourlyRateCents) {
      regularCents = Math.round(workingHours * existing.employee.hourlyRateCents);
    } else if (existing.employee.salaryType === "FIXED" && existing.employee.fixedSalaryCents) {
      regularCents = fixedSalaryForPeriod(existing.employee.fixedSalaryCents, existing.periodIndex as SalaryPeriodIndex);
    }
  }
  const netSalaryCents = breakdownChanged
    ? (regularCents ?? 0) + (overtimeCents ?? 0) + (bonusCents ?? 0) + (commissionCents ?? 0) - (chargebackCents ?? 0) - (deductionsCents ?? 0)
    : patch.netSalaryCents === undefined
      ? existing.netSalaryCents
      : Number(patch.netSalaryCents);

  if (!Number.isSafeInteger(netSalaryCents) || netSalaryCents < 0 || netSalaryCents > MAX_AMOUNT_CENTS) {
    throw new ApiError(400, "Net salary payable cannot be negative", "invalid_amount");
  }

  let dueDate = existing.dueDate;
  if (patch.dueDate !== undefined) {
    if (!patch.dueDate) dueDate = salaryPeriodDates(existing.periodYear, existing.periodMonth, existing.periodIndex as SalaryPeriodIndex).dueDate;
    else {
      const parsed = parseFlexibleDate(patch.dueDate);
      if (!parsed) throw new ApiError(400, "Due date is invalid", "invalid_date");
      dueDate = parsed;
    }
  }
  const notes = patch.notes === undefined ? existing.notes : (patch.notes?.trim() ? patch.notes.trim().slice(0, 1000) : null);

  const splitInputProvided = ["cashSplitCents", "bankSplitCents", "bankSplitMethod"].some((field) => Object.hasOwn(patch, field));
  const requestedPaymentMethod = Object.hasOwn(patch, "paymentMethod")
    ? normalizeOptionalPaymentMethod(patch.paymentMethod)
    : undefined;
  let split: { cashSplitCents: number | null; bankSplitCents: number | null; bankSplitMethod: SplitMethod | null };
  if (splitInputProvided) {
    split = normalizeSalarySplit(
      {
        cashSplitCents: patch.cashSplitCents ?? null,
        bankSplitCents: patch.bankSplitCents ?? null,
        bankSplitMethod: patch.bankSplitMethod ?? null,
      },
      netSalaryCents,
    );
  } else if (existing.cashSplitCents && existing.bankSplitCents && existing.bankSplitMethod) {
    if (netSalaryCents !== existing.netSalaryCents) {
      throw new ApiError(400, "Open Edit salary to adjust the Cash and Bank/Zelle split amounts for the updated net salary", "invalid_amount");
    }
    split = {
      cashSplitCents: existing.cashSplitCents,
      bankSplitCents: existing.bankSplitCents,
      bankSplitMethod: existing.bankSplitMethod as SplitMethod,
    };
  } else {
    split = { cashSplitCents: null, bankSplitCents: null, bankSplitMethod: null };
  }

  const linkedExistingPayables = [existing.payable, ...existing.splitPayables].filter((p): p is NonNullable<typeof existing.payable> => Boolean(p));
  const anyPaid = linkedExistingPayables.some((p) => p.paidCents > 0 || p.verifiedCents > 0);
  const anyVerified = linkedExistingPayables.some((p) => p.verifiedCents > 0);
  const splitChanged =
    split.cashSplitCents !== existing.cashSplitCents ||
    split.bankSplitCents !== existing.bankSplitCents ||
    split.bankSplitMethod !== existing.bankSplitMethod;

  if (anyVerified && netSalaryCents !== existing.netSalaryCents) {
    throw new ApiError(409, "Bank-confirmed salary amounts cannot be changed directly", "locked_payable");
  }
  if (anyPaid && nextStoreId !== existing.storeId) {
    throw new ApiError(409, "Paid or bank-confirmed salary records cannot be moved to another store", "locked_payable");
  }
  if (anyPaid && splitChanged) {
    throw new ApiError(409, "Paid or bank-confirmed salary splits cannot be changed", "locked_payable");
  }
  if (anyPaid && requestedPaymentMethod !== undefined && requestedPaymentMethod !== (existing.payable?.preferredMethod ?? null)) {
    throw new ApiError(409, "Paid or bank-confirmed salary payment methods cannot be changed", "locked_payable");
  }

  return prisma.$transaction(async (tx) => {
    if (nextStoreId !== existing.storeId) {
      const duplicate = await tx.salaryRecord.findUnique({
        where: {
          employeeId_storeId_periodYear_periodMonth_periodIndex: {
            employeeId: existing.employeeId,
            storeId: nextStoreId,
            periodYear: existing.periodYear,
            periodMonth: existing.periodMonth,
            periodIndex: existing.periodIndex,
          },
        },
        select: { id: true },
      });
      const legacyMonthly = existing.periodIndex === 0 ? null : await tx.salaryRecord.findFirst({
        where: {
          employeeId: existing.employeeId,
          storeId: nextStoreId,
          periodYear: existing.periodYear,
          periodMonth: existing.periodMonth,
          periodIndex: 0,
        },
        select: { id: true },
      });
      if ((duplicate && duplicate.id !== existing.id) || legacyMonthly) {
        throw new ApiError(409, "This employee already has a salary record for that store and month", "duplicate_salary");
      }
      if (hasPermission(user, PERMISSIONS.EMPLOYEE_MANAGE)) {
        const assignment = await tx.employeeStoreAssignment.findFirst({
          where: { employeeId: existing.employeeId, storeId: nextStoreId, effectiveTo: null },
          select: { id: true },
        });
        if (!assignment) {
          const priorAssignment = await tx.employeeStoreAssignment.findFirst({
            where: { employeeId: existing.employeeId, storeId: nextStoreId },
            select: { id: true },
          });
          await tx.employeeStoreAssignment.create({
            data: {
              employeeId: existing.employeeId,
              storeId: nextStoreId,
              effectiveFrom: priorAssignment
                ? new Date()
                : new Date(Date.UTC(existing.periodYear, existing.periodMonth - 1, 1, 18)),
              allocationPercent: 100,
            },
          });
        }
      }
    }

    let currentPayable: { id: string; categoryId: string; storeId: string; paidCents: number; verifiedCents: number } | null = null;
    let currentSplitPayable: { id: string; storeId: string; paidCents: number; verifiedCents: number } | null = null;
    const lockIds = linkedExistingPayables.map((p) => p.id).sort();
    for (const pid of lockIds) {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`payment-payable:${pid}`})) IS NOT NULL AS locked`;
    }
    if (existing.payable) {
      currentPayable = await tx.payable.findUnique({
        where: { id: existing.payable.id },
        select: { id: true, categoryId: true, storeId: true, paidCents: true, verifiedCents: true },
      });
      if (!currentPayable) throw new ApiError(409, "The linked salary bill no longer exists", "missing_payable");
    }
    if (existing.splitPayables[0]) {
      currentSplitPayable = await tx.payable.findUnique({
        where: { id: existing.splitPayables[0].id },
        select: { id: true, storeId: true, paidCents: true, verifiedCents: true },
      });
    }
    const freshLinked = [currentPayable, currentSplitPayable].filter((p): p is NonNullable<typeof currentSplitPayable> => Boolean(p));
    const freshAnyPaid = freshLinked.some((p) => p.paidCents > 0 || p.verifiedCents > 0);
    const freshAnyVerified = freshLinked.some((p) => p.verifiedCents > 0);
    if (freshAnyVerified && netSalaryCents !== existing.netSalaryCents) {
      throw new ApiError(409, "Bank-confirmed salary amounts cannot be changed directly", "locked_payable");
    }
    if (freshAnyPaid && splitChanged) {
      throw new ApiError(409, "Paid or bank-confirmed salary splits cannot be changed", "locked_payable");
    }
    if (freshAnyPaid && requestedPaymentMethod !== undefined && requestedPaymentMethod !== (existing.payable?.preferredMethod ?? null)) {
      throw new ApiError(409, "Paid or bank-confirmed salary payment methods cannot be changed", "locked_payable");
    }
    const updated = await tx.salaryRecord.update({
      where: { id: existing.id },
      data: {
        storeId: nextStoreId,
        workingHours: workingHours === null ? null : Math.round(workingHours),
        workingHoursHundredths: workingHours === null ? null : Math.round(workingHours * 100),
        regularCents,
        overtimeCents,
        bonusCents,
        commissionCents,
        chargebackCents,
        deductionsCents,
        netSalaryCents,
        cashSplitCents: split.cashSplitCents,
        bankSplitCents: split.bankSplitCents,
        bankSplitMethod: (split.bankSplitMethod ?? null) as PaymentMethod | null,
        dueDate,
        notes,
      },
    });
    const baseDescription = `Salary - ${existing.employee.name} - ${salaryPeriodLabel(existing.periodYear, existing.periodMonth, existing.periodIndex as SalaryPeriodIndex)}`;
    if (currentPayable && !freshAnyPaid) {
      if (split.cashSplitCents && split.bankSplitCents && split.bankSplitMethod) {
        const bankLabel = PAYMENT_METHOD_LABELS[split.bankSplitMethod] ?? split.bankSplitMethod;
        await tx.payable.update({
          where: { id: currentPayable.id },
          data: {
            storeId: nextStoreId,
            description: `${baseDescription} (Cash)`,
            preferredMethod: "CASH",
            originalAmountCents: split.cashSplitCents,
            totalAmountCents: split.cashSplitCents,
            hasAmount: true,
            dueDate,
            notes,
          },
        });
        await recalcPayable(tx, currentPayable.id);
        if (currentSplitPayable) {
          await tx.payable.update({
            where: { id: currentSplitPayable.id },
            data: {
              storeId: nextStoreId,
              description: `${baseDescription} (${bankLabel})`,
              preferredMethod: split.bankSplitMethod as PaymentMethod,
              originalAmountCents: split.bankSplitCents,
              totalAmountCents: split.bankSplitCents,
              hasAmount: true,
              dueDate,
              notes,
            },
          });
          await recalcPayable(tx, currentSplitPayable.id);
        } else {
          const createdSplit = await tx.payable.create({
            data: {
              companyId: existing.store.companyId,
              storeId: nextStoreId,
              categoryId: currentPayable.categoryId,
              employeeId: existing.employeeId,
              splitSalaryRecordId: existing.id,
              preferredMethod: split.bankSplitMethod as PaymentMethod,
              source: "SALARY",
              billingYear: existing.periodYear,
              billingMonth: existing.periodMonth,
              dueDate,
              description: `${baseDescription} (${bankLabel})`,
              originalAmountCents: split.bankSplitCents,
              totalAmountCents: split.bankSplitCents,
              hasAmount: true,
              notes,
              createdById: user.id,
              obligationStatus: "UPCOMING",
            },
          });
          await recalcPayable(tx, createdSplit.id);
        }
      } else {
        await tx.payable.update({
          where: { id: currentPayable.id },
          data: {
            storeId: nextStoreId,
            description: baseDescription,
            preferredMethod: requestedPaymentMethod !== undefined ? requestedPaymentMethod : existing.payable?.preferredMethod ?? existing.employee.paymentMethod,
            originalAmountCents: netSalaryCents,
            totalAmountCents: netSalaryCents,
            hasAmount: true,
            dueDate,
            notes,
          },
        });
        if (currentSplitPayable) {
          await tx.payable.delete({ where: { id: currentSplitPayable.id } });
        }
        await recalcPayable(tx, currentPayable.id);
      }
    } else if (currentPayable && !split.cashSplitCents && currentPayable.paidCents > 0 && netSalaryCents !== existing.netSalaryCents) {
      const delta = netSalaryCents - existing.netSalaryCents;
      await tx.payableAdjustment.create({
        data: {
          payableId: currentPayable.id,
          amountCents: delta,
          reason: `Salary correction after payment (${salaryPeriodLabel(existing.periodYear, existing.periodMonth, existing.periodIndex as SalaryPeriodIndex)})`,
          createdById: user.id,
        },
      });
      await tx.payable.update({
        where: { id: currentPayable.id },
        data: {
          adjustmentCents: { increment: delta },
          totalAmountCents: { increment: delta },
          dueDate,
          notes,
        },
      });
      await recalcPayable(tx, currentPayable.id);
    } else {
      for (const linked of freshLinked) {
        await tx.payable.update({ where: { id: linked.id }, data: { dueDate, notes } });
        await recalcPayable(tx, linked.id);
      }
    }
    await writeAudit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "SALARY_MANUAL_UPDATED",
        entityType: "SalaryRecord",
        entityId: existing.id,
        before: { storeId: existing.storeId, netSalaryCents: existing.netSalaryCents, dueDate: existing.dueDate },
        after: { storeId: nextStoreId, netSalaryCents, dueDate },
      },
      tx,
    );
    return updated;
  });
}

export async function buildSalaryTemplate(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = DEFAULT_BRAND_NAME;
  workbook.created = new Date();
  const sheet = workbook.addWorksheet("Salary Upload", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  sheet.columns = SALARY_COLUMNS.map((c) => ({
    header: c.label,
    key: c.field,
    width: c.field === "notes" ? 30 : Math.max(16, c.label.length + 4),
  }));
  sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
  sheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1C2F4A" } };
  sheet.getRow(1).alignment = { vertical: "middle", horizontal: "center" };
  sheet.getRow(1).height = 26;
  sheet.autoFilter = { from: "A1", to: `${String.fromCharCode(64 + SALARY_COLUMNS.length)}1` };

  for (const field of ["regular", "overtime", "bonus", "commission", "chargeback", "deductions"]) {
    sheet.getColumn(field).numFmt = "#,##0.00";
  }
  sheet.getColumn("month").alignment = { horizontal: "left" };
  sheet.getColumn("month").numFmt = "mmmm yyyy";
  sheet.getColumn("dueDate").numFmt = "yyyy-mm-dd";

  const example = workbook.addWorksheet("Example", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  example.columns = SALARY_COLUMNS.map((c) => ({
    header: c.label,
    key: c.field,
    width: c.field === "notes" ? 30 : Math.max(16, c.label.length + 4),
  }));
  example.addRow([
    "Alex Morgan", "Downtown Store", new Date(2026, 11, 1), "1–15", 80, 2100, 0, 125, 0, 0, 0, "2026-12-16", "Example row — replace before upload",
  ]);
  example.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
  example.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF147D64" } };
  example.getRow(1).alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  example.getRow(1).height = 26;
  example.getRow(2).eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8F3EF" } };
    cell.alignment = { vertical: "top", wrapText: true };
  });
  for (const field of ["regular", "overtime", "bonus", "commission", "chargeback", "deductions"]) {
    example.getColumn(field).numFmt = "#,##0.00";
  }
  example.getColumn("month").numFmt = "mmmm yyyy";
  example.getColumn("dueDate").numFmt = "yyyy-mm-dd";

  const note = workbook.addWorksheet("Instructions");
  note.columns = [{ width: 100 }];
  note.addRow(["Salary upload instructions"]);
  note.getRow(1).font = { bold: true, size: 14 };
  note.addRow([""]);
  note.addRow(["• Use Employee Name and Store Name. If a name appears more than once, add the store name to identify the right person. The Example sheet is for reference only."]);
  note.addRow(["• Salary Month is a real date column. Enter the first day of the pay month, such as 2026-12-01. The old Salary Year column is no longer used."]);
  note.addRow(["• Working hours can be blank for fixed-salary employees. Hourly pay uses hours × hourly rate; fixed pay is split across the two pay periods from the saved monthly rate."]);
  note.addRow(["• Net payable is calculated automatically from regular salary + overtime + bonus + commission − chargeback − deductions. Do not add a manual net-pay column."]);
  note.addRow(["• Pay periods are 1–15, paid on the 16th, and 16–month-end, paid on the 1st of the following month."]);
  note.addRow(["• Duplicate employee rows in one file are rejected."]);
  note.addRow(["• Re-uploading the same file does not duplicate salary obligations."]);
  note.addRow(["• Due Date accepts YYYY-MM-DD. If blank, the selected pay period's due date is used."]);
  note.addRow(["• Rows with errors are listed in a downloadable error report and are not imported."]);
  note.addRow([""]);
  note.addRow([`Prepared ${new Date().toISOString().slice(0, 10)}`]);

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
