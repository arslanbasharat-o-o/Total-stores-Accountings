import ExcelJS from "exceljs";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { PERMISSIONS, ROLE_KEYS } from "@/lib/constants";
import type { AuthUser } from "@/lib/auth/access";
import { addCashReceipt, getCash, getCashReceiptFile, removeCashReceipt, saveCash, saveCashOpening } from "@/server/services/cash";
import { commitCashPosImport, extractCashTransactionsFromRows, matchPosStore, previewCashPosImport } from "@/server/services/cashPosImport";
import { listUserNotifications } from "@/server/services/notifications";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";

let f: BaseFixture;

async function buildPosWorkbookBuffer(rows: unknown[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sheet");
  ws.addRow([
    "Store",
    "Customer",
    "Created By",
    "Register",
    "Batch ID",
    "Trans Date Time",
    "Trans ID",
    "Trans Type",
    "Tender Type",
    "Amount",
    "Pick-up Reason",
    "Tender Type Note",
    "Transaction Notes",
    "DropPickUpID",
    "Trans Year",
    "Status",
  ]);
  for (const row of rows) ws.addRow(row);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

beforeEach(async () => {
  await resetDb();
  f = await seedBase();
});

describe("POS cash register import, employee notifications, receipts, and verification", () => {
  it("filters to Processed Cash tenders only, nets returns, and normalizes POS store addresses", () => {
    const extracted = extractCashTransactionsFromRows(
      ["Store", "Trans Date Time", "Trans ID", "Trans Type", "Tender Type", "Amount", "Status", "Created By"],
      [
        ["Downtown Crossing", new Date("2026-12-01T15:00:00Z"), "26198", "SALE", "Cash", 6.0, "Processed", "Ali"],
        ["Downtown Crossing", new Date("2026-12-01T15:00:00Z"), "26198", "SALE", "Credit Card", 90.0, "Processed", "Ali"],
        ["Downtown Crossing", new Date("2026-12-01T15:10:00Z"), "26200", "SALE", "Debit Card", 120.0, "Processed", "Ali"],
        ["Downtown Crossing", new Date("2026-12-01T15:20:00Z"), "26211", "SALE", "Cash", 300.1, "Processed", "Ali"],
        ["Downtown Crossing", new Date("2026-12-01T15:48:00Z"), "26232", "RETURN", "Cash", "($100.05)", "Processed", "Ali"],
        ["Downtown Crossing", new Date("2026-12-01T16:00:00Z"), "27587", "SALE", "Cash", 72.99, "Failed/Voided", "Ali"],
        ["Downtown Crossing", new Date("2026-12-01T16:01:00Z"), "27587", "VOID", "Cash", -72.99, "Failed/Voided", "Ali"],
        ["Downtown Crossing", new Date("2026-12-01T16:05:00Z"), "27088", "SALE", "Cash", 55.0, "Failed/not Voided", "Ali"],
        ["", "", "", "", "", "", "", ""],
      ],
    );

    expect(extracted.totalRows).toBe(8);
    expect(extracted.nonCashRows).toBe(2);
    expect(extracted.failedOrVoidedCashRows).toBe(3);
    expect(extracted.cashRows).toHaveLength(3);
    const net = extracted.cashRows.reduce((s, r) => s + r.amountCents, 0);
    expect(net).toBe(600 + 30010 - 10005);

    const candidates = [
      { id: "s1", name: "1505 W St marys Road", code: "1505", storeNumber: null, addressLine1: null, status: "ACTIVE" },
      { id: "s2", name: "5480 East Speedway Blvd", code: "5480", storeNumber: null, addressLine1: null, status: "ACTIVE" },
      { id: "s3", name: "2003 Southern Blvd SE", code: "2003", storeNumber: null, addressLine1: null, status: "ACTIVE" },
      { id: "s4", name: "3386 S 6th Ave", code: "3386", storeNumber: null, addressLine1: null, status: "ACTIVE" },
    ];
    expect(matchPosStore("1505 West Saint Marys Road", candidates).store?.id).toBe("s1");
    expect(matchPosStore("5480 E Speedway Blvd, Ste C101", candidates).store?.id).toBe("s2");
    expect(matchPosStore("2003 Southern Blvd SE\u00a0\t110", candidates).store?.id).toBe("s3");
    expect(matchPosStore("3386 S 6th Ave, Suite 100", candidates).store?.id).toBe("s4");
  });

  it("imports POS cash, notifies assigned store employees, supports receipt upload/verify, and resolves pending notification", async () => {
    const employeeRole = await prisma.role.upsert({
      where: { key: ROLE_KEYS.EMPLOYEE },
      update: {},
      create: { key: ROLE_KEYS.EMPLOYEE, name: "Employee", isSystem: true },
    });
    for (const permKey of [PERMISSIONS.CASH_VIEW, PERMISSIONS.CASH_CREATE, PERMISSIONS.EMPLOYEE_SELF, PERMISSIONS.NOTIFICATION_VIEW]) {
      const perm = await prisma.permission.findUniqueOrThrow({ where: { key: permKey } });
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: employeeRole.id, permissionId: perm.id } },
        update: {},
        create: { roleId: employeeRole.id, permissionId: perm.id },
      });
    }

    const empUserA = await prisma.user.create({
      data: {
        email: "taufiq@test.local",
        name: "Taufiq Store A",
        passwordHash: "hash",
        roleId: employeeRole.id,
        storeAssignments: { create: { storeId: f.storeA.id } },
      },
    });
    await prisma.employee.create({
      data: {
        employeeNumber: "EMP-A1",
        firstName: "Taufiq",
        lastName: "Khan",
        name: "Taufiq Khan",
        companyId: f.companyId,
        storeId: f.storeA.id,
        userId: empUserA.id,
        salaryType: "FIXED",
        employmentStartDate: new Date("2026-01-01"),
      },
    });
    const empAuthA: AuthUser = {
      id: empUserA.id,
      email: empUserA.email,
      name: empUserA.name,
      roleKey: ROLE_KEYS.EMPLOYEE,
      roleName: "Employee",
      permissions: [PERMISSIONS.CASH_VIEW, PERMISSIONS.CASH_CREATE, PERMISSIONS.EMPLOYEE_SELF, PERMISSIONS.NOTIFICATION_VIEW],
      storeIds: [f.storeA.id],
      companyIds: [f.companyId],
      mustChangePassword: false,
      twoFactorEnabled: false,
    };

    // Employee B in Store B must NOT receive Store A notifications.
    const empUserB = await prisma.user.create({
      data: {
        email: "other@test.local",
        name: "Other Store B",
        passwordHash: "hash",
        roleId: employeeRole.id,
        storeAssignments: { create: { storeId: f.storeB.id } },
      },
    });
    const empAuthB: AuthUser = {
      ...empAuthA,
      id: empUserB.id,
      email: empUserB.email,
      name: empUserB.name,
      storeIds: [f.storeB.id],
    };

    const buffer = await buildPosWorkbookBuffer([
      [f.storeA.name, "Walk-in", "Taufiq", "POS1", "101", "12/05/2026 10:00:00 AM", "T1", "SALE", "Cash", 250.0, "", "", "", "", 2026, "Processed"],
      [f.storeA.name, "Walk-in", "Taufiq", "POS1", "101", "12/05/2026 10:05:00 AM", "T1", "SALE", "Credit Card", 50.0, "", "", "", "", 2026, "Processed"],
      [f.storeA.name, "Walk-in", "Taufiq", "POS1", "101", "12/05/2026 11:00:00 AM", "T2", "RETURN", "Cash", "(25.00)", "", "", "", "", 2026, "Processed"],
      [f.storeA.name, "Walk-in", "Taufiq", "POS1", "101", "12/05/2026 12:00:00 PM", "T3", "SALE", "Cash", 40.0, "", "", "", "", 2026, "Failed/Voided"],
    ]);

    const preview = await previewCashPosImport(f.users.admin.auth, f.companyId, buffer, "pos-dec.xlsx");
    expect(preview.processedCashRows).toBe(2);
    expect(preview.nonCashRows).toBe(1);
    expect(preview.failedOrVoidedCashRows).toBe(1);
    expect(preview.totalNetCashCents).toBe(22500);
    expect(preview.unmatchedStoreCount).toBe(0);

    const committed = await commitCashPosImport(f.users.admin.auth, f.companyId, buffer, "pos-dec.xlsx");
    expect(committed.summary.importedDays).toBe(1);
    expect(committed.summary.notificationsSent).toBeGreaterThanOrEqual(1);

    // Re-importing the exact same file is idempotent and does not double cashCents.
    await commitCashPosImport(f.users.admin.auth, f.companyId, buffer, "pos-dec.xlsx");
    const empView = await getCash({ user: empAuthA }, f.companyId, "2026-12");
    expect(empView.reports).toHaveLength(1);
    expect(empView.reports[0].cashCents).toBe(22500);
    expect(empView.reports[0].posExpectedCents).toBe(22500);
    expect(empView.reports[0].posTransactionCount).toBe(2);
    expect(empView.reports[0].verificationStatus).toBe("PENDING");

    // Calendar date-range & all-periods queries match expected CashReport rows.
    expect((await getCash({ user: empAuthA }, f.companyId, { from: "2026-12-01", to: "2026-12-05" })).reports).toHaveLength(1);
    expect((await getCash({ user: empAuthA }, f.companyId, { from: "2026-12-06", to: "2026-12-15" })).reports).toHaveLength(0);
    expect((await getCash({ user: empAuthA }, f.companyId, { all: true })).reports).toHaveLength(1);

    // Store A employee receives CASH_PENDING notification; Store B employee does not.
    const notifsA = await listUserNotifications(empAuthA);
    expect(notifsA.items.some((n) => n.type === "CASH_PENDING" && n.message.includes("$225.00"))).toBe(true);
    const notifsB = await listUserNotifications(empAuthB);
    expect(notifsB.items.some((n) => n.type === "CASH_PENDING")).toBe(false);

    // Employee uploads a purchase receipt (valid PNG signature) & submits cash record.
    const fakePng = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("receipt-image-bytes")]);
    const receipt = await addCashReceipt(
      empAuthA,
      empView.reports[0].id,
      { fileName: "hardware-purchase.png", buffer: fakePng },
      { label: "Printer paper & parts", amount: "45.00" },
    );
    expect(receipt.amountCents).toBe(4500);

    // Store B employee cannot access Store A receipt.
    await expect(getCashReceiptFile(empAuthB, empView.reports[0].id, receipt.id)).rejects.toMatchObject({ code: "store_forbidden" });
    const loadedReceipt = await getCashReceiptFile(f.users.admin.auth, empView.reports[0].id, receipt.id);
    expect(loadedReceipt.bytes.equals(fakePng)).toBe(true);

    await saveCashOpening(f.users.admin.auth, { companyId: f.companyId, storeId: f.storeA.id, date: "2026-12-05", amount: "0.00", notes: "Confirmed opening", version: 0 });
    // Employee submits cash record with $45.00 expense.
    const submitted = await saveCash(
      { user: empAuthA },
      {
        companyId: f.companyId,
        storeId: f.storeA.id,
        date: "2026-12-05",
        cash: "225.00",
        adnan: "180.00",
        employee: "0.00",
        expense: "45.00",
        entries: [{ id: "expense-line-1", type: "EXPENSE", amount: "45.00", memo: "Printer paper & parts", receiptId: receipt.id }],
        counted: "0.00",
        notes: "Paid $45.00 for printer supplies, $180.00 given to Adnan",
        version: empView.reports[0].version,
        action: "submit",
      },
    );
    expect(submitted.verificationStatus).toBe("SUBMITTED");

    // Pending notification is resolved once employee submits record.
    const afterSubmitNotifs = await listUserNotifications(empAuthA);
    expect(afterSubmitNotifs.items.some((n) => n.type === "CASH_PENDING")).toBe(false);

    // Admin verifies cash & locks employee edits/receipt removal.
    const verified = await saveCash(
      { user: f.users.admin.auth },
      {
        companyId: f.companyId,
        storeId: f.storeA.id,
        date: "2026-12-05",
        version: submitted.version,
        action: "verify",
      },
    );
    expect(verified.verificationStatus).toBe("VERIFIED");

    await expect(removeCashReceipt(empAuthA, verified.id, receipt.id)).rejects.toMatchObject({ code: "locked" });
  });
});
