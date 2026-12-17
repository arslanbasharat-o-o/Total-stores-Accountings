/**
 * Merge the employee master workbook (e.g. "Employee_Master_Sheet_Updated.xlsx")
 * into the application database as clean employee records.
 *
 * Employees are matched to a store within their payroll region (the "Source
 * Sheet" column: ALABAMA, Lousiana, TUCSON, NM), preferring a store in the
 * employee's own city. Personal and bank details are written through the app's
 * services, so they stay encrypted at rest and audit entries are recorded.
 * Nothing is deleted.
 *
 * Usage:
 *   SETTINGS_ENCRYPTION_KEY=... DATABASE_URL=... \
 *     npx tsx scripts/import-employee-master.ts "/path/Employee_Master_Sheet_Updated.xlsx" [--apply]
 *
 * Without --apply the script only prints the merge plan (dry run).
 */
import "dotenv/config";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { prisma } from "@/lib/db";
import { ROLE_KEYS } from "@/lib/constants";
import { normalizeUSState } from "@/lib/us-states";
import type { AuthUser } from "@/lib/auth/access";
import { createEmployee, updateEmployee } from "@/server/services/masterData";

function cellText(cell: ExcelJS.Cell | undefined): string {
  if (!cell) return "";
  const value: unknown = cell.value;
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if ("richText" in record && Array.isArray(record.richText)) {
      return (record.richText as { text?: string }[]).map((part) => part.text ?? "").join("").trim();
    }
    if ("text" in record && typeof record.text === "string") return record.text.trim();
    if ("result" in record) return String(record.result ?? "").trim();
    return "";
  }
  return String(value).trim();
}

const text = (value: unknown) => (value === null || value === undefined ? "" : String(value).trim());

/** Some workbooks are written with a non-default XML namespace that ExcelJS cannot open. Normalize it. */
async function loadWorkbook(file: string): Promise<ExcelJS.Workbook> {
  const buffer = readFileSync(file);
  try {
    const direct = new ExcelJS.Workbook();
    await direct.xlsx.load(buffer as unknown as Parameters<typeof direct.xlsx.load>[0]);
    return direct;
  } catch {
    const zip = await JSZip.loadAsync(buffer);
    for (const name of Object.keys(zip.files)) {
      if (name.startsWith("xl/tables/")) {
        zip.remove(name);
        continue;
      }
      if (!name.endsWith(".xml")) continue;
      const entry = zip.file(name);
      if (!entry) continue;
      let xml = await entry.async("string");
      if (xml.includes("<x:")) xml = xml.replace(/xmlns:x=/g, "xmlns=").replace(/<x:/g, "<").replace(/<\/x:/g, "</");
      xml = xml.replace(/<tableParts[^>]*>[\s\S]*?<\/tableParts>/g, "").replace(/<tableParts[^>]*\/>/g, "");
      zip.file(name, xml);
    }
    const normalized = await zip.generateAsync({ type: "nodebuffer" });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(normalized as unknown as Parameters<typeof workbook.xlsx.load>[0]);
    return workbook;
  }
}

const REGION_STATE: Record<string, string> = {
  ALABAMA: "AL", AL: "AL",
  LOUSIANA: "LA", LOUISIANA: "LA", LA: "LA",
  TUCSON: "AZ", ARIZONA: "AZ", AZ: "AZ",
  NM: "NM", "NEW MEXICO": "NM",
};

