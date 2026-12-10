/**
 * Create December 2026 internet bills from the Store Payment Summary sheet.
 *
 * Columns: # | Store Address | Amount Paid ($)
 * Amounts of 0 or blank are skipped. Stores with no matching record are flagged.
 *
 * Usage:
 *   DATABASE_URL=... SETTINGS_ENCRYPTION_KEY=... npx tsx scripts/create-december-internet.ts <file.xlsx> [--apply] [--year 2026] [--month 12]
 */
import "dotenv/config";
import { readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { prisma } from "@/lib/db";
import { ROLE_KEYS } from "@/lib/constants";
import { findMatchingStore } from "@/lib/address";
import { parseDateOnly } from "@/lib/dates";
import type { AuthUser } from "@/lib/auth/access";
import { createPayable } from "@/server/services/payables";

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

function argValue(name: string, fallback: number): number {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const value = Number(process.argv[index + 1]);
  return Number.isInteger(value) ? value : fallback;
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const file = args.find((arg) => !arg.startsWith("--"));
  if (!file) throw new Error("Pass the workbook path.");
  const year = argValue("year", 2026);
  const month = argValue("month", 12);
  const dueDate = parseDateOnly(`${year}-${String(month).padStart(2, "0")}-01`);
  const monthName = new Date(year, month - 1, 1).toLocaleString("en-US", { month: "long" });

  const workbook = await loadWorkbook(file);
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new Error("The workbook has no worksheets.");

  const company = await prisma.company.findFirst({ select: { id: true } });
  if (!company) throw new Error("No company found.");
  const category = await prisma.expenseCategory.findUnique({ where: { code: "INTERNET" } });
  if (!category) throw new Error("Internet category is missing.");
  const admin = await prisma.user.findFirst({
    where: { role: { key: ROLE_KEYS.SUPER_ADMIN } },
    select: { id: true, email: true, name: true, mustChangePassword: true, twoFactorEnabled: true },
  });
  if (!admin) throw new Error("No SUPER_ADMIN user found.");
  const auth: AuthUser = {
    id: admin.id, email: admin.email, name: admin.name, roleKey: ROLE_KEYS.SUPER_ADMIN, roleName: "Administrator",
    permissions: [], storeIds: [], companyIds: [company.id],
    mustChangePassword: admin.mustChangePassword, twoFactorEnabled: admin.twoFactorEnabled,
  };

  const stores = await prisma.store.findMany({
    where: { companyId: company.id },
    select: { id: true, name: true, code: true, storeNumber: true, addressLine1: true, addressLine2: true, city: true, state: true, postalCode: true },
  });
  const existing = await prisma.payable.findMany({
    where: { companyId: company.id, cancelledAt: null, categoryId: category.id, billingYear: year, billingMonth: month },
    select: { storeId: true },
  });
  const existingStores = new Set(existing.map((row) => row.storeId));

  let created = 0;
  let skippedExisting = 0;
  let zeroAmount = 0;
  let totalCents = 0;
  const review: string[] = [];

  for (let r = 2; r <= sheet.rowCount; r += 1) {
    const row = sheet.getRow(r);
    const address = cellText(row.getCell(2));
    const amountText = cellText(row.getCell(3));
    if (!address || /^total/i.test(address)) continue;
    const amount = Number(amountText.replace(/[$,\s]/g, ""));
    if (!Number.isFinite(amount) || amount <= 0) {
      zeroAmount += 1;
      continue;
    }
    const store = findMatchingStore(stores, address);
    if (!store) {
      review.push(`${address}: no matching store`);
      continue;
    }
    if (existingStores.has(store.id)) {
      skippedExisting += 1;
      continue;
    }
    const amountCents = Math.round(amount * 100);
    totalCents += amountCents;
    if (apply) {
      await createPayable(auth, {
        companyId: company.id,
        storeId: store.id,
        categoryId: category.id,
        billingYear: year,
        billingMonth: month,
        dueDate,
        description: `Internet bill for the month of ${monthName}`,
        amountCents,
        source: "MANUAL",
      });
      created += 1;
      console.log(`CREATED  ${store.name}  $${amount.toFixed(2)}`);
    } else {
      console.log(`PLAN     ${store.name}  $${amount.toFixed(2)}`);
    }
  }

  console.log("\n" + "=".repeat(60));
  console.log(`${monthName} internet: ${apply ? created + " created" : "ready to create"}`);
  console.log(`Already existed: ${skippedExisting}  |  Zero/blank amount: ${zeroAmount}  |  Total new internet: $${(totalCents / 100).toFixed(2)}`);
  if (review.length) {
    console.log("\nNeeds review:");
    for (const line of review) console.log("  - " + line);
  }
  if (!apply) console.log("\nDry run only. Re-run with --apply to write.");
}

main()
  .catch((error: unknown) => {
    console.error("Internet bill creation failed:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());