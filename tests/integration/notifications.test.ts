import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { PERMISSIONS, ROLE_KEYS } from "@/lib/constants";
import { createPayable } from "@/server/services/payables";
import { listUserNotifications, syncPayableNotifications } from "@/server/services/notifications";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";

let fixture: BaseFixture;

beforeEach(async () => {
  await resetDb();
  fixture = await seedBase();
});

describe("payable notifications", () => {
  it("creates a due alert once and resolves it when the expense is paid", async () => {
    const payable = await createPayable(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      storeId: fixture.storeA.id,
      categoryId: fixture.categories.RENT,
      vendorId: fixture.vendorId,
      billingYear: 2026,
      billingMonth: 12,
      dueDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
      description: "December rent alert",
      amountCents: 10_000,
      source: "MANUAL",
    });

    await syncPayableNotifications(fixture.users.admin.auth);
    await syncPayableNotifications(fixture.users.admin.auth);
    let result = await listUserNotifications(fixture.users.admin.auth);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ type: "UPCOMING_PAYMENT", title: "Expense is due soon" });

    await prisma.payable.update({ where: { id: payable.id }, data: { paidCents: 10_000, paymentStatus: "PAID" } });
    await syncPayableNotifications(fixture.users.admin.auth);
    result = await listUserNotifications(fixture.users.admin.auth);
    expect(result.items).toHaveLength(0);
  });

  it("hides bill and reconciliation notifications from employees and unpermitted custom roles", async () => {
    await createPayable(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      storeId: fixture.storeA.id,
      categoryId: fixture.categories.RENT,
      vendorId: fixture.vendorId,
      billingYear: 2026,
      billingMonth: 12,
      dueDate: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
      description: "Rent overdue alert",
      amountCents: 50_000,
      source: "MANUAL",
    });
    const elec = await createPayable(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      storeId: fixture.storeA.id,
      categoryId: fixture.categories.ELECTRICITY,
      vendorId: fixture.vendorId,
      billingYear: 2026,
      billingMonth: 12,
      dueDate: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
      description: "Electricity overdue alert",
      amountCents: 20_000,
      source: "MANUAL",
    });

    const employeeAuth = {
      ...fixture.users.storeManager.auth,
      id: "emp-notif-user",
      roleKey: ROLE_KEYS.EMPLOYEE,
      roleName: "Employee",
      permissions: [PERMISSIONS.CASH_VIEW, PERMISSIONS.CASH_CREATE, PERMISSIONS.EMPLOYEE_SELF, PERMISSIONS.NOTIFICATION_VIEW],
    };
    await syncPayableNotifications(employeeAuth);
    expect((await listUserNotifications(employeeAuth)).items).toHaveLength(0);

    // Pre-existing reconciliation notification is hidden if user loses reconciliation/payment view.
    await prisma.notification.create({
      data: {
        userId: fixture.users.accountant.id,
        storeId: fixture.storeA.id,
        payableId: elec.id,
        dedupeKey: `marked-paid-not-in-bank:test:${fixture.users.accountant.id}`,
        type: "RECONCILIATION_MISMATCH",
        severity: "HIGH",
        title: "Marked paid, but not found in bank",
        message: "Needs bank match",
      },
    });
    const electricityOnlyUser = {
      ...fixture.users.accountant.auth,
      permissions: [PERMISSIONS.PAYABLE_ELECTRICITY_VIEW, PERMISSIONS.NOTIFICATION_VIEW],
    };
    await syncPayableNotifications(electricityOnlyUser);
    const filtered = await listUserNotifications(electricityOnlyUser);
    expect(filtered.items.map((item) => item.message)).toHaveLength(1);
    expect(filtered.items[0].message).toContain("Electricity overdue alert");
  });
});
