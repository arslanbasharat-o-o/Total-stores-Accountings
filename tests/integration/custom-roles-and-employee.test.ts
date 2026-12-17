import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { PERMISSIONS, ROLE_KEYS } from "@/lib/constants";
import { canViewColumn, categoryPermissionKey, hasCategoryPermission, hasCashPermission } from "@/lib/auth/access";
import { toDateInput } from "@/lib/dates";
import { createCustomRole, createManagedUser, deleteCustomRole, listManagedUsers, updateManagedUser, updateRole } from "@/server/services/users";
import { createPayable } from "@/server/services/payables";
import { listPayables } from "@/server/services/payablesQuery";
import { getCash, saveCash } from "@/server/services/cash";
import { getExpenseMatrix, getStoreFinancialProfile } from "@/server/services/reports";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";

let fixture: BaseFixture;

beforeEach(async () => {
  await resetDb();
  fixture = await seedBase();
});

describe("custom roles, granular category/column access, and employee cash flow", () => {
  it("creates, updates, enforces, and deletes custom roles with column rules", async () => {
    const role = await createCustomRole(fixture.users.admin.auth, {
      name: "Rent Clerk",
      description: "Can view and add Rent only, without landlord bank details.",
      permissions: [
        PERMISSIONS.PAYABLE_RENT_VIEW,
        PERMISSIONS.PAYABLE_RENT_CREATE,
      ],
      allowedColumns: {
        "payables.rent": ["Store", "Total", "Due", "Status"],
      },
    });

    expect(role.isSystem).toBe(false);
    expect(role.permissions).toContain(PERMISSIONS.PAYABLE_RENT_CREATE);
    expect(role.allowedColumns).toEqual({
      "payables.rent": ["Store", "Total", "Due", "Status"],
    });

    const createdUser = await createManagedUser(fixture.users.admin.auth, fixture.companyId, {
      name: "Rent Only User",
      email: "rent.only@example.com",
      roleKey: role.key,
      storeIds: [fixture.storeA.id],
      temporaryPassword: "TemporaryPassword123!",
      columnOverrides: {
        "payables.rent": ["Store", "Total", "Due", "Status", "Landlord bank"],
      },
    });

    const clerkAuth = {
      id: createdUser.id,
      email: createdUser.email,
      name: createdUser.name,
      roleKey: role.key,
      roleName: role.name,
      permissions: role.permissions,
      allowedColumns: (createdUser.columnOverrides as Record<string, string[]>) ?? {},
      storeIds: [fixture.storeA.id],
      companyIds: [fixture.companyId],
      mustChangePassword: false,
      twoFactorEnabled: false,
    };

    expect(categoryPermissionKey("RENT", "create")).toBe(PERMISSIONS.PAYABLE_RENT_CREATE);
    expect(hasCategoryPermission(clerkAuth, "RENT", "create")).toBe(true);
    expect(hasCategoryPermission(clerkAuth, "ELECTRICITY", "create")).toBe(false);
    expect(canViewColumn(clerkAuth, "payables.rent", "Landlord bank account")).toBe(false);
    expect(canViewColumn(clerkAuth, "payables.rent", "Landlord bank")).toBe(true);

    // Allowed: Rent expense in store A
    const rentPayable = await createPayable(clerkAuth, {
      companyId: fixture.companyId,
      storeId: fixture.storeA.id,
      categoryId: fixture.categories.RENT,
      billingYear: 2026,
      billingMonth: 11,
      dueDate: new Date("2026-11-01T12:00:00.000Z"),
      amountCents: 250_000,
      description: "November 2026 rent",
    });
    expect(rentPayable.id).toBeTruthy();

    // Forbidden: Electricity expense creation
    await expect(
      createPayable(clerkAuth, {
        companyId: fixture.companyId,
        storeId: fixture.storeA.id,
        categoryId: fixture.categories.ELECTRICITY,
        billingYear: 2026,
        billingMonth: 11,
        dueDate: new Date("2026-11-15T12:00:00.000Z"),
        amountCents: 45_000,
        description: "November electric",
      }),
    ).rejects.toMatchObject({ code: "forbidden" });

    // Only sees permitted Rent category in listPayables
    await prisma.payable.create({
      data: {
        companyId: fixture.companyId,
        storeId: fixture.storeA.id,
        categoryId: fixture.categories.ELECTRICITY,
        billingYear: 2026,
        billingMonth: 11,
        dueDate: new Date("2026-11-15T12:00:00.000Z"),
        description: "Hidden electricity",
        originalAmountCents: 30_000,
        totalAmountCents: 30_000,
      },
    });
    const list = await listPayables(clerkAuth, { companyId: fixture.companyId });
    expect(list.rows.map((r) => r.categoryCode)).toEqual(["RENT"]);

    // Updating custom role & blocking delete while in use
    const updatedRole = await updateRole(fixture.users.admin.auth, role.id, {
      name: "Rent & Electric Clerk",
      permissions: [...role.permissions, PERMISSIONS.PAYABLE_ELECTRICITY_VIEW],
    });
    expect(updatedRole.name).toBe("Rent & Electric Clerk");
    await expect(deleteCustomRole(fixture.users.admin.auth, role.id)).rejects.toMatchObject({ code: "role_in_use" });

    // Reassign user and delete custom role cleanly
    await updateManagedUser(fixture.users.admin.auth, fixture.companyId, createdUser.id, {
      roleKey: ROLE_KEYS.ACCOUNTANT,
    });
    await expect(deleteCustomRole(fixture.users.admin.auth, role.id)).resolves.toEqual({ deleted: true });
    const usersData = await listManagedUsers(fixture.users.admin.auth, fixture.companyId);
    expect(usersData.roles.some((r) => r.id === role.id)).toBe(false);
  });

  it("lets linked Employee login manage assigned store cash reports and keeps other stores scoped out", async () => {
    const employeeRole = await prisma.role.create({
      data: {
        key: ROLE_KEYS.EMPLOYEE,
        name: "Employee",
        isSystem: true,
      },
    });
    const empRecord = await prisma.employee.create({
      data: {
        employeeNumber: "EMP-CASH-1",
        name: "Cashier One",
        companyId: fixture.companyId,
        storeId: fixture.storeA.id,
        employmentStartDate: new Date("2026-01-01T12:00:00.000Z"),
        salaryType: "HOURLY",
        hourlyRateCents: 1800,
      },
    });
    const empUser = await createManagedUser(fixture.users.admin.auth, fixture.companyId, {
      name: "Cashier One",
      email: "cashier.one@example.com",
      roleKey: employeeRole.key,
      storeIds: [fixture.storeA.id],
      employeeId: empRecord.id,
      temporaryPassword: "TemporaryPassword123!",
    });
    expect(empUser.employee?.id).toBe(empRecord.id);

    const empAuth = {
      id: empUser.id,
      email: empUser.email,
      name: empUser.name,
      roleKey: ROLE_KEYS.EMPLOYEE,
      roleName: "Employee",
      employeeId: empRecord.id,
      permissions: [PERMISSIONS.CASH_VIEW, PERMISSIONS.CASH_CREATE, PERMISSIONS.EMPLOYEE_SELF],
      storeIds: [fixture.storeA.id],
      companyIds: [fixture.companyId],
      mustChangePassword: false,
      twoFactorEnabled: false,
    };

    expect(hasCashPermission(empAuth, "create")).toBe(true);
    const today = toDateInput(new Date());
    const created = await saveCash(
      { user: empAuth },
      {
        companyId: fixture.companyId,
        storeId: fixture.storeA.id,
        date: today,
        cash: "500.00",
        adnan: "0.00",
        employee: "0.00",
        expense: "0.00",
        counted: "500.00",
        notes: "Daily shift count",
        version: 0,
      },
    );
    expect(created.storeId).toBe(fixture.storeA.id);

    await expect(
      saveCash(
        { user: empAuth },
        {
          companyId: fixture.companyId,
          storeId: fixture.storeB.id,
          date: today,
          cash: "100.00",
          adnan: "0.00",
          employee: "0.00",
          expense: "0.00",
          counted: "100.00",
          version: 0,
        },
      ),
    ).rejects.toMatchObject({ code: "forbidden" });

    const overview = await getCash({ user: empAuth }, fixture.companyId);
    expect(overview.stores.map((s) => s.id)).toEqual([fixture.storeA.id]);
    expect(overview.reports.map((r) => r.storeId)).toEqual([fixture.storeA.id]);
  });

  it("reports matrix distinguishes future upcoming bills from overdue bills and store profile includes multi-store staff", async () => {
    await prisma.payable.create({
      data: {
        companyId: fixture.companyId,
        storeId: fixture.storeA.id,
        categoryId: fixture.categories.RENT,
        billingYear: 2027,
        billingMonth: 1,
        dueDate: new Date("2027-01-15T12:00:00.000Z"),
        description: "Future rent",
        originalAmountCents: 150_000,
        totalAmountCents: 150_000,
        obligationStatus: "UPCOMING",
      },
    });
    const matrix = await getExpenseMatrix(fixture.users.admin.auth, {
      companyId: fixture.companyId,
      year: 2027,
      month: 1,
    });
    const storeARow = matrix.rows.find((r) => r.storeId === fixture.storeA.id)!;
    expect(storeARow.cells.rent.status).toBe("UPCOMING");

    await prisma.employee.create({
      data: {
        employeeNumber: "EMP-MULTI-1",
        name: "Multi Store Worker",
        companyId: fixture.companyId,
        storeId: fixture.storeB.id,
        employmentStartDate: new Date("2026-01-01T12:00:00.000Z"),
        salaryType: "FIXED",
        fixedSalaryCents: 300_000,
        storeAssignments: {
          create: {
            storeId: fixture.storeA.id,
            effectiveFrom: new Date("2026-01-01T12:00:00.000Z"),
          },
        },
      },
    });
    const profileA = await getStoreFinancialProfile(fixture.users.admin.auth, fixture.storeA.id);
    expect(profileA?.store.employees.map((e) => e.name)).toContain("Multi Store Worker");
  });
});
