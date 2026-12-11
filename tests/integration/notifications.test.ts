import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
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
});
