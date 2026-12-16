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
  it("creates a reusable link, matches the employee name, and encrypts bank updates", async () => {
    const employee = await prisma.employee.create({
      data: {
        employeeNumber: "EMP-LINK-001",
        name: "Norma Martinez",
        firstName: "Norma",
        lastName: "Martinez",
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

    await expect(submitEmployeeProfileLink(link.token, { firstName: "Someone", lastName: "Else" })).rejects.toMatchObject({ code: "name_mismatch" });

    await prisma.employeeDocument.create({
      data: {
        id: "employee-bank-proof",
        employeeId: employee.id,
        type: "BANK_PROOF",
        fileName: "bank-proof.pdf",
        storedPath: "not-read-in-this-test",
        mimeType: "application/pdf",
        sizeBytes: 100,
        sha256: "a".repeat(64),
      },
    });

    const result = await submitEmployeeProfileLink(link.token, {
      firstName: "norma",
      lastName: "martinez",
      email: "norma@example.com",
      phone: "555-0101",
      address: "123 Main Street",
      salaryType: "FIXED",
      paymentMethod: "ACH",
      bankName: "Example Bank",
      bankAccount: "123456789012",
      bankRouting: "021000021",
    });
    expect(result.employee).toMatchObject({ name: "Norma Martinez", email: "norma@example.com", bankAccountLast4: "9012" });

    const saved = await prisma.employee.findUniqueOrThrow({ where: { id: employee.id } });
    expect(saved.bankAccountEncrypted).toBeTruthy();
    expect(saved.bankRoutingEncrypted).toBeTruthy();
    expect(await prisma.auditLog.findFirst({ where: { action: "EMPLOYEE_PROFILE_SUBMITTED", entityId: employee.id } })).toEqual(
      expect.objectContaining({ reason: "Submitted through employee profile link" }),
    );
    expect((await getEmployeeProfileLink(link.token)).employee.id).toBe(employee.id);
    await prisma.employeeProfileLink.updateMany({ where: { employeeId: employee.id }, data: { expiresAt: new Date("2020-01-01") } });
    expect((await getEmployeeProfileLink(link.token)).employee.id).toBe(employee.id);
    const replacements = await Promise.all([
      createEmployeeProfileLink(fixture.users.admin.auth, employee.id),
      createEmployeeProfileLink(fixture.users.admin.auth, employee.id),
    ]);
    const access = await Promise.allSettled(replacements.map(replacement => getEmployeeProfileLink(replacement.token)));
    expect(access.filter(result => result.status === "fulfilled")).toHaveLength(1);
    await expect(getEmployeeProfileLink(link.token)).rejects.toMatchObject({ code: "invalid_link" });
  });
});
