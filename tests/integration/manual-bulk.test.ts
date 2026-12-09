import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { createEmployee, createStore, listEmployees, listStores } from "@/server/services/masterData";
import { createPayable } from "@/server/services/payables";
import { recordPayment } from "@/server/services/payments";
import { createManualStatement } from "@/server/services/statements";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";

let fixture: BaseFixture;

beforeEach(async () => {
  await resetDb();
  fixture = await seedBase();
});

describe("manual and bulk entry services", () => {
  it("keeps cash payments unlinked from a selected bank account", async () => {
    const bill = await createPayable(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      storeId: fixture.storeA.id,
      categoryId: fixture.categories.RENT,
      billingYear: 2026,
      billingMonth: 12,
      dueDate: new Date(2026, 11, 31),
      description: "Cash rent",
      amountCents: 100_000,
      source: "MANUAL",
    });

    const payment = await recordPayment(fixture.users.admin.auth, {
      payableIds: [bill.id],
      amountCents: 100_000,
      paymentDate: new Date(2026, 11, 10),
      method: "CASH",
      bankAccountId: fixture.bankAccountId,
    });

    expect(payment.bankAccountId).toBeNull();
  });

  it("creates a manual bank statement with debit and credit rows without a file", async () => {
    const result = await createManualStatement(fixture.users.admin.auth, {
      bankAccountId: fixture.bankAccountId,
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
      fileName: "December Manual Log",
      transactions: [
        { transactionDate: "2026-12-05", description: "ACH Landlord Rent", type: "DEBIT", amountCents: 250_000, reference: "ACH-991" },
        { transactionDate: "2026-12-06", description: "Daily Sales Deposit", type: "CREDIT", amountCents: 600_000 },
      ],
    });

    expect(result).toMatchObject({ duplicateFile: false, imported: 2, status: "IMPORTED" });
    const statement = await prisma.bankStatement.findUniqueOrThrow({
      where: { id: result.statementId },
      include: { transactions: { orderBy: { transactionDate: "asc" } } },
    });
    expect(statement.fileName).toBe("December Manual Log");
    expect(statement.transactions).toHaveLength(2);
    expect(statement.transactions[0].debitCents).toBe(250_000);
    expect(statement.transactions[1].creditCents).toBe(600_000);
  });

  it("supports atomic transactional bulk creation for stores, employees, bills, and payments", async () => {
    const storesOut = await prisma.$transaction(async (tx) => [
      await createStore(
        fixture.users.admin.auth,
        { companyId: fixture.companyId, name: "Bulk Store 1", addressLine1: "100 Oak St", city: "Tucson", state: "AZ", postalCode: "85701" },
        { transaction: tx },
      ),
      await createStore(
        fixture.users.admin.auth,
        { companyId: fixture.companyId, name: "Bulk Store 2", addressLine1: "200 Pine St", city: "Phoenix", state: "AZ", postalCode: "85001" },
        { transaction: tx },
      ),
    ]);
    expect(storesOut).toHaveLength(2);
    const listedStores = await listStores(fixture.users.admin.auth, fixture.companyId);
    expect(listedStores.some((s) => s.name === "Bulk Store 1")).toBe(true);

    const employeesOut = await prisma.$transaction(async (tx) => [
      await createEmployee(
        fixture.users.admin.auth,
        { storeId: storesOut[0].id, name: "Bulk Worker A", salaryType: "FIXED", fixedSalaryCents: 300_000 },
        { transaction: tx },
      ),
      await createEmployee(
        fixture.users.admin.auth,
        { storeId: storesOut[1].id, name: "Bulk Worker B", salaryType: "HOURLY", hourlyRateCents: 1_800 },
        { transaction: tx },
      ),
    ]);
    expect(employeesOut).toHaveLength(2);
    const listedEmployees = await listEmployees(fixture.users.admin.auth, { companyId: fixture.companyId });
    expect(listedEmployees.some((e) => e.name === "Bulk Worker A")).toBe(true);

    const rentCategory = await prisma.expenseCategory.findFirstOrThrow({ where: { code: "RENT" } });
    const billsOut = await prisma.$transaction(async (tx) => [
      await createPayable(
        fixture.users.admin.auth,
        {
          companyId: fixture.companyId,
          storeId: storesOut[0].id,
          categoryId: rentCategory.id,
          billingYear: 2026,
          billingMonth: 12,
          dueDate: new Date(2026, 11, 31),
          description: "December rent - Bulk Store 1",
          amountCents: 180_000,
          source: "MANUAL",
        },
        tx,
      ),
      await createPayable(
        fixture.users.admin.auth,
        {
          companyId: fixture.companyId,
          storeId: storesOut[1].id,
          categoryId: rentCategory.id,
          billingYear: 2026,
          billingMonth: 12,
          dueDate: new Date(2026, 11, 31),
          description: "December rent - Bulk Store 2",
          amountCents: 210_000,
          source: "MANUAL",
        },
        tx,
      ),
    ]);
    expect(billsOut).toHaveLength(2);

    const paymentsOut = await prisma.$transaction(async (tx) => [
      await recordPayment(
        fixture.users.admin.auth,
        {
          payableIds: [billsOut[0].id],
          allocations: [{ payableId: billsOut[0].id, amountCents: 180_000 }],
          amountCents: 180_000,
          paymentDate: new Date(2026, 11, 10),
          method: "ACH",
          bankAccountId: fixture.bankAccountId,
        },
        tx,
      ),
      await recordPayment(
        fixture.users.admin.auth,
        {
          payableIds: [billsOut[1].id],
          allocations: [{ payableId: billsOut[1].id, amountCents: 210_000 }],
          amountCents: 210_000,
          paymentDate: new Date(2026, 11, 10),
          method: "ACH",
          bankAccountId: fixture.bankAccountId,
        },
        tx,
      ),
    ]);
    expect(paymentsOut).toHaveLength(2);
    const paidBills = await prisma.payable.findMany({ where: { id: { in: billsOut.map((b) => b.id) } } });
    expect(paidBills.every((b) => b.paymentStatus === "PAID")).toBe(true);
  });
});
