import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { derivePayableStatus } from "@/lib/status";
import {
  createPayable,
  cancelPayable,
  deletePayable,
  generateRecurringPayables,
  setVariableAmount,
} from "@/server/services/payables";
import { deletePayment, recordPayment, reversePayment, verifyCashPayment } from "@/server/services/payments";
import { ensureMonthlyRent, listPayables } from "@/server/services/payablesQuery";
import { getDashboardData } from "@/server/services/reports";
import { updateStoreBusinessDetails } from "@/server/services/store-business-profile";
import { createManualSalaries } from "@/server/services/salary";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";

const DAY = 24 * 60 * 60 * 1000;
const future = () => new Date(Date.now() + 30 * DAY);
const today = () => new Date();

let fixture: BaseFixture;

beforeEach(async () => {
  await resetDb();
  fixture = await seedBase();
});

async function makePayable(amountCents: number | null = 10_000) {
  return createPayable(fixture.users.admin.auth, {
    companyId: fixture.companyId,
    storeId: fixture.storeA.id,
    categoryId: fixture.categories.RENT,
    vendorId: fixture.vendorId,
    billingYear: 2026,
    billingMonth: 11,
    dueDate: future(),
    description: "November rent — Downtown",
    amountCents,
    source: "MANUAL",
  });
}

describe("Scenario A — the three-stage lifecycle", () => {
  it("records a payment but never treats it as bank verified", async () => {
    const payable = await makePayable(10_000);
    expect(payable.paymentStatus).toBe("UNPAID");
    expect(payable.bankStatus).toBe("UNRECONCILED");

    const payment = await recordPayment(fixture.users.admin.auth, {
      payableIds: [payable.id],
      allocations: [{ payableId: payable.id, amountCents: 10_000 }],
      paymentDate: today(),
      method: "ACH",
      bankAccountId: fixture.bankAccountId,
    });
    expect(payment.amountCents).toBe(10_000);

    const after = await prisma.payable.findUniqueOrThrow({ where: { id: payable.id } });
    expect(after.paidCents).toBe(10_000);
    expect(after.paymentStatus).toBe("PAID");
    expect(after.bankStatus).toBe("UNRECONCILED"); // stage 3 has NOT happened
    expect(after.verifiedCents).toBe(0);
    expect(derivePayableStatus(after)).toBe("MARKED_PAID");
  });
});

describe("Scenario E — partial payments", () => {
  it("accumulates partial payments and only settles when fully paid", async () => {
    const payable = await makePayable(10_000);

    await recordPayment(fixture.users.admin.auth, {
      payableIds: [payable.id],
      allocations: [{ payableId: payable.id, amountCents: 4_000 }],
      paymentDate: today(),
      method: "ACH",
      bankAccountId: fixture.bankAccountId,
    });
    let row = await prisma.payable.findUniqueOrThrow({ where: { id: payable.id } });
    expect(row.paidCents).toBe(4_000);
    expect(row.paymentStatus).toBe("PARTIALLY_PAID");
    expect(row.totalAmountCents - row.paidCents).toBe(6_000);

    await recordPayment(fixture.users.admin.auth, {
      payableIds: [payable.id],
      allocations: [{ payableId: payable.id, amountCents: 6_000 }],
      paymentDate: today(),
      method: "ACH",
      bankAccountId: fixture.bankAccountId,
    });
    row = await prisma.payable.findUniqueOrThrow({ where: { id: payable.id } });
    expect(row.paidCents).toBe(10_000);
    expect(row.paymentStatus).toBe("PAID");
  });
});

describe("Scenario G — cash is verified by evidence, not by amount", () => {
  it("keeps a cash payment unverified until evidence is recorded", async () => {
    const payable = await makePayable(10_000);
    const payment = await recordPayment(fixture.users.admin.auth, {
      payableIds: [payable.id],
      allocations: [{ payableId: payable.id, amountCents: 10_000 }],
      paymentDate: today(),
      method: "CASH",
      memo: "Cash handed to vendor",
    });

    let row = await prisma.payable.findUniqueOrThrow({ where: { id: payable.id } });
    expect(row.paidCents).toBe(10_000);
    expect(row.bankStatus).toBe("UNRECONCILED");
    expect(derivePayableStatus(row)).toBe("MARKED_PAID");

    await Promise.all([
      verifyCashPayment(fixture.users.admin.auth, payment.id, "Signed receipt #123 held by store manager"),
      verifyCashPayment(fixture.users.admin.auth, payment.id, "Signed receipt #123 held by store manager"),
    ]);
    row = await prisma.payable.findUniqueOrThrow({ where: { id: payable.id } });
    expect(row.cashVerifiedCents).toBe(10_000);
    expect(row.bankStatus).toBe("CASH_EVIDENCE_VERIFIED");
    expect(row.bankStatus).not.toBe("RECONCILED");
    expect(derivePayableStatus(row)).toBe("CASH_EVIDENCE_VERIFIED");
    expect(await prisma.auditLog.count({ where: { action: "CASH_EVIDENCE_VERIFIED", entityId: payment.id } })).toBe(1);
  });
});

