import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import {
  getAgingReport,
  getDashboardData,
  getExpenseMatrix,
  getMonthlyExpenseComparison,
  getPayableReportRows,
} from "@/server/services/reports";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";

let fixture: BaseFixture;

beforeEach(async () => {
  await resetDb();
  fixture = await seedBase();
  await prisma.store.update({ where: { id: fixture.storeA.id }, data: { state: "Texas" } });
  await prisma.store.update({ where: { id: fixture.storeB.id }, data: { state: "OK" } });
  await prisma.payable.createMany({
    data: [
      {
        companyId: fixture.companyId,
        storeId: fixture.storeA.id,
        categoryId: fixture.categories.RENT,
        billingYear: 2026,
        billingMonth: 12,
        dueDate: new Date("2026-12-15T12:00:00.000Z"),
        description: "Texas rent",
        originalAmountCents: 100_000,
        totalAmountCents: 100_000,
      },
      {
        companyId: fixture.companyId,
        storeId: fixture.storeB.id,
        categoryId: fixture.categories.ELECTRICITY,
        billingYear: 2026,
        billingMonth: 12,
        dueDate: new Date("2026-12-15T12:00:00.000Z"),
        description: "Oklahoma power",
        originalAmountCents: 200_000,
        totalAmountCents: 200_000,
      },
    ],
  });
});

describe("state and store report scope", () => {
  const reportPeriod = { year: 2026, month: 12 };

  it("filters the dashboard and all report datasets by normalized state", async () => {
    const filters = { ...reportPeriod, companyId: fixture.companyId, state: "TX" };
    const [dashboard, payables, aging, matrix, comparison] = await Promise.all([
      getDashboardData(fixture.users.admin.auth, filters),
      getPayableReportRows(fixture.users.admin.auth, filters),
      getAgingReport(fixture.users.admin.auth, filters),
      getExpenseMatrix(fixture.users.admin.auth, filters),
      getMonthlyExpenseComparison(fixture.users.admin.auth, fixture.companyId, 2026, 12, { state: "TX" }),
    ]);

    expect(dashboard.metrics).toMatchObject({ storesCount: 1, totalPayablesCents: 100_000 });
    expect(payables.map((row) => row.storeName)).toEqual([fixture.storeA.name]);
    expect(aging.rows.map((row) => row.storeName)).toEqual([fixture.storeA.name]);
    expect(matrix.rows.map((row) => row.storeName)).toEqual([fixture.storeA.name]);
    expect(comparison.rows[0].total).toBe(100_000);
  });

  it("combines state and store filters and handles full state names", async () => {
    const texas = await getPayableReportRows(fixture.users.admin.auth, {
      ...reportPeriod,
      companyId: fixture.companyId,
      state: "Texas",
      storeId: fixture.storeA.id,
    });
    const inconsistentScope = await getPayableReportRows(fixture.users.admin.auth, {
      ...reportPeriod,
      companyId: fixture.companyId,
      state: "Texas",
      storeId: fixture.storeB.id,
    });
    const oklahoma = await getMonthlyExpenseComparison(
      fixture.users.admin.auth,
      fixture.companyId,
      2026,
      12,
      { state: "Oklahoma", storeId: fixture.storeB.id },
    );

    expect(texas.map((row) => row.description)).toEqual(["Texas rent"]);
    expect(inconsistentScope).toEqual([]);
    expect(oklahoma.rows[0].total).toBe(200_000);
  });

  it("searches report expenses by description and store", async () => {
    const byDescription = await getPayableReportRows(fixture.users.admin.auth, {
      ...reportPeriod,
      companyId: fixture.companyId,
      search: "Texas rent",
    });
    const byStore = await getPayableReportRows(fixture.users.admin.auth, {
      ...reportPeriod,
      companyId: fixture.companyId,
      search: "Airport",
    });

    expect(byDescription.map((row) => row.description)).toEqual(["Texas rent"]);
    expect(byStore.map((row) => row.storeName)).toEqual([fixture.storeB.name]);
  });

  it("includes period-dated recorded and cash-confirmed payments even when paying earlier expenses", async () => {
    const { recordPayment, verifyCashPayment } = await import("@/server/services/payments");
    const novRent = await prisma.payable.create({
      data: {
        companyId: fixture.companyId,
        storeId: fixture.storeA.id,
        categoryId: fixture.categories.RENT,
        billingYear: 2026,
        billingMonth: 11,
        dueDate: new Date("2026-11-01T12:00:00.000Z"),
        description: "November rent",
        originalAmountCents: 80_000,
        totalAmountCents: 80_000,
      },
    });
    const decPayment = await recordPayment(fixture.users.admin.auth, {
      payableIds: [novRent.id],
      amountCents: 80_000,
      paymentDate: new Date("2026-12-05T12:00:00.000Z"),
      method: "CASH",
    });
    await verifyCashPayment(fixture.users.admin.auth, decPayment.id, "Paid cash at store");

    const dash = await getDashboardData(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      year: 2026,
      month: 12,
    });
    expect(dash.metrics.recordedPaymentsCents).toBe(80_000);
    expect(dash.metrics.recordedPaymentCount).toBe(1);
    expect(dash.metrics.confirmedRecordedCents).toBe(80_000);
    expect(dash.metrics.confirmedRecordedCount).toBe(1);
  });

  it("shows all expenses on the dashboard when no date filter is set and filters when a period is chosen", async () => {
    await prisma.payable.createMany({
      data: [
        {
          companyId: fixture.companyId,
          storeId: fixture.storeA.id,
          categoryId: fixture.categories.RENT,
          billingYear: 2026,
          billingMonth: 11,
          dueDate: new Date("2026-11-01T12:00:00.000Z"),
          description: "November rent",
          originalAmountCents: 100_000,
          totalAmountCents: 100_000,
          hasAmount: true,
        },
        {
          companyId: fixture.companyId,
          storeId: fixture.storeA.id,
          categoryId: fixture.categories.RENT,
          billingYear: 2026,
          billingMonth: 12,
          dueDate: new Date("2026-12-01T12:00:00.000Z"),
          description: "December rent",
          originalAmountCents: 150_000,
          totalAmountCents: 150_000,
          hasAmount: true,
        },
      ],
    });

    const allDash = await getDashboardData(fixture.users.admin.auth, {
      companyId: fixture.companyId,
    });
    expect(allDash.period.label).toBe("All periods");
    expect(allDash.metrics.payableCount).toBe(4);
    expect(allDash.metrics.totalPayablesCents).toBe(550_000);

    const decDash = await getDashboardData(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      year: 2026,
      month: 12,
    });
    expect(decDash.metrics.payableCount).toBe(3);
    expect(decDash.metrics.totalPayablesCents).toBe(450_000);

    const novDash = await getDashboardData(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      year: 2026,
      month: 11,
    });
    expect(novDash.metrics.payableCount).toBe(1);
    expect(novDash.metrics.totalPayablesCents).toBe(100_000);
  });
});
