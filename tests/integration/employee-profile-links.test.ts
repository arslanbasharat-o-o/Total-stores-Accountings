import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import {
  createEmployeeProfileLink,
  getEmployeeProfileLink,
  submitEmployeeProfileLink,
} from "@/server/services/employee-profile-links";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";

let fixture: BaseFixture;

beforeEach(async () => {
  await resetDb();
  fixture = await seedBase();
});

describe("employee profile links", () => {
  it("creates a one-time link, matches the employee name, and encrypts bank updates", async () => {
    const employee = await prisma.employee.create({
      data: {
        employeeNumber: "EMP-LINK-001",
        name: "Norma Martinez",
        companyId: fixture.companyId,
        storeId: fixture.storeA.id,
        state: "TX",
        employmentStartDate: new Date("2026-01-15T12:00:00.000Z"),
        salaryType: "FIXED",
        fixedSalaryCents: 350_000,
      },
    });

    const link = await createEmployeeProfileLink(fixture.users.admin.auth, employee.id);
    const preview = await getEmployeeProfileLink(link.token);
    expect(preview.employee).toMatchObject({ name: "Norma Martinez", storeName: "Downtown" });

    await expect(submitEmployeeProfileLink(link.token, { name: "Someone Else" })).rejects.toMatchObject({ code: "name_mismatch" });

    const result = await submitEmployeeProfileLink(link.token, {
      name: "norma martinez",
      email: "norma@example.com",
      salaryType: "FIXED",
      fixedSalaryCents: 375_000,
      paymentMethod: "ACH",
      bankName: "Example Bank",
      bankAccount: "123456789012",
      bankRouting: "021000021",
    });
    expect(result.employee).toMatchObject({ name: "Norma Martinez", email: "norma@example.com", fixedSalaryCents: 375_000, bankAccountLast4: "9012" });

    const saved = await prisma.employee.findUniqueOrThrow({ where: { id: employee.id } });
    expect(saved.bankAccountEncrypted).toBeTruthy();
    expect(saved.bankRoutingEncrypted).toBeTruthy();
    expect(await prisma.auditLog.findFirst({ where: { action: "EMPLOYEE_PROFILE_SUBMITTED", entityId: employee.id } })).toEqual(
      expect.objectContaining({ reason: "Submitted through one-time employee profile link" }),
    );
    await expect(getEmployeeProfileLink(link.token)).rejects.toMatchObject({ code: "invalid_link" });
  });
});