describe("Scenario F — overpayment guard", () => {
  it("rejects overpayment unless explicitly allowed", async () => {
    const payable = await makePayable(10_000);

    await expect(
      recordPayment(fixture.users.admin.auth, {
        payableIds: [payable.id],
        allocations: [{ payableId: payable.id, amountCents: 12_000 }],
        paymentDate: today(),
        method: "ACH",
        bankAccountId: fixture.bankAccountId,
      }),
    ).rejects.toMatchObject({ code: "overpayment" });

    await recordPayment(fixture.users.admin.auth, {
      payableIds: [payable.id],
      allocations: [{ payableId: payable.id, amountCents: 12_000 }],
      paymentDate: today(),
      method: "ACH",
      bankAccountId: fixture.bankAccountId,
      allowOverpayment: true,
    });
    const row = await prisma.payable.findUniqueOrThrow({ where: { id: payable.id } });
    expect(row.paidCents).toBe(12_000);
    expect(row.paymentStatus).toBe("OVERPAID");
  });

  it("requires payment approval permission for overpayment and duplicate overrides", async () => {
    const payable = await makePayable(10_000);
    const base = {
      payableIds: [payable.id],
      allocations: [{ payableId: payable.id, amountCents: 12_000 }],
      paymentDate: today(),
      method: "ACH" as const,
      bankAccountId: fixture.bankAccountId,
    };

    await expect(
      recordPayment(fixture.users.accountant.auth, { ...base, allowOverpayment: true }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      recordPayment(fixture.users.accountant.auth, { ...base, overrideDuplicate: true }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("Scenario H — reversals reopen the obligation", () => {
  it("removes the paid amount and shows a reversed payment", async () => {
    const payable = await makePayable(10_000);
    const payment = await recordPayment(fixture.users.admin.auth, {
      payableIds: [payable.id],
      allocations: [{ payableId: payable.id, amountCents: 10_000 }],
      paymentDate: today(),
      method: "ACH",
      bankAccountId: fixture.bankAccountId,
    });

    await reversePayment(fixture.users.admin.auth, payment.id, "Bank returned the ACH");

    const row = await prisma.payable.findUniqueOrThrow({ where: { id: payable.id } });
    const reversed = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    expect(reversed.state).toBe("REVERSED");
    expect(row.paidCents).toBe(0);
    expect(row.reversedCents).toBe(10_000);
    expect(derivePayableStatus(row)).toBe("PAYMENT_REVERSED");
  });

  it("returns a reversed salary payable to the open expenses list", async () => {
    const employee = await prisma.employee.create({
      data: {
        employeeNumber: "EMP-REV-001",
        name: "Norma Martinez",
        storeId: fixture.storeA.id,
        employmentStartDate: new Date(2024, 0, 1),
        salaryType: "FIXED",
        fixedSalaryCents: 120_000,
      },
    });
    const created = await createManualSalaries(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      items: [{
        employeeId: employee.id,
        storeId: fixture.storeA.id,
        periodYear: 2026,
        periodMonth: 11,
        netSalaryCents: 120_000,
      }],
    });
    const payableId = created.records[0].payableId;
    const payment = await recordPayment(fixture.users.admin.auth, {
      payableIds: [payableId],
      allocations: [{ payableId, amountCents: 120_000 }],
      paymentDate: today(),
      method: "ACH",
      bankAccountId: fixture.bankAccountId,
    });

    await reversePayment(fixture.users.admin.auth, payment.id, "Returned salary payment");

    const open = await listPayables(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      categoryId: fixture.categories.SALARIES,
      openOnly: true,
      pageSize: 500,
    });
    expect(open.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: payableId,
        paymentStatus: "REVERSED",
        status: "PAYMENT_REVERSED",
        outstandingCents: 120_000,
      }),
    ]));
  });
});

describe("Scenario I — accidental payments can be removed safely", () => {
  it("deletes an unconfirmed payment and recalculates its expense", async () => {
    const payable = await makePayable(10_000);
    const payment = await recordPayment(fixture.users.admin.auth, {
      payableIds: [payable.id],
      allocations: [{ payableId: payable.id, amountCents: 10_000 }],
      paymentDate: today(),
      method: "ACH",
      bankAccountId: fixture.bankAccountId,
    });

    await deletePayment(fixture.users.admin.auth, payment.id, "Recorded by mistake");

    expect(await prisma.payment.findUnique({ where: { id: payment.id } })).toBeNull();
    expect(await prisma.payable.findUniqueOrThrow({ where: { id: payable.id } })).toMatchObject({
      paidCents: 0,
      paymentStatus: "UNPAID",
    });
    expect(await prisma.auditLog.findFirst({ where: { action: "PAYMENT_DELETED", entityId: payment.id } })).toEqual(
      expect.objectContaining({ reason: "Recorded by mistake" }),
    );
  });
});

describe("Scenario I — variable expenses need their amount first", () => {
  it("cannot be paid until the amount is entered", async () => {
    const payable = await makePayable(null);
    expect(payable.hasAmount).toBe(false);
    expect(payable.obligationStatus).toBe("AWAITING_AMOUNT");

    await expect(
      recordPayment(fixture.users.admin.auth, {
        payableIds: [payable.id],
        allocations: [{ payableId: payable.id, amountCents: 5_500 }],
        paymentDate: today(),
        method: "ACH",
        bankAccountId: fixture.bankAccountId,
      }),
    ).rejects.toMatchObject({ code: "awaiting_amount" });

    const updated = await setVariableAmount(fixture.users.admin.auth, payable.id, 5_500);
    expect(updated.hasAmount).toBe(true);
    expect(updated.totalAmountCents).toBe(5_500);
  });
});

describe("Scenario J — store scoping", () => {
  it("blocks a store manager from creating payables in an unassigned store", async () => {
    await expect(
      createPayable(fixture.users.storeManager.auth, {
        companyId: fixture.companyId,
        storeId: fixture.storeB.id,
        categoryId: fixture.categories.RENT,
        billingYear: 2026,
        billingMonth: 11,
        dueDate: future(),
        description: "Airport rent",
        amountCents: 9_000,
      }),
    ).rejects.toMatchObject({ code: "store_forbidden" });

    const allowed = await createPayable(fixture.users.storeManager.auth, {
      companyId: fixture.companyId,
      storeId: fixture.storeA.id,
      categoryId: fixture.categories.RENT,
      billingYear: 2026,
      billingMonth: 11,
      dueDate: future(),
      description: "Downtown rent",
      amountCents: 9_000,
    });
    expect(allowed.storeId).toBe(fixture.storeA.id);
  });
});

describe("Concurrent payable lifecycle changes", () => {
  it("serializes a payment against cancellation so a paid payable cannot be cancelled", async () => {
    const payable = await makePayable(10_000);
    const [paymentResult, cancelResult] = await Promise.allSettled([
      recordPayment(fixture.users.admin.auth, {
        payableIds: [payable.id],
        allocations: [{ payableId: payable.id, amountCents: 10_000 }],
        paymentDate: today(),
        method: "ACH",
        bankAccountId: fixture.bankAccountId,
      }),
      cancelPayable(fixture.users.admin.auth, payable.id, "Cancelled during concurrency check"),
    ]);
    const final = await prisma.payable.findUniqueOrThrow({ where: { id: payable.id } });

    expect(Boolean(final.cancelledAt && final.paidCents > 0)).toBe(false);
    expect(Number(paymentResult.status === "fulfilled") + Number(cancelResult.status === "fulfilled")).toBe(1);
    if (paymentResult.status === "fulfilled") {
      expect(final.paidCents).toBe(10_000);
      expect(final.cancelledAt).toBeNull();
      expect(cancelResult).toMatchObject({ status: "rejected", reason: { code: "paid" } });
    } else {
      expect(paymentResult).toMatchObject({ status: "rejected", reason: { code: "cancelled" } });
      expect(final.cancelledAt).toBeInstanceOf(Date);
      expect(final.paidCents).toBe(0);
    }
  });
});

describe("Scenario K — duplicate payment protection", () => {
  it("blocks an exact duplicate unless the user overrides", async () => {
    // Leave outstanding balance after each part-payment so duplicate
    // protection is what rejects the second attempt (not the overpayment guard).
    const payable = await makePayable(30_000);
    const date = today();

    await recordPayment(fixture.users.admin.auth, {
      payableIds: [payable.id],
      allocations: [{ payableId: payable.id, amountCents: 10_000 }],
      paymentDate: date,
      method: "ACH",
      bankAccountId: fixture.bankAccountId,
    });

    await expect(
      recordPayment(fixture.users.admin.auth, {
        payableIds: [payable.id],
        allocations: [{ payableId: payable.id, amountCents: 10_000 }],
        paymentDate: date,
        method: "ACH",
        bankAccountId: fixture.bankAccountId,
      }),
    ).rejects.toMatchObject({ code: "duplicate_payment" });

    const override = await recordPayment(fixture.users.admin.auth, {
      payableIds: [payable.id],
      allocations: [{ payableId: payable.id, amountCents: 10_000 }],
      paymentDate: date,
      method: "ACH",
      bankAccountId: fixture.bankAccountId,
      overrideDuplicate: true,
    });
    expect(override.id).toBeTruthy();
  });
});

describe("Admin expense controls", () => {
  it("deletes an unlinked expense and records the audit reason", async () => {
    const payable = await makePayable(12_500);

    await deletePayable(fixture.users.admin.auth, payable.id, "Duplicate expense entry");

    expect(await prisma.payable.findUnique({ where: { id: payable.id } })).toBeNull();
    await expect(
      prisma.auditLog.findFirst({ where: { action: "PAYABLE_DELETED", entityId: payable.id } }),
    ).resolves.toMatchObject({ reason: "Duplicate expense entry" });
  });

  it("protects an expense after a payment is recorded", async () => {
    const payable = await makePayable(12_500);
    await recordPayment(fixture.users.admin.auth, {
      payableIds: [payable.id],
      allocations: [{ payableId: payable.id, amountCents: 12_500 }],
      paymentDate: today(),
      method: "ACH",
      bankAccountId: fixture.bankAccountId,
    });

    await expect(deletePayable(fixture.users.admin.auth, payable.id, "Remove paid duplicate"))
      .rejects.toMatchObject({ code: "linked_history" });
    expect(await prisma.payable.findUnique({ where: { id: payable.id } })).not.toBeNull();
  });
});

describe("Scenario D — recurring generation is idempotent", () => {
  it("creates one payable per template per period", async () => {
    await prisma.store.update({ where: { id: fixture.storeA.id }, data: { openingDate: new Date(2020, 0, 1, 12) } });
    const template = await prisma.recurringExpenseTemplate.create({
      data: {
        companyId: fixture.companyId,
        storeId: fixture.storeA.id,
        categoryId: fixture.categories.RENT,
        name: "Monthly rent",
        expenseType: "FIXED",
        defaultAmountCents: 250_000,
        frequency: "MONTHLY",
        dueDay: 5,
        startDate: new Date(2026, 0, 1),
      },
    });

    const first = await generateRecurringPayables(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      year: 2026,
      month: 11,
    });
    expect(first.created).toBe(1);

    const second = await generateRecurringPayables(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      year: 2026,
      month: 11,
    });
    expect(second.created).toBe(0);
    expect(second.skippedExisting).toBe(1);
    expect(
      await prisma.payable.count({ where: { recurringTemplateId: template.id, billingYear: 2026, billingMonth: 11 } }),
    ).toBe(1);
  });

  it("creates a variable payable awaiting an amount", async () => {
    await prisma.store.update({ where: { id: fixture.storeA.id }, data: { openingDate: new Date(2020, 0, 1, 12) } });
    const template = await prisma.recurringExpenseTemplate.create({
      data: {
        companyId: fixture.companyId,
        storeId: fixture.storeA.id,
        categoryId: fixture.categories.ELECTRICITY,
        name: "Electricity",
        expenseType: "VARIABLE",
        frequency: "MONTHLY",
        dueDay: 15,
        startDate: new Date(2026, 0, 1),
      },
    });
    const result = await generateRecurringPayables(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      year: 2026,
      month: 11,
    });
    expect(result.created).toBe(1);
    const generated = await prisma.payable.findFirstOrThrow({ where: { recurringTemplateId: template.id } });
    expect(generated.hasAmount).toBe(false);
    expect(generated.obligationStatus).toBe("AWAITING_AMOUNT");
  });

  it("does not create recurring expenses before a store opens", async () => {
    const newStore = await prisma.store.create({
      data: {
        companyId: fixture.companyId,
        code: "STORE-FUTURE",
        name: "Future Store",
        status: "ACTIVE",
        createdAt: new Date(2026, 11, 20, 12),
      },
    });
    const template = await prisma.recurringExpenseTemplate.create({
      data: {
        companyId: fixture.companyId,
        storeId: newStore.id,
        categoryId: fixture.categories.ELECTRICITY,
        name: "Future electricity",
        expenseType: "VARIABLE",
        frequency: "MONTHLY",
        dueDay: 15,
        startDate: new Date(2020, 0, 1),
      },
    });

    const beforeOpening = await generateRecurringPayables(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      year: 2026,
      month: 11,
      templateId: template.id,
    });
    const afterOpening = await generateRecurringPayables(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      year: 2027,
      month: 1,
      templateId: template.id,
    });

    expect(beforeOpening.created).toBe(0);
    expect(afterOpening.created).toBe(1);
  });
});