function parseDateOfBirth(value: string): { date: string; warning?: string } {
  const raw = value.trim();
  if (!raw) return { date: "" };
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return { date: raw.slice(0, 10) };
  const match = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (match) {
    const a = Number(match[1]);
    const b = Number(match[2]);
    const year = Number(match[3]);
    // Accept M/D/YYYY, and D/M/YYYY when the first number cannot be a month.
    const [month, day] = a > 12 && b <= 12 ? [b, a] : [a, b];
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { date: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` };
    }
    return { date: "", warning: `Date of birth “${raw}” skipped` };
  }
  return { date: "", warning: `Date of birth “${raw}” skipped` };
}

function sanitizeRouting(value: string): string {
  const digits = value.replace(/\D/g, "");
  return digits.length === 9 ? digits : "";
}

function sanitizeAccount(value: string): string {
  const digits = value.replace(/\D/g, "");
  return digits.length >= 4 && digits.length <= 34 ? digits : "";
}

function parsePay(rawRate: string, totalPay: string): { salaryType: "FIXED" | "HOURLY"; hourlyRateCents: number | null; fixedSalaryCents: number | null } {
  const fixed = /fixed/i.test(rawRate);
  const rateText = rawRate.replace(/[^0-9.]/g, "");
  const rate = rateText ? Number(rateText) : NaN;
  if (fixed && Number.isFinite(rate) && rate > 0) {
    return { salaryType: "FIXED", hourlyRateCents: null, fixedSalaryCents: Math.round(rate * 100) };
  }
  if (Number.isFinite(rate) && rate > 0) {
    return { salaryType: "HOURLY", hourlyRateCents: Math.round(rate * 100), fixedSalaryCents: null };
  }
  const totalText = totalPay.replace(/[^0-9.]/g, "");
  const total = totalText ? Number(totalText) : NaN;
  if (Number.isFinite(total) && total > 0) {
    return { salaryType: "FIXED", hourlyRateCents: null, fixedSalaryCents: Math.round(total * 100) };
  }
  return { salaryType: "FIXED", hourlyRateCents: null, fixedSalaryCents: null };
}

interface EmployeeRecord {
  name: string;
  regionState: string;
  city: string;
  address: string;
  phone: string;
  dateOfBirth: string;
  bankName: string;
  routing: string;
  account: string;
  salaryType: "FIXED" | "HOURLY";
  hourlyRateCents: number | null;
  fixedSalaryCents: number | null;
  paymentMethod: string | null;
  notes: string;
  warnings: string[];
}

function readEmployeeRows(workbook: ExcelJS.Workbook): EmployeeRecord[] {
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new Error("The workbook has no worksheets.");
  const records: EmployeeRecord[] = [];
  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    const name = cellText(row.getCell(1));
    if (!name) continue;
    const warnings: string[] = [];
    const stateRaw = cellText(row.getCell(2));
    const sourceSheet = cellText(row.getCell(18));
    const regionState = REGION_STATE[sourceSheet.toUpperCase()] || REGION_STATE[stateRaw.toUpperCase()] || normalizeUSState(stateRaw);
    const rawAddress = cellText(row.getCell(4));
    const isCash = /^cash$/i.test(rawAddress);
    const dob = parseDateOfBirth(cellText(row.getCell(6)));
    if (dob.warning) warnings.push(dob.warning);
    const routingRaw = cellText(row.getCell(8));
    const accountRaw = cellText(row.getCell(9));
    const routing = sanitizeRouting(routingRaw);
    const account = sanitizeAccount(accountRaw);
    if (routingRaw && !routing) warnings.push(`Routing “${routingRaw}” skipped`);
    if (accountRaw && !account) warnings.push(`Account “${accountRaw}” skipped`);
    const pay = parsePay(cellText(row.getCell(10)), cellText(row.getCell(17)));
    const locationNote = cellText(row.getCell(19));
    records.push({
      name,
      regionState,
      city: cellText(row.getCell(3)),
      address: isCash ? "" : rawAddress,
      phone: cellText(row.getCell(5)),
      dateOfBirth: dob.date,
      bankName: cellText(row.getCell(7)),
      routing,
      account,
      salaryType: pay.salaryType,
      hourlyRateCents: pay.hourlyRateCents,
      fixedSalaryCents: pay.fixedSalaryCents,
      paymentMethod: isCash ? "CASH" : account || cellText(row.getCell(7)) ? "ACH" : null,
      notes: locationNote,
      warnings,
    });
  }
  return records;
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const file = args.find((arg) => !arg.startsWith("--"));
  if (!file) throw new Error("Pass the workbook path, e.g. scripts/import-employee-master.ts \"/path/Employee_Master_Sheet_Updated.xlsx\" [--apply]");

  const workbook = await loadWorkbook(file);
  const records = readEmployeeRows(workbook);

  const company = await prisma.company.findFirst({ select: { id: true } });
  if (!company) throw new Error("No company found in this database.");
  const admin = await prisma.user.findFirst({
    where: { role: { key: ROLE_KEYS.SUPER_ADMIN } },
    select: { id: true, email: true, name: true, mustChangePassword: true, twoFactorEnabled: true },
  });
  if (!admin) throw new Error("No SUPER_ADMIN user found to attribute the import to.");
  const auth: AuthUser = {
    id: admin.id, email: admin.email, name: admin.name, roleKey: ROLE_KEYS.SUPER_ADMIN, roleName: "Administrator",
    permissions: [], storeIds: [], companyIds: [company.id],
    mustChangePassword: admin.mustChangePassword, twoFactorEnabled: admin.twoFactorEnabled,
  };

  const stores = await prisma.store.findMany({
    where: { companyId: company.id, status: "ACTIVE" },
    select: { id: true, name: true, city: true, state: true },
    orderBy: { name: "asc" },
  });
  const existing = await prisma.employee.findMany({
    where: { store: { companyId: company.id } },
    select: { id: true, employeeNumber: true, name: true, storeId: true },
  });

  const employeeNumberFor = (record: EmployeeRecord) =>
    `EMP-${createHash("sha256").update(`${record.name.toLowerCase()}|${record.regionState}|${record.phone}`).digest("hex").slice(0, 10).toUpperCase()}`;

  const numbers = records.map(employeeNumberFor);
  const duplicates = numbers.filter((number, index) => numbers.indexOf(number) !== index);
  if (duplicates.length) {
    throw new Error(`Duplicate employee identifiers: ${[...new Set(duplicates)].join(", ")}. Add a phone or city to disambiguate.`);
  }

  if (args.includes("--dump")) {
    for (const record of records) {
      const storesInState = stores.filter((store) => store.state === record.regionState);
      const cityMatch = storesInState.find((store) => store.city && record.city && store.city.toLowerCase() === record.city.toLowerCase());
      const store = cityMatch ?? storesInState[0];
      console.log(`\n### ${record.name}  (${record.regionState}${record.city ? " · " + record.city : ""}) → ${store?.name ?? "UNMATCHED"}`);
      console.log(`   pay=${record.salaryType} hourly=${record.hourlyRateCents ?? "-"} fixed=${record.fixedSalaryCents ?? "-"} method=${record.paymentMethod ?? "-"}`);
      console.log(`   phone=${record.phone || "-"} dob=${record.dateOfBirth || "-"} bank=${record.bankName || "-"} routing=${record.routing || "-"} account=${record.account || "-"}`);
      if (record.warnings.length) console.log(`   warnings: ${record.warnings.join("; ")}`);
    }
    await prisma.$disconnect();
    return;
  }

  let created = 0;
  let updated = 0;
  let unchanged = 0;
  const unmatched: string[] = [];
  const distribution = new Map<string, number>();

  for (const record of records) {
    const storesInState = stores.filter((store) => store.state === record.regionState);
    const cityMatches = record.city
      ? storesInState.filter((store) => store.city && store.city.toLowerCase() === record.city.toLowerCase())
      : [];
    const store = cityMatches.length === 1 ? cityMatches[0] : storesInState.length === 1 ? storesInState[0] : null;
    if (!store && !record.regionState) {
      unmatched.push(record.name);
      continue;
    }
    const employeeNumber = employeeNumberFor(record);
    const match = existing.find((employee) => employee.employeeNumber === employeeNumber) ?? existing.find((employee) => employee.name.toLowerCase() === record.name.toLowerCase() && employee.storeId === (store?.id ?? null));
    distribution.set(store?.name ?? `Unassigned (${record.regionState})`, (distribution.get(store?.name ?? `Unassigned (${record.regionState})`) ?? 0) + 1);

    const payload: Record<string, unknown> = {
      name: record.name,
      companyId: company.id,
      state: record.regionState,
      storeId: store?.id ?? null,
      phone: record.phone || undefined,
      address: record.address || undefined,
      bankName: record.bankName || undefined,
      salaryType: record.salaryType,
      paymentMethod: record.paymentMethod ?? undefined,
      notes: record.notes || undefined,
    };
    // Only send a rate when the workbook actually supplied one, so an incomplete
    // row cannot wipe an existing employee's saved pay settings on re-import.
    if (record.hourlyRateCents !== null) payload.hourlyRateCents = record.hourlyRateCents;
    if (record.fixedSalaryCents !== null) payload.fixedSalaryCents = record.fixedSalaryCents;
    if (record.dateOfBirth) payload.dateOfBirth = record.dateOfBirth;
    if (record.account) payload.bankAccount = record.account;
    if (record.routing) payload.bankRouting = record.routing;

    const label = `${record.name} (${record.regionState}${record.city ? " · " + record.city : ""}) → ${store?.name ?? "Unassigned"}`;
    if (!match) {
      if (apply) {
        await createEmployee(auth, { ...payload, employeeNumber });
        console.log(`CREATED  ${label}  [${employeeNumber}]`);
      } else {
        console.log(`CREATE   ${label}  [${employeeNumber}]`);
      }
      created += 1;
      continue;
    }
    if (apply) {
      await updateEmployee(auth, match.id, payload);
    }
    console.log(`UPDATE   ${label}  [${match.employeeNumber}]`);
    updated += 1;
  }

  console.log("\n" + "=".repeat(70));
  console.log(`Records in workbook: ${records.length}`);
  console.log(`${apply ? "Applied" : "Planned"}: ${created} create, ${updated} update, ${unchanged} unchanged`);
  console.log("\nStore assignment:");
  for (const [name, count] of [...distribution].sort((a, b) => b[1] - a[1])) console.log(`  ${count}  ${name}`);
  if (unmatched.length) {
    console.log("\nNo store available for region:");
    for (const name of unmatched) console.log("  " + name);
  }
  if (!apply) console.log("\nDry run only. Re-run with --apply to write.");
}

main()
  .catch((error: unknown) => {
    console.error("Import failed:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());