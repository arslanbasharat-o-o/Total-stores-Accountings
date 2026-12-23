import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { PERMISSIONS } from "@/lib/constants";
import { parseSpreadsheet } from "@/server/import/tabular";
import { approvePayment, recordPayment, updatePayment, verifyCashPayment } from "@/server/services/payments";
import { getPayableDetail, listPayables } from "@/server/services/payablesQuery";
import { createEmployee, updateEmployee } from "@/server/services/masterData";
import {
  confirmSalaryImport,
  createManualSalaries,
  previewSalaryImport,
  SALARY_HEADER_HINTS,
  salaryPreviewForClient,
  suggestSalaryMapping,
  updateManualSalary,
} from "@/server/services/salary";
import { listSalaryRecords } from "@/server/services/salaryQuery";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";

const HEADERS = ["Employee Name", "Store Code", "Net Salary Payable", "Due Date"];
const MAPPING = { employeeName: 0, storeCode: 1, net: 2, dueDate: 3 };

let fixture: BaseFixture;
let adminAuth: BaseFixture["users"]["admin"]["auth"];

beforeEach(async () => {
  await resetDb();
  fixture = await seedBase();
  adminAuth = fixture.users.admin.auth;
});

async function seedEmployee() {
  return prisma.employee.create({
    data: {
      employeeNumber: "EMP-001",
      name: "Alice Doe",
      storeId: fixture.storeA.id,
      employmentStartDate: new Date(2024, 0, 1),
      salaryType: "FIXED",
      fixedSalaryCents: 350_000,
    },
  });
}

async function runImport(rows: unknown[][], fileHash: string, fileName = "salaries.csv") {
  const preview = await previewSalaryImport(adminAuth, {
    companyId: fixture.companyId,
    periodYear: 2026,
    periodMonth: 11,
    headers: HEADERS,
    rows,
    mapping: MAPPING,
  });
  const result = await confirmSalaryImport(adminAuth, {
    companyId: fixture.companyId,
    periodYear: 2026,
    periodMonth: 11,
    fileName,
    storedPath: null,
    fileHash,
    headers: HEADERS,
    rows,
    mapping: MAPPING,
    preview,
  });
  return { preview, result };
}

async function waitForPayableLockWaiters(lockKey: string, expected: number) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const [row] = await prisma.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count
      FROM pg_locks
      WHERE locktype = 'advisory' AND NOT granted AND objsubid = 1
        AND classid = ((hashtext(${lockKey})::bigint >> 32) & 4294967295)::oid
        AND objid = (hashtext(${lockKey})::bigint & 4294967295)::oid
    `;
    if (row.count >= expected) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for ${expected} advisory lock waiter(s)`);
}

describe("Salary import — column mapping", () => {
  it("recognises the standard template headers", () => {
    const mapping = suggestSalaryMapping(HEADERS);
    expect(mapping.employeeName).toBe(0);
    expect(mapping.storeCode).toBe(1);
    expect(mapping.net).toBe(2);
    expect(mapping.dueDate).toBe(3);
  });

  it("maps the store payroll headers used in the supplied workbooks", () => {
    const mapping = suggestSalaryMapping([
      "EMP NAME", "Store", "Hours Worked", "Hour Pay", "Commission", "Add Bonus", "Chargeback", "Total Pay",
    ]);
    expect(mapping).toMatchObject({
      employeeName: 0,
      storeCode: 1,
      workingHours: 2,
      regular: 3,
      commission: 4,
      bonus: 5,
      chargeback: 6,
      net: 7,
    });
  });
});