describe("Scenario E — landlord details on bills and dashboard category pending cards", () => {
  it("shows landlord company, contact, and masked bank only to authorized roles", async () => {
    await updateStoreBusinessDetails(fixture.users.admin.auth, fixture.storeA.id, {
      landlordPayee: "Mesa Properties LLC",
      landlordContact: "Carlos Vega",
      landlordBankName: "Chase",
      landlordBankAccount: "998877664321",
      internetProvider: "Spectrum Business",
      internetAccount: "",
      spectrumAccount: "826011223344",
      rentAmount: "2500.00",
    });
    const internetCat = await prisma.expenseCategory.create({
      data: { code: "INTERNET", name: "Internet", sortOrder: 4 },
    });
    await makePayable(250_000);
    await createPayable(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      storeId: fixture.storeA.id,
      categoryId: internetCat.id,
      billingYear: 2026,
      billingMonth: 11,
      dueDate: future(),
      description: "November internet",
      amountCents: 12_500,
      source: "MANUAL",
    });

    const adminList = await listPayables(fixture.users.admin.auth, { companyId: fixture.companyId });
    const rentRow = adminList.rows.find((row) => row.categoryCode === "RENT");
    const internetRow = adminList.rows.find((row) => row.categoryCode === "INTERNET");
    expect(rentRow).toMatchObject({
      categoryCode: "RENT",
      landlordCompany: "Mesa Properties LLC",
      landlordName: "Carlos Vega",
      landlordBankName: "Chase",
      landlordBankAccount: "998877664321",
      landlordBank: "Chase 998877664321",
    });
    expect(internetRow).toMatchObject({
      categoryCode: "INTERNET",
      payeeName: "Spectrum Business",
      payeeAccount: "826011223344",
    });

    const accountantList = await listPayables(fixture.users.accountant.auth, { companyId: fixture.companyId });
    const accountantRent = accountantList.rows.find((row) => row.categoryCode === "RENT");
    expect(accountantRent).toMatchObject({
      categoryCode: "RENT",
      landlordCompany: null,
      landlordName: null,
      landlordBank: null,
    });
  });

  it("summarizes pending bills across rent, electricity, internet, and salaries on the dashboard", async () => {
    const internetCat = await prisma.expenseCategory.create({
      data: { code: "INTERNET", name: "Internet", sortOrder: 4 },
    });
    await makePayable(100_000);
    await createPayable(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      storeId: fixture.storeA.id,
      categoryId: fixture.categories.ELECTRICITY,
      billingYear: 2026,
      billingMonth: 11,
      dueDate: future(),
      description: "November electric",
      amountCents: 35_000,
      source: "MANUAL",
    });
    await createPayable(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      storeId: fixture.storeA.id,
      categoryId: internetCat.id,
      billingYear: 2026,
      billingMonth: 11,
      dueDate: future(),
      description: "November internet",
      amountCents: 12_500,
      source: "MANUAL",
    });

    const dash = await getDashboardData(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      year: 2026,
      month: 11,
    });

    const byCode = Object.fromEntries(dash.categorySummaries.map((c) => [c.code, c]));
    expect(byCode.RENT).toMatchObject({ pendingCents: 100_000, pendingCount: 1, totalCount: 1 });
    expect(byCode.ELECTRICITY).toMatchObject({ pendingCents: 35_000, pendingCount: 1, totalCount: 1 });
    expect(byCode.INTERNET).toMatchObject({ pendingCents: 12_500, pendingCount: 1, totalCount: 1 });
    expect(byCode.SALARIES).toMatchObject({ pendingCents: 0, totalCount: 0 });
    expect(dash.stageCounts.electricity.total).toBe(1);
    expect(dash.stageCounts.internet.total).toBe(1);
  });

  it("syncs updated store monthly rent to active rent templates and open unpaid current-period rent", async () => {
    const { updateStoreBusinessDetails } = await import("@/server/services/store-business-profile");
    const { listPayables } = await import("@/server/services/payablesQuery");
    const { currentPeriod } = await import("@/lib/dates");
    const nowPeriod = currentPeriod();

    const rentTemplate = await prisma.recurringExpenseTemplate.create({
      data: {
        companyId: fixture.companyId,
        storeId: fixture.storeA.id,
        categoryId: fixture.categories.RENT,
        name: "Store A Monthly Rent",
        expenseType: "FIXED",
        defaultAmountCents: 200_000,
        frequency: "MONTHLY",
        dueDay: 1,
        startDate: new Date(2026, 0, 1),
        active: true,
      },
    });
    const openRent = await createPayable(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      storeId: fixture.storeA.id,
      categoryId: fixture.categories.RENT,
      billingYear: nowPeriod.year,
      billingMonth: nowPeriod.month,
      dueDate: new Date(nowPeriod.year, nowPeriod.month - 1, 28, 12),
      description: "Current rent",
      amountCents: 200_000,
      source: "MANUAL",
    });

    await updateStoreBusinessDetails(fixture.users.admin.auth, fixture.storeA.id, {
      rentAmount: "2450.00",
      landlordPayee: "Updated Landlord LLC",
    });

    const [updatedTemplate, updatedPayable, openList] = await Promise.all([
      prisma.recurringExpenseTemplate.findUniqueOrThrow({ where: { id: rentTemplate.id } }),
      prisma.payable.findUniqueOrThrow({ where: { id: openRent.id } }),
      listPayables(fixture.users.admin.auth, { companyId: fixture.companyId, openOnly: true, readyToPayOnly: true }),
    ]);

    expect(updatedTemplate.defaultAmountCents).toBe(245_000);
    expect(updatedPayable.totalAmountCents).toBe(245_000);
    expect(openList.rows.some((r) => r.id === openRent.id && r.totalAmountCents === 245_000)).toBe(true);
  });
});

