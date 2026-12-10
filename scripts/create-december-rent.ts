/**
 * Create December 2026 rent obligations for every store that has a monthly
 * rent amount saved in its store master details.
 *
 * Uses the application payable service, so duplicate rent per store/month is
 * blocked, amounts stay in integer cents, and an audit entry is written.
 *
 * Usage:
 *   DATABASE_URL=... SETTINGS_ENCRYPTION_KEY=... npx tsx scripts/create-december-rent.ts [--apply] [--year 2026] [--month 12]
 */
import "dotenv/config";
import { prisma } from "@/lib/db";
import { ROLE_KEYS } from "@/lib/constants";
import { parseDateOnly } from "@/lib/dates";
import type { AuthUser } from "@/lib/auth/access";
import { createPayable } from "@/server/services/payables";

function argValue(name: string, fallback: number): number {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const value = Number(process.argv[index + 1]);
  return Number.isInteger(value) ? value : fallback;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const year = argValue("year", 2026);
  const month = argValue("month", 12);
  const dueDate = parseDateOnly(`${year}-${String(month).padStart(2, "0")}-01`);
  const monthLabel = new Date(year, month - 1, 1).toLocaleString("en-US", { month: "long", year: "numeric" });

  const company = await prisma.company.findFirst({ select: { id: true } });
  if (!company) throw new Error("No company found.");
  const category = await prisma.expenseCategory.findUnique({ where: { code: "RENT" } });
  if (!category) throw new Error("Rent category is missing.");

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
    where: { companyId: company.id, status: "ACTIVE" },
    select: { id: true, name: true, state: true, businessProfile: { select: { rentAmountCents: true } } },
    orderBy: [{ state: "asc" }, { name: "asc" }],
  });
  const existing = await prisma.payable.findMany({
    where: { companyId: company.id, cancelledAt: null, categoryId: category.id, billingYear: year, billingMonth: month },
    select: { storeId: true },
  });
  const existingStores = new Set(existing.map((row) => row.storeId));

  let created = 0;
  let skipped = 0;
  let noRent = 0;
  let totalCents = 0;

  for (const store of stores) {
    const rent = store.businessProfile?.rentAmountCents ?? 0;
    if (!rent || rent <= 0) {
      noRent += 1;
      continue;
    }
    if (existingStores.has(store.id)) {
      skipped += 1;
      continue;
    }
    totalCents += rent;
    if (apply) {
      await createPayable(auth, {
        companyId: company.id,
        storeId: store.id,
        categoryId: category.id,
        billingYear: year,
        billingMonth: month,
        dueDate,
        description: `Rent for the month of ${new Date(year, month - 1, 1).toLocaleString("en-US", { month: "long" })}`,
        amountCents: rent,
        source: "MANUAL",
      });
      created += 1;
      console.log(`CREATED  ${store.state} ${store.name}  $${(rent / 100).toFixed(2)}`);
    } else {
      console.log(`PLAN     ${store.state} ${store.name}  $${(rent / 100).toFixed(2)}`);
    }
  }

  console.log("\n" + "=".repeat(60));
  console.log(`${monthLabel} rent: ${apply ? created : totalCents > 0 ? stores.filter((s) => (s.businessProfile?.rentAmountCents ?? 0) > 0 && !existingStores.has(s.id)).length : 0} ${apply ? "created" : "to create"}`);
  console.log(`Already existed: ${skipped}  |  No rent set: ${noRent}  |  Total new rent: $${(totalCents / 100).toFixed(2)}`);
  if (!apply) console.log("\nDry run only. Re-run with --apply to write.");
}

main()
  .catch((error: unknown) => {
    console.error("Rent creation failed:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());