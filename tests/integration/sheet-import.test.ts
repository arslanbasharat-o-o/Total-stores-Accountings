import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { createPayable } from "@/server/services/payables";
import { importSheetRows } from "@/server/services/sheet-import";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";

let fixture: BaseFixture;

beforeEach(async () => {
  await resetDb();
  fixture = await seedBase();
});

describe("spreadsheet imports", () => {
  it("imports stores and skips a repeated store code", async () => {
    const input = {
      companyId: fixture.companyId,
      entity: "stores" as const,
      headers: ["Store", "Store code", "State"],
      rows: [["West Side", "STORE-003", "Texas"]],
      mapping: { name: 0, code: 1, state: 2 },
    };

    expect(await importSheetRows(fixture.users.admin.auth, input)).toMatchObject({ created: 1, skipped: 0, errors: 0 });
    expect(await importSheetRows(fixture.users.admin.auth, input)).toMatchObject({ created: 0, skipped: 1, errors: 0 });
    expect(await prisma.store.count({ where: { companyId: fixture.companyId } })).toBe(3);
    expect(await prisma.store.findUniqueOrThrow({ where: { companyId_code: { companyId: fixture.companyId, code: "STORE-003" } } })).toMatchObject({ state: "TX" });
  });

  it("resolves employee store names and converts hourly pay to cents", async () => {
    const result = await importSheetRows(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      entity: "employees",
      headers: ["Full name", "Store location", "Employee ID", "Pay type", "Hourly pay"],
      rows: [["Jordan Lee", "Downtown", "EMP-900", "Hourly", "22.50"]],
      mapping: { name: 0, store: 1, employeeNumber: 2, salaryType: 3, hourlyRate: 4 },
    });

    expect(result).toMatchObject({ created: 1, errors: 0 });
    expect(await prisma.employee.findUnique({ where: { employeeNumber: "EMP-900" } })).toMatchObject({ salaryType: "HOURLY", hourlyRateCents: 2_250 });
  });

  it("imports regular employee rows without requiring private-data access", async () => {
    const employeeManager = {
      ...fixture.users.finance.auth,
      permissions: fixture.users.finance.auth.permissions.filter((permission) => permission !== "employee.sensitive.manage"),
    };
    const result = await importSheetRows(employeeManager, {
      companyId: fixture.companyId,
      entity: "employees",
      headers: ["Name", "Store", "Employee Number"],
      rows: [["Taylor Reed", "Downtown", "EMP-901"]],
      mapping: { name: 0, store: 1, employeeNumber: 2 },
    });

    expect(result).toMatchObject({ created: 1, errors: 0 });
    expect(await prisma.employee.findUnique({ where: { employeeNumber: "EMP-901" } })).toMatchObject({ name: "Taylor Reed" });

    const deniedPrivateData = await importSheetRows(employeeManager, {
      companyId: fixture.companyId,
      entity: "employees",
      headers: ["Name", "Store", "SSN"],
      rows: [["Morgan Blake", "Downtown", "123-45-6789"]],
      mapping: { name: 0, store: 1, ssn: 2 },
    });
    expect(deniedPrivateData).toMatchObject({ created: 0, errors: 1 });
    expect(await prisma.employee.findFirst({ where: { name: "Morgan Blake", storeId: fixture.storeA.id } })).toBeNull();
  });

  it("does not match an address-only import to a store with no address", async () => {
    await prisma.store.delete({ where: { id: fixture.storeB.id } });
    const result = await importSheetRows(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      entity: "storeDetails",
      headers: ["Store address", "Tax ID"],
      rows: [["101 Main Street, Chicago IL 60601", "TAX-123"]],
      mapping: { storeAddress: 0, taxId: 1 },
    });

    expect(result).toMatchObject({ created: 0, errors: 1 });
    expect(await prisma.storeBusinessProfile.count()).toBe(0);
  });

  it("imports recurring expenses without duplicating a matching template", async () => {
    const input = {
      companyId: fixture.companyId,
      entity: "recurring" as const,
      headers: ["Expense name", "Store", "Category", "Type", "Amount", "Frequency", "Due day", "Start date"],
      rows: [["Internet", "Downtown", "OTHER", "Fixed", "89.99", "Monthly", "15", "12/01/2026"]],
      mapping: { name: 0, store: 1, category: 2, expenseType: 3, amount: 4, frequency: 5, dueDay: 6, startDate: 7 },
    };

    expect(await importSheetRows(fixture.users.admin.auth, input)).toMatchObject({ created: 1, skipped: 0, errors: 0 });
    expect(await importSheetRows(fixture.users.admin.auth, input)).toMatchObject({ created: 0, skipped: 1, errors: 0 });
    expect(await prisma.recurringExpenseTemplate.count({ where: { companyId: fixture.companyId } })).toBe(1);
  });

  it("creates a bill from its mapped store, category, vendor, amount and period", async () => {
    const result = await importSheetRows(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      entity: "payables",
      headers: ["Store", "Category", "Description", "Amount", "Due date", "Invoice number", "Billing period", "Vendor"],
      rows: [["Downtown", "RENT", "December rent", "$2,400.00", "12/31/2026", "INV-DEC-1", "Dec 2026", "ACME"]],
      mapping: { store: 0, category: 1, description: 2, amount: 3, dueDate: 4, invoiceNumber: 5, billingPeriod: 6, vendor: 7 },
    });

    expect(result).toMatchObject({ created: 1, errors: 0 });
    expect(await prisma.payable.findFirst({ where: { companyId: fixture.companyId, invoiceNumber: "INV-DEC-1" } })).toMatchObject({
      billingYear: 2026,
      billingMonth: 12,
      originalAmountCents: 240_000,
      vendorId: fixture.vendorId,
    });
  });

  it("records mapped payments through payment controls and avoids transaction reference duplicates", async () => {
    const payable = await createPayable(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      storeId: fixture.storeA.id,
      categoryId: fixture.categories.RENT,
      vendorId: fixture.vendorId,
      billingYear: 2026,
      billingMonth: 12,
      invoiceNumber: "PAY-INV-1",
      dueDate: new Date("2026-12-31T18:00:00.000Z"),
      description: "December rent",
      amountCents: 20_000,
    });
    const input = {
      companyId: fixture.companyId,
      entity: "payments" as const,
      headers: ["Invoice number", "Amount paid", "Date paid", "Method", "Bank account", "Transaction reference"],
      rows: [["PAY-INV-1", "$200.00", "12/02/2026", "ACH", "Operating", "BANK-REF-900"]],
      mapping: { payable: 0, amount: 1, paymentDate: 2, method: 3, bankAccount: 4, transactionRef: 5 },
    };

    expect(await importSheetRows(fixture.users.admin.auth, input)).toMatchObject({ created: 1, errors: 0 });
    expect(await prisma.payable.findUniqueOrThrow({ where: { id: payable.id } })).toMatchObject({ paidCents: 20_000, paymentStatus: "PAID" });
    expect(await importSheetRows(fixture.users.admin.auth, input)).toMatchObject({ created: 0, errors: 1 });
    expect(await prisma.payment.count({ where: { companyId: fixture.companyId } })).toBe(1);
  });
});