describe("Monthly expense workbench", () => {
  it("shows active stores for empty months and materializes each category on entry", async () => {
    const internetCategory = await prisma.expenseCategory.create({
      data: { code: "INTERNET", name: "Internet", sortOrder: 4 },
    });

    const rentDrafts = await listPayables(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      categoryId: fixture.categories.RENT,
      year: 2027,
      month: 1,
    });
    expect(rentDrafts.rows).toHaveLength(2);
    expect(rentDrafts.rows.every((row) => row.isDraft && row.hasAmount === false && row.totalAmountCents === 0)).toBe(true);

    await createPayable(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      storeId: fixture.storeA.id,
      categoryId: fixture.categories.RENT,
      billingYear: 2027,
      billingMonth: 1,
      dueDate: new Date(2027, 0, 31),
      description: "January rent - Downtown",
      amountCents: 250_000,
      source: "MANUAL",
    });

    const afterRentEntry = await listPayables(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      categoryId: fixture.categories.RENT,
      year: 2027,
      month: 1,
    });
    expect(afterRentEntry.rows.find((row) => row.storeId === fixture.storeA.id)).toMatchObject({ isDraft: false, totalAmountCents: 250_000 });
    expect(afterRentEntry.rows.find((row) => row.storeId === fixture.storeB.id)).toMatchObject({ isDraft: true, totalAmountCents: 0 });

    const range = await listPayables(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      categoryId: fixture.categories.RENT,
      from: new Date(2026, 11, 1),
      to: new Date(2027, 0, 31, 23, 59, 59),
    });
    expect(range.rows).toHaveLength(4);
    expect(range.rows.filter((row) => row.isDraft)).toHaveLength(3);
    expect(new Set(range.rows.map((row) => `${row.storeId}:${row.billingYear}:${row.billingMonth}`)).size).toBe(4);

    const electricityDrafts = await listPayables(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      categoryId: fixture.categories.ELECTRICITY,
      year: 2027,
      month: 1,
    });
    const internetDrafts = await listPayables(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      categoryId: internetCategory.id,
      year: 2027,
      month: 1,
    });
    expect(electricityDrafts.rows).toHaveLength(2);
    expect(internetDrafts.rows).toHaveLength(2);
    expect(electricityDrafts.rows.every((row) => row.isDraft)).toBe(true);
    expect(internetDrafts.rows.every((row) => row.isDraft)).toBe(true);

    const openOnly = await listPayables(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      categoryId: fixture.categories.ELECTRICITY,
      year: 2027,
      month: 1,
      openOnly: true,
    });
    expect(openOnly.rows).toHaveLength(0);
  });

  it("keeps store rows inside their opening and closing months", async () => {
    await prisma.store.updateMany({
      where: { id: { in: [fixture.storeA.id, fixture.storeB.id] } },
      data: { openingDate: new Date(2020, 0, 1, 12) },
    });
    const existingRent = await createPayable(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      storeId: fixture.storeA.id,
      categoryId: fixture.categories.RENT,
      billingYear: 2026,
      billingMonth: 12,
      dueDate: new Date(2026, 11, 5, 12),
      description: "December rent",
      amountCents: 100_000,
      source: "MANUAL",
    });
    await prisma.store.update({
      where: { id: fixture.storeA.id },
      data: { status: "CLOSED", closingDate: new Date(2026, 11, 15, 12) },
    });
    const newStore = await prisma.store.create({
      data: {
        companyId: fixture.companyId,
        code: "STORE-003",
        name: "New Store",
        status: "ACTIVE",
        createdAt: new Date(2026, 11, 20, 12),
      },
    });

    const [november, december, january] = await Promise.all([
      listPayables(fixture.users.admin.auth, { companyId: fixture.companyId, categoryId: fixture.categories.RENT, year: 2026, month: 11 }),
      listPayables(fixture.users.admin.auth, { companyId: fixture.companyId, categoryId: fixture.categories.RENT, year: 2026, month: 12 }),
      listPayables(fixture.users.admin.auth, { companyId: fixture.companyId, categoryId: fixture.categories.RENT, year: 2027, month: 1 }),
    ]);

    expect(november.rows.some((row) => row.storeId === newStore.id)).toBe(false);
    expect(december.rows.find((row) => row.storeId === fixture.storeA.id)).toMatchObject({ id: existingRent.id, isDraft: false });
    expect(december.rows.some((row) => row.storeId === newStore.id && row.isDraft)).toBe(true);
    expect(january.rows.map((row) => row.storeId).sort()).toEqual([fixture.storeB.id, newStore.id].sort());
  });
});

