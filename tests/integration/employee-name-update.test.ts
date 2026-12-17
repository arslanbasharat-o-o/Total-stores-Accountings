import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { createEmployee, listEmployees, listStores, updateEmployee } from "@/server/services/masterData";
import { getDashboardData } from "@/server/services/reports";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";

let fixture: BaseFixture;

beforeEach(async () => {
  await resetDb();
  fixture = await seedBase();
});

describe("employee name updates", () => {
  it("splits an explicit full-name update for an existing employee", async () => {
    const created = await createEmployee(fixture.users.admin.auth, {
      firstName: "Taylor",
      lastName: "Original",
      storeId: fixture.storeA.id,
    });

    await updateEmployee(fixture.users.admin.auth, created.id, { name: "Taylor Updated" });

    const employee = await prisma.employee.findUniqueOrThrow({ where: { id: created.id } });
    expect(employee).toMatchObject({
      name: "Taylor Updated",
      firstName: "Taylor",
      lastName: "Updated",
    });
  });

  it("supports multi-store assignments, preserves store history, and counts across stores", async () => {
    const created = await createEmployee(fixture.users.admin.auth, {
      firstName: "Jordan",
      lastName: "Multi",
      storeIds: [fixture.storeA.id, fixture.storeB.id],
    });

    await updateEmployee(fixture.users.admin.auth, created.id, {
      storeIds: [fixture.storeB.id],
    });

    const employees = await listEmployees(fixture.users.admin.auth, { companyId: fixture.companyId });
    const jordan = employees.find((e) => e.id === created.id);
    expect(jordan?.assignedStores.map((s) => s.id)).toEqual([fixture.storeB.id]);
    expect(jordan?.storeHistory.some((h) => h.storeId === fixture.storeA.id && h.effectiveTo !== null)).toBe(true);
    expect(jordan?.storeHistory.some((h) => h.storeId === fixture.storeB.id && h.isCurrent)).toBe(true);

    const stores = await listStores(fixture.users.admin.auth, fixture.companyId);
    const storeB = stores.find((s) => s.id === fixture.storeB.id);
    expect(storeB?._count.employees).toBe(1);
    expect(storeB?.activeEmployees.some((e) => e.id === created.id)).toBe(true);

    const dashboard = await getDashboardData(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      storeId: fixture.storeB.id,
      year: 2026,
      month: 12,
    });
    expect(dashboard.metrics.employeesCount).toBe(1);
  });
});
