import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { listEmployees, listRecurring } from "@/server/services/masterData";
import { createPayable } from "@/server/services/payables";
import { recordPayment } from "@/server/services/payments";
import { listPayments } from "@/server/services/paymentsQuery";
import { listSalaryRecords } from "@/server/services/salaryQuery";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";

let fixture: BaseFixture;
let scopedFinance: BaseFixture["users"]["finance"]["auth"];

beforeEach(async () => {
  await resetDb();
  fixture = await seedBase();
  scopedFinance = { ...fixture.users.finance.auth, storeIds: [fixture.storeA.id] };
});

describe("store access remains enforced when callers supply filters", () => {
  it("blocks out-of-scope store filters for employee, recurring, salary and payment lists", async () => {
    const employee = await prisma.employee.create({
      data: {
        employeeNumber: "EMP-SCOPE-1",
        name: "Airport Employee",
        storeId: fixture.storeB.id,
        employmentStartDate: new Date("2025-01-01"),
      },
    });
    await prisma.salaryRecord.create({
      data: {
        employeeId: employee.id,
        storeId: fixture.storeB.id,
        periodYear: 2026,
        periodMonth: 11,
        netSalaryCents: 10_000,
        dueDate: new Date("2026-11-30"),
      },
    });
    await prisma.recurringExpenseTemplate.create({
      data: {
        companyId: fixture.companyId,
        storeId: fixture.storeB.id,
        categoryId: fixture.categories.RENT,
        name: "Airport rent",
        startDate: new Date("2026-01-01"),
      },
    });
    const payable = await createPayable(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      storeId: fixture.storeB.id,
      categoryId: fixture.categories.RENT,
      billingYear: 2026,
      billingMonth: 11,
      dueDate: new Date("2026-11-30"),
      description: "Airport rent",
      amountCents: 10_000,
    });
    await recordPayment(fixture.users.admin.auth, {
      payableIds: [payable.id],
      paymentDate: new Date("2026-11-15"),
      method: "ACH",
    });

    await expect(
      listEmployees(scopedFinance, { companyId: fixture.companyId, storeId: fixture.storeB.id }),
    ).rejects.toMatchObject({ code: "store_forbidden" });
    await expect(
      listRecurring(scopedFinance, fixture.companyId, fixture.storeB.id),
    ).rejects.toMatchObject({ code: "store_forbidden" });
    await expect(
      listSalaryRecords(scopedFinance, { companyId: fixture.companyId, storeId: fixture.storeB.id }),
    ).rejects.toMatchObject({ code: "store_forbidden" });
    await expect(
      listPayments(scopedFinance, { companyId: fixture.companyId, storeId: fixture.storeB.id }),
    ).rejects.toMatchObject({ code: "store_forbidden" });

    expect((await listEmployees(scopedFinance, { companyId: fixture.companyId })).map((row) => row.id)).not.toContain(employee.id);
    expect((await listRecurring(scopedFinance, fixture.companyId)).map((row) => row.storeId)).not.toContain(fixture.storeB.id);
    expect((await listSalaryRecords(scopedFinance, { companyId: fixture.companyId })).map((row) => row.storeId)).not.toContain(fixture.storeB.id);
    expect((await listPayments(scopedFinance, { companyId: fixture.companyId })).rows).toHaveLength(0);
  });
});