it("carries store rent forward once without carrying payments", async () => {
  const date = new Date();
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const storeId = fixture.storeA.id;
  await prisma.storeBusinessProfile.create({ data: { storeId, rentAmountCents: 125000 } });
  const generate = () => ensureMonthlyRent(fixture.users.admin.auth, fixture.companyId, year, month);
  await Promise.all([generate(), generate()]);
  const bills = await prisma.payable.findMany({ where: { storeId, billingYear: year, billingMonth: month, categoryId: fixture.categories.RENT } });
  expect(bills).toHaveLength(1);
  expect(bills[0]).toMatchObject({ totalAmountCents: 125000, paidCents: 0, paymentStatus: "UNPAID" });
  const next = new Date(year, month, 1);
  await ensureMonthlyRent(fixture.users.admin.auth, fixture.companyId, next.getFullYear(), next.getMonth() + 1);
  expect(await prisma.payable.findFirst({ where: { storeId, billingYear: next.getFullYear(), billingMonth: next.getMonth() + 1 } }))
    .toMatchObject({ totalAmountCents: 125000, paidCents: 0, paymentStatus: "UNPAID" });
  const previous = new Date(year, month - 2, 1);
  await ensureMonthlyRent(fixture.users.admin.auth, fixture.companyId, previous.getFullYear(), previous.getMonth() + 1);
  expect(await prisma.payable.count({ where: { storeId, billingYear: previous.getFullYear(), billingMonth: previous.getMonth() + 1 } })).toBe(0);
});