describe("Salary import — creates salary obligations", () => {
  it("matches by employee and store names and keeps internal numbers out of the client preview", async () => {
    const alice = await seedEmployee();
    await prisma.employee.create({
      data: {
        employeeNumber: "EMP-002",
        name: "Bob Smith",
        storeId: fixture.storeA.id,
        employmentStartDate: new Date(2024, 0, 1),
        salaryType: "FIXED",
        fixedSalaryCents: 300_000,
      },
    });
    const headers = [...HEADERS, "Employee ID"];
    const preview = await previewSalaryImport(adminAuth, {
      companyId: fixture.companyId,
      periodYear: 2026,
      periodMonth: 11,
      headers,
      rows: [["Alice Doe", "STORE-001", "3,500.00", "2026-11-30", "EMP-002"]],
      mapping: { ...MAPPING, employeeId: 4 },
    });
    const clientPreview = salaryPreviewForClient(preview);

    expect(preview.rows[0].employeeDbId).toBe(alice.id);
    expect(clientPreview.rows[0]).toMatchObject({ employeeName: "Alice Doe", storeName: "Downtown" });
    expect(clientPreview.rows[0]).not.toHaveProperty("employeeDbId");
    expect(clientPreview.rows[0]).not.toHaveProperty("employeeNumber");
    expect(clientPreview.rows[0]).not.toHaveProperty("storeCode");
    expect(JSON.stringify(clientPreview)).not.toContain("EMP-001");
    expect(JSON.stringify(clientPreview)).not.toContain("STORE-001");
  });

  it("creates a salary record and a linked payable, never marking it paid", async () => {
    await seedEmployee();
    const { preview, result } = await runImport([["Alice Doe", "STORE-001", "3,500.00", "2026-11-30"]], "hash-1");

    expect(preview.validCount).toBe(1);
    expect(preview.errorCount).toBe(0);
    expect(result.created).toBe(1);

    const record = await prisma.salaryRecord.findFirstOrThrow({
      where: { periodYear: 2026, periodMonth: 11 },
      include: { payable: true },
    });
    expect(record.netSalaryCents).toBe(350_000);
    expect(record.status).toBe("PENDING");
    expect(record.payable).not.toBeNull();
    expect(record.payable?.source).toBe("SALARY");
    expect(record.payable?.totalAmountCents).toBe(350_000);
    expect(record.payable?.paidCents).toBe(0);
    expect(record.payable?.paymentStatus).toBe("UNPAID");
    expect(record.payable?.bankStatus).toBe("UNRECONCILED");
  });

  it("calculates hourly pay from decimal hours and the saved hourly rate", async () => {
    await prisma.employee.create({
      data: {
        employeeNumber: "EMP-HOURLY-001",
        name: "Hourly Worker",
        storeId: fixture.storeA.id,
        employmentStartDate: new Date(2024, 0, 1),
        salaryType: "HOURLY",
        hourlyRateCents: 2_500,
      },
    });
    const headers = ["Employee Name", "Store Code", "Working Hours", "Overtime", "Bonus", "Deductions"];
    const mapping = { employeeName: 0, storeCode: 1, workingHours: 2, overtime: 3, bonus: 4, deductions: 5 };
    const rows = [["Hourly Worker", "STORE-001", "160.5", "100", "50", "25"]];
    const preview = await previewSalaryImport(adminAuth, {
      companyId: fixture.companyId,
      periodYear: 2026,
      periodMonth: 11,
      headers,
      rows,
      mapping,
    });

    expect(preview.rows[0].netSalaryCents).toBe(413_750);
    expect(preview.rows[0].warnings[0]).toContain("160.5 hours");

    const result = await confirmSalaryImport(adminAuth, {
      companyId: fixture.companyId,
      periodYear: 2026,
      periodMonth: 11,
      fileName: "hourly.csv",
      storedPath: null,
      fileHash: "hourly-hash",
      headers,
      rows,
      mapping,
      preview,
    });
    expect(result.created).toBe(1);
    const record = await prisma.salaryRecord.findFirstOrThrow({ include: { payable: true } });
    expect(record.workingHours).toBe(161);
    expect(record.workingHoursHundredths).toBe(16_050);
    expect((await listSalaryRecords(adminAuth, { companyId: fixture.companyId }))[0].workingHours).toBe(160.5);
    expect(record.regularCents).toBe(401_250);
    expect(record.netSalaryCents).toBe(413_750);
    expect(record.payable?.totalAmountCents).toBe(413_750);
  });

  it("imports workbook pay components and removes bank identifiers from stored rows", async () => {
    await prisma.employee.create({
      data: {
        employeeNumber: "EMP-WORKBOOK-001",
        name: "Payroll Worker",
        storeId: fixture.storeA.id,
        employmentStartDate: new Date(2024, 0, 1),
        salaryType: "HOURLY",
        hourlyRateCents: 2_500,
      },
    });
    const headers = ["EMP NAME", "Store", "Hours Worked", "Hour Pay", "Commission", "Add Bonus", "Chargeback", "Total Pay", "SSN", "Bank Account Number"];
    const rows = [["Payroll Worker", "STORE-001", 160.5, 4012.5, 100, 50, -25, 4137.5, "123-45-6789", "000123456789"]];
    const mapping = suggestSalaryMapping(headers);
    const preview = await previewSalaryImport(adminAuth, {
      companyId: fixture.companyId,
      periodYear: 2026,
      periodMonth: 11,
      headers,
      rows,
      mapping,
    });
    expect(preview.rows[0].netSalaryCents).toBe(413_750);
    expect(preview.rows[0].commissionCents).toBe(10_000);
    expect(preview.rows[0].chargebackCents).toBe(2_500);
    expect(preview.rows[0].raw.slice(-2)).toEqual(["", ""]);

    await confirmSalaryImport(adminAuth, {
      companyId: fixture.companyId,
      periodYear: 2026,
      periodMonth: 11,
      fileName: "payroll.xlsx",
      storedPath: null,
      fileHash: "workbook-payroll-hash",
      headers,
      rows,
      mapping,
      preview,
    });
    const record = await prisma.salaryRecord.findFirstOrThrow();
    expect(record.commissionCents).toBe(10_000);
    expect(record.chargebackCents).toBe(2_500);
    expect(record.netSalaryCents).toBe(413_750);
    const storedRow = await prisma.salaryImportRow.findFirstOrThrow();
    expect(JSON.stringify(storedRow.raw)).not.toContain("123-45-6789");
    expect(JSON.stringify(storedRow.raw)).not.toContain("000123456789");
  });

  it("requires hours and a saved hourly rate when an hourly net amount is omitted", async () => {
    await prisma.employee.create({
      data: {
        employeeNumber: "EMP-HOURLY-002",
        name: "Hourly Worker",
        storeId: fixture.storeA.id,
        employmentStartDate: new Date(2024, 0, 1),
        salaryType: "HOURLY",
        hourlyRateCents: null,
      },
    });
    const preview = await previewSalaryImport(adminAuth, {
      companyId: fixture.companyId,
      periodYear: 2026,
      periodMonth: 11,
      headers: ["Employee Name", "Store Code", "Working Hours"],
      rows: [["Hourly Worker", "STORE-001", 160]],
      mapping: { employeeName: 0, storeCode: 1, workingHours: 2 },
    });

    expect(preview.errorCount).toBe(1);
    expect(preview.rows[0].errors).toContain("This employee needs a valid hourly rate before salary can be calculated");
  });

  it("rejects the exact same file a second time", async () => {
    await seedEmployee();
    await runImport([["Alice Doe", "STORE-001", "3,500.00", "2026-11-30"]], "hash-same");
    const { result } = await runImport([["Alice Doe", "STORE-001", "3,500.00", "2026-11-30"]], "hash-same");

    expect(result.duplicateFile).toBe(true);
    expect(result.created).toBe(0);
    expect(await prisma.salaryRecord.count()).toBe(1);
    expect(await prisma.payable.count()).toBe(1);
  });

  it("updates the existing unpaid obligation when a corrected sheet is imported", async () => {
    await seedEmployee();
    await runImport([["Alice Doe", "STORE-001", "3,500.00", "2026-11-30"]], "hash-a");
    const { result } = await runImport([["Alice Doe", "STORE-001", "3,800.00", "2026-11-30"]], "hash-b");

    expect(result.created).toBe(0);
    expect(result.updated).toBe(1);
    expect(await prisma.salaryRecord.count()).toBe(1);
    expect(await prisma.payable.count()).toBe(1);

    const payable = await prisma.payable.findFirstOrThrow();
    expect(payable.totalAmountCents).toBe(380_000);
    expect(payable.paidCents).toBe(0);
  });

  it("reports invalid rows without creating obligations", async () => {
    await seedEmployee();
    const preview = await previewSalaryImport(adminAuth, {
      companyId: fixture.companyId,
      periodYear: 2026,
      periodMonth: 11,
      headers: HEADERS,
      rows: [
        ["Nobody Here", "STORE-001", "1,000.00", "2026-11-30"],
        ["Alice Doe", "STORE-999", "2,000.00", "2026-11-30"],
      ],
      mapping: MAPPING,
    });
    expect(preview.errorCount).toBe(2);
    expect(await prisma.salaryRecord.count()).toBe(0);

    // Confirming a file with no valid rows is rejected outright.
    await expect(
      confirmSalaryImport(adminAuth, {
        companyId: fixture.companyId,
        periodYear: 2026,
        periodMonth: 11,
        fileName: "invalid.csv",
        storedPath: null,
        fileHash: "hash-errors",
        headers: HEADERS,
        rows: [
          ["Nobody Here", "STORE-001", "1,000.00", "2026-11-30"],
          ["Alice Doe", "STORE-999", "2,000.00", "2026-11-30"],
        ],
        mapping: MAPPING,
        preview,
      }),
    ).rejects.toMatchObject({ code: "no_valid_rows" });
  });

  it("enhances and imports the 5-row November address-based payroll CSV cleanly", async () => {
    const csv = [
      "Employee Name,Store Name,Salary Month,Salary Year,Working Hours (Optional),Regular Salary (Optional),Overtime (Optional),Bonus (Optional),Commission (Optional),Chargeback (Optional),Deductions (Optional),Net Salary Payable,Due Date,Notes",
      'Karla Nunez,"4 De colores, Los Lunas, NM, 87031",November,2026,83.69,15.5,,,,,,1297,2026-12-04,Bi Weekly salary',
      'Rogelio Macias,"41 San cruz rd, Los Lunas, NM, 87031",November,2026,86.67,15.5,,,,,,1343,2026-12-04,Bi Weekly salary',
      "mayra aguero,2516 mares rd sw albuquerque nm 87105,November,2026,84.9,14,,,,,,1189,2026-12-04,Bi Weekly salary",
      "JOSE VASQUEZ,11027 manganite ct nw,November,2026,73.78,14.5,,,,,,1070,2026-12-04,Bi Weekly salary",
      "ISSAC SANCHEZ,10408 sandy creek road sw abq NM 87121,November,2026,91.32,13.5,,,,,,1233,2026-12-04,Bi Weekly salary",
    ].join("\n");

    const table = await parseSpreadsheet(Buffer.from(csv, "utf8"), "november-salaries.csv", SALARY_HEADER_HINTS);
    const mapping = suggestSalaryMapping(table.headers);
    const preview = await previewSalaryImport(adminAuth, {
      companyId: fixture.companyId,
      periodYear: 2026,
      periodMonth: 12,
      headers: table.headers,
      rows: table.rows,
      mapping,
    }, { enhance: true });

    expect(preview.errorCount).toBe(0);
    expect(preview.validCount).toBe(5);
    expect(preview.periodYear).toBe(2026);
    expect(preview.periodMonth).toBe(11);
    expect(preview.rows.map((r) => r.employeeName)).toEqual([
      "Karla Nunez",
      "Rogelio Macias",
      "Mayra Aguero",
      "Jose Vasquez",
      "Issac Sanchez",
    ]);
    expect(preview.rows[0].regularCents).toBe(129_700);
    expect(preview.rows[0].inferredHourlyRateCents).toBe(1_550);

    const result = await confirmSalaryImport(adminAuth, {
      companyId: fixture.companyId,
      periodYear: preview.periodYear,
      periodMonth: preview.periodMonth,
      fileName: "november-salaries.csv",
      storedPath: null,
      fileHash: createHash("sha256").update(csv).digest("hex"),
      headers: table.headers,
      rows: table.rows,
      mapping,
      preview,
    }, { enhance: true });

    expect(result).toMatchObject({ duplicateFile: false, created: 5, updated: 0, adjusted: 0, skipped: 0 });
    expect(await prisma.salaryRecord.count({ where: { periodYear: 2026, periodMonth: 11 } })).toBe(5);
    expect(await prisma.payable.count({ where: { companyId: fixture.companyId, source: "SALARY", billingYear: 2026, billingMonth: 11 } })).toBe(5);

    const abqStore = await prisma.store.findFirstOrThrow({
      where: { companyId: fixture.companyId, postalCode: "87121" },
    });
    expect(abqStore).toMatchObject({
      addressLine1: "10408 sandy creek road sw",
      city: "Albuquerque",
      state: "NM",
      postalCode: "87121",
    });

    const mayra = await prisma.employee.findFirstOrThrow({ where: { name: "Mayra Aguero" } });
    expect(mayra).toMatchObject({ salaryType: "HOURLY", hourlyRateCents: 1_400 });
  });

  it("creates individual and bulk manual salaries, edits unpaid records, and blocks duplicates", async () => {
    const fixedEmp = await seedEmployee();
    const hourlyEmp = await prisma.employee.create({
      data: {
        employeeNumber: "EMP-002",
        name: "Ben Cruz",
        storeId: fixture.storeA.id,
        employmentStartDate: new Date(2024, 0, 1),
        salaryType: "HOURLY",
        hourlyRateCents: 2_000,
      },
    });

    const created = await createManualSalaries(adminAuth, {
      companyId: fixture.companyId,
      items: [
        { employeeId: fixedEmp.id, storeId: fixture.storeA.id, periodYear: 2026, periodMonth: 12, bonusCents: 25_000 },
        { employeeId: hourlyEmp.id, storeId: fixture.storeA.id, periodYear: 2026, periodMonth: 12, workingHours: 40, notes: "Manual week" },
      ],
    });
    expect(created.created).toBe(2);
    expect(created.records[0].netSalaryCents).toBe(200_000);
    expect(created.records[1].netSalaryCents).toBe(80_000);

    const list = await listSalaryRecords(adminAuth, { companyId: fixture.companyId, year: 2026, month: 12, periodIndex: 1 });
    expect(list).toHaveLength(2);
    expect(list[0].payable?.totalAmountCents).toBeGreaterThan(0);

    await expect(
      createManualSalaries(adminAuth, {
        companyId: fixture.companyId,
        items: [{ employeeId: fixedEmp.id, storeId: fixture.storeA.id, periodYear: 2026, periodMonth: 12, netSalaryCents: 350_000 }],
      }),
    ).rejects.toMatchObject({ code: "duplicate_salary" });

    const updated = await updateManualSalary(adminAuth, created.records[1].id, {
      workingHours: 45,
      notes: "Adjusted manually",
    });
    expect(updated.netSalaryCents).toBe(90_000);
    const updatedPayable = await prisma.payable.findUniqueOrThrow({ where: { id: created.records[1].payableId } });
    expect(updatedPayable.totalAmountCents).toBe(90_000);

    const zeroed = await updateManualSalary(adminAuth, created.records[1].id, {
      regularCents: 0,
      overtimeCents: 0,
      bonusCents: 0,
      commissionCents: 0,
      chargebackCents: 0,
      deductionsCents: 0,
    });
    expect(zeroed.netSalaryCents).toBe(0);
    expect(await prisma.payable.findUniqueOrThrow({ where: { id: created.records[1].payableId } })).toMatchObject({
      totalAmountCents: 0,
      hasAmount: true,
    });

    const zeroEmployee = await prisma.employee.create({
      data: {
        employeeNumber: "EMP-ZERO",
        name: "Zero Pay Employee",
        storeId: fixture.storeA.id,
        employmentStartDate: new Date(2024, 0, 1),
        salaryType: "FIXED",
        fixedSalaryCents: 350_000,
      },
    });
    const zeroRecord = await createManualSalaries(adminAuth, {
      companyId: fixture.companyId,
      items: [{
        employeeId: zeroEmployee.id,
        storeId: fixture.storeA.id,
        periodYear: 2026,
        periodMonth: 12,
        regularCents: 0,
      }],
    });
    expect(zeroRecord.records[0].netSalaryCents).toBe(0);
  });

  it("shows active employees for a new month and creates the row on first entry", async () => {
    const employee = await seedEmployee();
    await prisma.employeeStoreAssignment.create({
      data: {
        employeeId: employee.id,
        storeId: fixture.storeB.id,
        effectiveFrom: new Date("2026-01-01"),
        allocationPercent: 100,
      },
    });

    const draftRows = await listSalaryRecords(adminAuth, {
      companyId: fixture.companyId,
      year: 2027,
      month: 1,
    });
    expect(await listSalaryRecords(adminAuth, { companyId: fixture.companyId, year: 2027, month: 1, status: "UNPAID" })).toHaveLength(0);
    expect(draftRows).toHaveLength(2);
    expect(draftRows.every((row) => row.isDraft && row.netSalaryCents === 0 && row.storeId === fixture.storeA.id)).toBe(true);
    expect(draftRows.map((row) => row.periodIndex).sort()).toEqual([1, 2]);
    expect(draftRows[0].employee.assignedStores?.map((s) => s.id).sort()).toEqual([fixture.storeA.id, fixture.storeB.id].sort());

    const storeBDrafts = await listSalaryRecords(adminAuth, {
      companyId: fixture.companyId,
      year: 2027,
      month: 1,
      periodIndex: 1,
      storeId: fixture.storeB.id,
    });
    expect(storeBDrafts).toHaveLength(1);
    expect(storeBDrafts[0].storeId).toBe(fixture.storeB.id);

    const created = await createManualSalaries(adminAuth, {
      companyId: fixture.companyId,
      items: [{ employeeId: employee.id, storeId: fixture.storeA.id, periodYear: 2027, periodMonth: 1, periodIndex: 1, bonusCents: 10_000 }],
    });
    expect(created.records[0].netSalaryCents).toBe(185_000);

    const afterEntry = await listSalaryRecords(adminAuth, { companyId: fixture.companyId, year: 2027, month: 1, periodIndex: 1 });
    expect(afterEntry).toHaveLength(1);
    expect(afterEntry[0]).toMatchObject({ isDraft: false, storeId: fixture.storeA.id, netSalaryCents: 185_000 });
  });

  it("keeps salary drafts for a store through its closing month only", async () => {
    const employee = await seedEmployee();
    await prisma.store.updateMany({
      where: { id: { in: [fixture.storeA.id, fixture.storeB.id] } },
      data: { openingDate: new Date(2020, 0, 1, 12) },
    });
    await prisma.employeeStoreAssignment.create({
      data: {
        employeeId: employee.id,
        storeId: fixture.storeB.id,
        effectiveFrom: new Date(2027, 0, 1, 12),
        allocationPercent: 100,
      },
    });
    await prisma.store.update({
      where: { id: fixture.storeA.id },
      data: { status: "CLOSED", closingDate: new Date(2026, 11, 15, 12) },
    });

    const [closingMonth, nextMonth] = await Promise.all([
      listSalaryRecords(adminAuth, { companyId: fixture.companyId, year: 2026, month: 12, periodIndex: 1 }),
      listSalaryRecords(adminAuth, { companyId: fixture.companyId, year: 2027, month: 1, periodIndex: 1 }),
    ]);

    expect(closingMonth.map((row) => row.storeId)).toEqual([fixture.storeA.id]);
    expect(nextMonth.map((row) => row.storeId)).toEqual([fixture.storeB.id]);
  });

  it("recalculates net pay and records an adjustment when a paid salary changes", async () => {
    const employee = await seedEmployee();
    const created = await createManualSalaries(adminAuth, {
      companyId: fixture.companyId,
      items: [{ employeeId: employee.id, storeId: fixture.storeA.id, periodYear: 2026, periodMonth: 12 }],
    });
    await recordPayment(adminAuth, {
      payableIds: [created.records[0].payableId],
      amountCents: created.records[0].netSalaryCents,
      paymentDate: new Date("2026-12-20"),
      method: "ACH",
      bankAccountId: fixture.bankAccountId,
    });

    const updated = await updateManualSalary(adminAuth, created.records[0].id, { bonusCents: 50_000 });
    expect(updated.netSalaryCents).toBe(225_000);
    const payable = await prisma.payable.findUniqueOrThrow({
      where: { id: created.records[0].payableId },
      include: { adjustments: true },
    });
    expect(payable).toMatchObject({ totalAmountCents: 225_000, paidCents: 175_000, adjustmentCents: 50_000 });
    expect(payable.adjustments).toHaveLength(1);
  });

  it("queues an amount edit behind a salary payment and records an adjustment", async () => {
    const employee = await seedEmployee();
    const created = await createManualSalaries(adminAuth, {
      companyId: fixture.companyId,
      items: [{ employeeId: employee.id, storeId: fixture.storeA.id, periodYear: 2026, periodMonth: 12 }],
    });
    const salary = created.records[0];
    const lockKey = `payment-payable:${salary.payableId}`;

    let releaseBlocker!: () => void;
    let signalLocked!: () => void;
    const blockerReleased = new Promise<void>((resolve) => { releaseBlocker = resolve; });
    const blockerLocked = new Promise<void>((resolve) => { signalLocked = resolve; });
    const blocker = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})) IS NOT NULL AS locked`;
      signalLocked();
      await blockerReleased;
    }, { timeout: 15_000 });
    await blockerLocked;

    const payment = recordPayment(adminAuth, {
      payableIds: [salary.payableId],
      amountCents: salary.netSalaryCents,
      paymentDate: new Date(2026, 11, 10),
      method: "ACH",
      bankAccountId: fixture.bankAccountId,
    });
    let edit: Promise<unknown> | undefined;
    let lockError: unknown;
    try {
      await waitForPayableLockWaiters(lockKey, 1);
      edit = updateManualSalary(adminAuth, salary.id, { netSalaryCents: salary.netSalaryCents - 50_000 });
      await waitForPayableLockWaiters(lockKey, 2);
    } catch (error) {
      lockError = error;
    } finally {
      releaseBlocker();
    }

    const [paymentResult, editResult] = await Promise.allSettled([payment, edit ?? Promise.resolve(undefined)]);
    await blocker;
    if (lockError) throw lockError;

    expect(paymentResult.status).toBe("fulfilled");
    expect(editResult.status).toBe("fulfilled");
    const [savedSalary, savedBill] = await Promise.all([
      prisma.salaryRecord.findUniqueOrThrow({ where: { id: salary.id } }),
      prisma.payable.findUniqueOrThrow({ where: { id: salary.payableId } }),
    ]);
    expect(savedSalary.netSalaryCents).toBe(salary.netSalaryCents - 50_000);
    expect(savedBill).toMatchObject({ totalAmountCents: salary.netSalaryCents - 50_000, paidCents: salary.netSalaryCents, adjustmentCents: -50_000 });
  }, 15_000);

  it("does not double-deduct approved chargebacks when an employee has multiple stores in one term", async () => {
    const employee = await seedEmployee();
    await prisma.employeeStoreAssignment.create({
      data: {
        employeeId: employee.id,
        storeId: fixture.storeB.id,
        effectiveFrom: new Date("2026-01-01"),
        allocationPercent: 100,
      },
    });
    await prisma.employeeChargeback.create({
      data: {
        companyId: fixture.companyId,
        employeeId: employee.id,
        amountCents: 20_000,
        chargebackDate: new Date("2026-12-05"),
        deductionYear: 2026,
        deductionMonth: 12,
        reason: "Drawer shortage",
        status: "APPROVED",
      },
    });

    const first = await createManualSalaries(adminAuth, {
      companyId: fixture.companyId,
      items: [{ employeeId: employee.id, storeId: fixture.storeA.id, periodYear: 2026, periodMonth: 12, periodIndex: 1 }],
    });
    const second = await createManualSalaries(adminAuth, {
      companyId: fixture.companyId,
      items: [{ employeeId: employee.id, storeId: fixture.storeB.id, periodYear: 2026, periodMonth: 12, periodIndex: 1 }],
    });

    expect(first.records[0].netSalaryCents).toBe(165_000); // 175_000 - 10_000 half-month chargeback
    expect(second.records[0].netSalaryCents).toBe(175_000); // chargeback already applied for this term
  });

  it("keeps one unassigned draft row per period for state-only employees without multiplying across stores", async () => {
    await prisma.store.updateMany({
      where: { id: { in: [fixture.storeA.id, fixture.storeB.id] } },
      data: { state: "AZ" },
    });
    const unassigned = await prisma.employee.create({
      data: {
        employeeNumber: "EMP-UNASSIGNED-1",
        name: "State Employee",
        companyId: fixture.companyId,
        state: "AZ",
        storeId: null,
        employmentStartDate: new Date(2024, 0, 1),
        salaryType: "FIXED",
        fixedSalaryCents: 200_000,
      },
    });

    const drafts = await listSalaryRecords(adminAuth, {
      companyId: fixture.companyId,
      year: 2027,
      month: 2,
    });

    const empDrafts = drafts.filter((row) => row.employeeId === unassigned.id);
    expect(empDrafts).toHaveLength(2);
    expect(empDrafts.map((row) => row.periodIndex).sort()).toEqual([1, 2]);
    expect(empDrafts.every((row) => row.isDraft && row.storeId === "" && row.store === null)).toBe(true);
  });

  it("stores primary and secondary employee payment methods while rejecting duplicates", async () => {
    const created = await createEmployee(adminAuth, {
      companyId: fixture.companyId,
      employeeNumber: "EMP-DUAL-1",
      name: "Dual Method Employee",
      storeId: fixture.storeA.id,
      employmentStartDate: new Date(2025, 0, 1),
      salaryType: "HOURLY",
      hourlyRateCents: 10_000,
      paymentMethod: "ZELLE",
      secondaryPaymentMethod: "CASH",
    });

    const createdRecord = await prisma.employee.findUniqueOrThrow({ where: { id: created.id } });
    expect(createdRecord.paymentMethod).toBe("ZELLE");
    expect(createdRecord.secondaryPaymentMethod).toBe("CASH");

    await expect(
      updateEmployee(adminAuth, created.id, {
        paymentMethod: "ZELLE",
        secondaryPaymentMethod: "ZELLE",
      }),
    ).rejects.toThrow("Primary and secondary payment methods must be different");
  });

  it("creates, updates, and pays split Cash + Bank/Zelle salary obligations separately", async () => {
    const employee = await prisma.employee.create({
      data: {
        employeeNumber: "EMP-SPLIT-1",
        name: "Split Worker",
        companyId: fixture.companyId,
        storeId: fixture.storeA.id,
        employmentStartDate: new Date(2024, 0, 1),
        salaryType: "HOURLY",
        hourlyRateCents: 10_000,
        paymentMethod: "ZELLE",
        secondaryPaymentMethod: "CASH",
      },
    });

    const created = await createManualSalaries(adminAuth, {
      companyId: fixture.companyId,
      items: [{
        employeeId: employee.id,
        storeId: fixture.storeA.id,
        periodYear: 2026,
        periodMonth: 12,
        periodIndex: 1,
        workingHours: 15,
        netSalaryCents: 200_000,
        cashSplitCents: 100_000,
        bankSplitCents: 100_000,
        bankSplitMethod: "ZELLE",
      }],
    });

    const salaryId = created.records[0].id;
    let listed = await listSalaryRecords(adminAuth, { companyId: fixture.companyId, year: 2026, month: 12, periodIndex: 1 });
    let row = listed.find((r) => r.id === salaryId)!;
    expect(row.cashSplitCents).toBe(100_000);
    expect(row.bankSplitCents).toBe(100_000);
    expect(row.bankSplitMethod).toBe("ZELLE");
    expect(row.payables).toHaveLength(2);
    expect(row.payables.map((p) => [p.preferredMethod, p.totalAmountCents])).toEqual([
      ["CASH", 100_000],
      ["ZELLE", 100_000],
    ]);

    await updateManualSalary(adminAuth, salaryId, {
      netSalaryCents: 200_000,
      cashSplitCents: 80_000,
      bankSplitCents: 120_000,
      bankSplitMethod: "ACH",
    });

    listed = await listSalaryRecords(adminAuth, { companyId: fixture.companyId, year: 2026, month: 12, periodIndex: 1 });
    row = listed.find((r) => r.id === salaryId)!;
    expect(row.payables.map((p) => [p.preferredMethod, p.totalAmountCents])).toEqual([
      ["CASH", 80_000],
      ["ACH", 120_000],
    ]);

    const cashPayable = row.payables.find((p) => p.preferredMethod === "CASH")!;
    const bankPayable = row.payables.find((p) => p.preferredMethod === "ACH")!;

    const cashPayment = await recordPayment(adminAuth, {
      payableIds: [cashPayable.id],
      paymentDate: new Date(2026, 11, 16),
      method: "CASH",
      allocations: [{ payableId: cashPayable.id, amountCents: 80_000 }],
    });
    await approvePayment(adminAuth, cashPayment.id);

    const afterCash = await prisma.salaryRecord.findUniqueOrThrow({ where: { id: salaryId } });
    expect(afterCash.status).toBe("PENDING");

    await expect(
      updateManualSalary(adminAuth, salaryId, {
        cashSplitCents: 100_000,
        bankSplitCents: 100_000,
        bankSplitMethod: "ACH",
      }),
    ).rejects.toThrow("Paid or bank-confirmed salary splits cannot be changed");

    const bankPayment = await recordPayment(adminAuth, {
      payableIds: [bankPayable.id],
      paymentDate: new Date(2026, 11, 16),
      method: "ACH",
      bankAccountId: fixture.bankAccountId,
      allocations: [{ payableId: bankPayable.id, amountCents: 120_000 }],
    });
    await approvePayment(adminAuth, bankPayment.id);

    const afterBoth = await prisma.salaryRecord.findUniqueOrThrow({ where: { id: salaryId } });
    expect(afterBoth.status).toBe("PAID");

    const paidOnly = await listSalaryRecords(adminAuth, { companyId: fixture.companyId, year: 2026, month: 12, periodIndex: 1, status: "PAID" });
    expect(paidOnly.some((r) => r.id === salaryId)).toBe(true);
  });

  it("sets and updates paymentMethod on unpaid salaries for salary-entry users and blocks changes once paid", async () => {
    const employee = await prisma.employee.create({
      data: {
        employeeNumber: "EMP-METHOD-1",
        name: "Gari Test",
        companyId: fixture.companyId,
        storeId: fixture.storeA.id,
        employmentStartDate: new Date(2024, 0, 1),
        salaryType: "HOURLY",
        hourlyRateCents: 1350,
        paymentMethod: "ACH",
      },
    });
    const salaryPayerAuth = {
      ...fixture.users.accountant.auth,
      permissions: [
        PERMISSIONS.SALARY_VIEW,
        PERMISSIONS.SALARY_CREATE,
        PERMISSIONS.SALARY_EDIT,
        PERMISSIONS.PAYMENT_CREATE,
      ],
    };

    const created = await createManualSalaries(salaryPayerAuth, {
      companyId: fixture.companyId,
      items: [{
        employeeId: employee.id,
        storeId: fixture.storeA.id,
        periodYear: 2026,
        periodMonth: 12,
        periodIndex: 1,
        workingHours: 100,
        netSalaryCents: 100_000,
        paymentMethod: "CASH",
      }],
    });
    const salaryId = created.records[0].id;
    let listed = await listSalaryRecords(salaryPayerAuth, {
      companyId: fixture.companyId,
      year: 2026,
      month: 12,
      periodIndex: 1,
    });
    let row = listed.find((r) => r.id === salaryId)!;
    expect(row.payable?.preferredMethod).toBe("CASH");

    await updateManualSalary(salaryPayerAuth, salaryId, {
      paymentMethod: "ACH",
    });
    listed = await listSalaryRecords(salaryPayerAuth, {
      companyId: fixture.companyId,
      year: 2026,
      month: 12,
      periodIndex: 1,
    });
    row = listed.find((r) => r.id === salaryId)!;
    expect(row.payable?.preferredMethod).toBe("ACH");

    const payment = await recordPayment(salaryPayerAuth, {
      payableIds: [row.payable!.id],
      paymentDate: new Date(2026, 11, 16),
      method: "CASH",
      allocations: [{ payableId: row.payable!.id, amountCents: 100_000 }],
    });
    await approvePayment(adminAuth, payment.id);

    listed = await listSalaryRecords(salaryPayerAuth, {
      companyId: fixture.companyId,
      year: 2026,
      month: 12,
      periodIndex: 1,
    });
    row = listed.find((r) => r.id === salaryId)!;
    expect(row.payable?.recordedMethods).toEqual(["CASH"]);

    await expect(
      updateManualSalary(salaryPayerAuth, salaryId, {
        paymentMethod: "CASH",
      }),
    ).rejects.toThrow("Paid or bank-confirmed salary payment methods cannot be changed");
  });

  it("allows salary payments to use any authorized company bank account", async () => {
    const employee = await seedEmployee();
    const created = await createManualSalaries(adminAuth, {
      companyId: fixture.companyId,
      items: [{
        employeeId: employee.id,
        storeId: fixture.storeA.id,
        periodYear: 2026,
        periodMonth: 12,
        periodIndex: 1,
        netSalaryCents: 100_000,
        paymentMethod: "ACH",
      }],
    });
    const salary = (await listSalaryRecords(adminAuth, {
      companyId: fixture.companyId,
      year: 2026,
      month: 12,
      periodIndex: 1,
    })).find((row) => row.id === created.records[0].id)!;
    const payableId = salary.payable!.id;
    const storeBAccount = await prisma.bankAccount.create({
      data: {
        companyId: fixture.companyId,
        storeId: fixture.storeB.id,
        institution: "Second Test Bank",
        nickname: "Store B Operating",
        type: "CHECKING",
        maskedNumber: "••••7373",
        last4: "7373",
      },
    });

    const payment = await recordPayment(adminAuth, {
      payableIds: [payableId],
      paymentDate: new Date(2026, 11, 16),
      method: "ACH",
      bankAccountId: storeBAccount.id,
      allocations: [{ payableId, amountCents: 100_000 }],
    });
    expect(payment.bankAccountId).toBe(storeBAccount.id);

    await updatePayment(adminAuth, payment.id, { bankAccountId: fixture.bankAccountId });
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).bankAccountId)
      .toBe(fixture.bankAccountId);
  });

  it("shows cash salaries as recorded until cash evidence is verified", async () => {
    const employee = await seedEmployee();
    const created = await createManualSalaries(adminAuth, {
      companyId: fixture.companyId,
      items: [{
        employeeId: employee.id,
        storeId: fixture.storeA.id,
        periodYear: 2026,
        periodMonth: 12,
        periodIndex: 1,
        netSalaryCents: 125_000,
        paymentMethod: "CASH",
      }],
    });
    const salaryId = created.records[0].id;
    const [salary] = await listSalaryRecords(adminAuth, {
      companyId: fixture.companyId,
      year: 2026,
      month: 12,
      periodIndex: 1,
    });
    const payableId = salary.payable!.id;
    const payment = await recordPayment(adminAuth, {
      payableIds: [payableId],
      paymentDate: new Date(2026, 11, 16),
      method: "CASH",
      allocations: [{ payableId, amountCents: 125_000 }],
    });
    await approvePayment(adminAuth, payment.id);

    let result = (await listSalaryRecords(adminAuth, {
      companyId: fixture.companyId,
      year: 2026,
      month: 12,
      periodIndex: 1,
    })).find((row) => row.id === salaryId)!;
    expect(result.payable).toMatchObject({ paymentStatus: "PAID", bankStatus: "CASH_RECORDED" });

    await verifyCashPayment(adminAuth, payment.id, "Cash salary payment confirmed by manager");
    result = (await listSalaryRecords(adminAuth, {
      companyId: fixture.companyId,
      year: 2026,
      month: 12,
      periodIndex: 1,
    })).find((row) => row.id === salaryId)!;
    expect(result.payable).toMatchObject({ paymentStatus: "PAID", bankStatus: "CASH_EVIDENCE_VERIFIED" });
  });

  it("allows payment.create with salary.view to view open salary payables while hiding denied categories", async () => {
    const employee = await seedEmployee();
    await createManualSalaries(adminAuth, {
      companyId: fixture.companyId,
      items: [{
        employeeId: employee.id,
        storeId: fixture.storeA.id,
        periodYear: 2026,
        periodMonth: 12,
        periodIndex: 1,
        netSalaryCents: 150_000,
        paymentMethod: "CASH",
      }],
    });
    const rentPayable = await prisma.payable.create({
      data: {
        companyId: fixture.companyId,
        storeId: fixture.storeA.id,
        categoryId: fixture.categories.RENT,
        billingYear: 2026,
        billingMonth: 12,
        dueDate: new Date(2026, 11, 1),
        description: "Hidden Rent Bill",
        originalAmountCents: 200_000,
        totalAmountCents: 200_000,
        hasAmount: true,
        createdById: fixture.users.admin.id,
        obligationStatus: "DUE",
      },
    });

    const restrictedPayerAuth = {
      ...fixture.users.accountant.auth,
      permissions: [PERMISSIONS.SALARY_VIEW, PERMISSIONS.PAYMENT_CREATE],
    };

    const openPayables = await listPayables(restrictedPayerAuth, {
      companyId: fixture.companyId,
      openOnly: true,
    });
    expect(openPayables.rows.some((item) => item.categoryCode === "SALARIES")).toBe(true);
    expect(openPayables.rows.some((item) => item.id === rentPayable.id)).toBe(false);

    const salaryPayable = openPayables.rows.find((item) => item.categoryCode === "SALARIES")!;
    const detail = await getPayableDetail(restrictedPayerAuth, salaryPayable.id);
    expect(detail.id).toBe(salaryPayable.id);

    await expect(
      listPayables(restrictedPayerAuth, {
        companyId: fixture.companyId,
        openOnly: true,
        categoryId: fixture.categories.RENT,
      }),
    ).rejects.toThrow("You do not have permission to view");
  });
});
