import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import Papa from "papaparse";
import { beforeEach, describe, expect, it } from "vitest";
import { PERMISSIONS } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { toDateInput } from "@/lib/dates";
import {
  getCash,
  saveCash,
  saveCashOpening,
  addCashReceipt,
  getCashReceiptFile,
} from "@/server/services/cash";
import { commitCashPosImport } from "@/server/services/cashPosImport";
import { exportCash } from "@/server/services/cash-export";
import { createEmployeeProfileLink } from "@/server/services/employee-profile-links";
import { readCashEntries } from "@/lib/cash-ledger";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";
let f: BaseFixture;
beforeEach(async () => {
  await resetDb();
  f = await seedBase();
});
const line = (
  type: string,
  amount: string,
  extra: Record<string, string> = {},
) => ({
  id: randomUUID(),
  type,
  amount,
  memo: "Checked cash movement",
  category: "Supplies",
  person: "Cash tester",
  reference: "",
  loanId: "",
  treatment: "IDENTIFY_ONLY",
  ...extra,
});
const body = (date: string, extra: Record<string, unknown> = {}) => ({
  companyId: f.companyId,
  storeId: f.storeA.id,
  date,
  cash: "100.00",
  counted: "",
  notes: "Checked",
  version: 0,
  action: "submit",
  entries: [],
  ...extra,
});
const actor = () => ({ user: f.users.admin.auth });
async function opening(date = "2026-11-30") {
  await saveCashOpening(f.users.admin.auth, {
    companyId: f.companyId,
    storeId: f.storeA.id,
    date,
    amount: "0.00",
    notes: "Physical count confirmed",
    version: 0,
  });
}
async function workbook(rows: unknown[][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sheet");
  ws.addRow([
    "Store",
    "Trans Date Time",
    "Trans ID",
    "Trans Type",
    "Tender Type",
    "Amount",
    "Status",
  ]);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe("running cash ledger", () => {
  it("allows approval-only managers to record collections and preserves employee entries", async () => {
    await opening("2026-12-01");
    const expense = line("EXPENSE", "10.00");
    const report = await saveCash(
      actor(),
      body("2026-12-01", { entries: [expense] }),
    );
    const approver = {
      ...f.users.storeManager.auth,
      permissions: [PERMISSIONS.CASH_VIEW, PERMISSIONS.CASH_PICKUP],
    };
    const result = await saveCash(
      { user: approver },
      {
        companyId: f.companyId,
        storeId: f.storeA.id,
        date: report.date,
        version: report.version,
        action: "collect",
        collectionAmount: "40.00",
        collector: "Test collector",
        notes: "Partial pickup",
      },
    );
    expect(readCashEntries(result.entries)).toHaveLength(2);
    const staff = {
      ...f.users.storeManager.auth,
      permissions: [PERMISSIONS.CASH_VIEW, PERMISSIONS.CASH_CREATE],
    };
    const unchanged = readCashEntries(result.entries).map(
      ({ amountCents, ...e }) => ({
        ...e,
        amount: (amountCents / 100).toFixed(2),
      }),
    );
    await saveCash(
      { user: staff },
      body(report.date, { version: result.version, entries: unchanged }),
    );
    await expect(
      saveCash(
        { user: staff },
        body(report.date, {
          version: result.version + 1,
          entries: unchanged.map((e) =>
            e.type === "COLLECTION" ? { ...e, amount: "1.00" } : e,
          ),
        }),
      ),
    ).rejects.toMatchObject({ code: "forbidden" });

    expect(
      (await getCash(actor(), f.companyId, "2026-12")).ledger.find(
        (s) => s.storeId === f.storeA.id,
      )?.expectedCents,
    ).toBe(5000);
    await expect(
      saveCash({ user: approver }, body("2026-12-02")),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("requires an opening, carries cash across months, tracks loans/repayments and partial collections", async () => {
    const loan = line("LOAN", "20.00");
    await saveCash(
      actor(),
      body("2026-11-30", { entries: [line("EXPENSE", "50.00"), loan] }),
    );
    expect(
      (await getCash(actor(), f.companyId, "2026-11")).ledger[0].expectedCents,
    ).toBeNull();
    await opening();
    const repay = line("REPAYMENT", "20.00", { loanId: loan.id });
    await saveCash(
      actor(),
      body("2026-12-01", {
        entries: [repay, line("COLLECTION", "100.00")],
        counted: "50.00",
      }),
    );
    const data = await getCash(actor(), f.companyId, "2026-12");
    const store = data.ledger.find((s) => s.storeId === f.storeA.id)!;
    expect(data.reports).toHaveLength(1);
    expect(store.expectedCents).toBe(5000);
    expect(store.loans).toHaveLength(0);
    expect(data.reports[0].varianceCents).toBe(0);
    const exported = Papa.parse<string[]>(
      (
        await (
          await exportCash(
            actor(),
            new URLSearchParams({
              companyId: f.companyId,
              month: "2026-12",
              storeId: f.storeA.id,
            }),
          )
        ).text()
      ).replace(/^\uFEFF/, ""),
      { skipEmptyLines: true },
    ).data;
    expect(exported[1][2]).toBe("PERIOD_OPENING");
    expect(exported[1][3]).toBe("30.00");
    expect(
      exported
        .slice(1)
        .reduce((sum, row) => sum + Math.round(Number(row[17] || 0) * 100), 0),
    ).toBe(5000);

    await expect(
      saveCash(
        actor(),
        body("2026-12-02", {
          cash: "0",
          entries: [line("REPAYMENT", "1.00", { loanId: loan.id })],
        }),
      ),
    ).rejects.toMatchObject({ code: "invalid" });
    await expect(
      saveCash(
        actor(),
        body("2026-12-02", {
          cash: "0",
          entries: [line("COLLECTION", "51.00")],
        }),
      ),
    ).rejects.toMatchObject({ code: "invalid" });
    await expect(
      saveCash(
        actor(),
        body("2026-12-02", { cash: "0", counted: "49.00", notes: "" }),
      ),
    ).rejects.toMatchObject({ code: "invalid" });
  });
  it("keeps source cash immutable, unions overlapping imports, and applies transaction references exactly once", async () => {
    const rows = [
      [f.storeA.name, "12/01/2026", "T1", "SALE", "Cash", 100, "Processed"],
      [f.storeA.name, "12/01/2026", "T2", "SALE", "Cash", 50, "Processed"],
    ];
    const first = await workbook(rows);
    await commitCashPosImport(
      f.users.admin.auth,
      f.companyId,
      first,
      "one.xlsx",
    );
    await opening("2026-12-01");
    let report = (await getCash(actor(), f.companyId, "2026-12")).reports[0];
    const entries = [
      line("REFERENCE", "100.00", {
        reference: "T1",
        treatment: "NO_CASH_RECEIVED",
      }),
    ];
    report = (await saveCash(
      actor(),
      body("2026-12-01", {
        version: report.version,
        cash: "0",
        entries,
        counted: "50.00",
      }),
    )) as typeof report;
    expect(report.cashCents).toBe(15000);
    const second = await workbook([
      rows[1],
      [f.storeA.name, "12/01/2026", "T3", "SALE", "Cash", 25, "Processed"],
    ]);
    await commitCashPosImport(
      f.users.admin.auth,
      f.companyId,
      second,
      "two.xlsx",
    );
    await commitCashPosImport(
      f.users.admin.auth,
      f.companyId,
      second,
      "two.xlsx",
    );
    report = (await getCash(actor(), f.companyId, "2026-12")).reports[0];
    expect(report.posExpectedCents).toBe(17500);
    expect(report.countedCents).toBe(5000);
    expect(report.expectedCents).toBe(7500);
    expect(readCashEntries(report.entries)).toHaveLength(1);
    expect(await prisma.cashPosTransaction.count()).toBe(3);
    await expect(
      saveCash(
        actor(),
        body("2026-12-01", {
          version: report.version,
          entries: [
            ...entries,
            line("REFERENCE", "100.00", { reference: "T1" }),
          ],
        }),
      ),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      saveCash(
        actor(),
        body("2026-12-01", {
          version: report.version,
          entries: [
            line("REFERENCE", "1.00", {
              reference: "MISSING",
              treatment: "NO_CASH_RECEIVED",
            }),
          ],
        }),
      ),
    ).rejects.toMatchObject({ code: "invalid" });
    const corrected = await workbook([
      [f.storeA.name, "12/01/2026", "T1", "SALE", "Cash", 90, "Processed"],
    ]);
    await expect(
      commitCashPosImport(
        f.users.admin.auth,
        f.companyId,
        corrected,
        "correction.xlsx",
      ),
    ).rejects.toMatchObject({ code: "source_conflict" });
    const csv = await (
      await exportCash(
        actor(),
        new URLSearchParams({ companyId: f.companyId, month: "2026-12" }),
      )
    ).text();
    expect(csv).toContain('"REFERENCE","100.00"');
    expect(csv).toContain('"NO_CASH_RECEIVED"');
    expect(csv).toContain('"175.00"');
  });
  it("scopes portal receipts, protects collections and opening balances, and encrypts new receipt files", async () => {
    const employee = await prisma.employee.create({
      data: {
        employeeNumber: "LEDGER",
        firstName: "Cash",
        lastName: "Tester",
        name: "Cash Tester",
        companyId: f.companyId,
        storeId: f.storeA.id,
        salaryType: "FIXED",
        employmentStartDate: new Date("2026-01-01"),
      },
    });
    const link = await createEmployeeProfileLink(
      f.users.admin.auth,
      employee.id,
    );
    const portal = { token: link.token };
    const report = await saveCash(
      portal,
      body("2026-12-01", { date: toDateInput(new Date()) }),
    );
    const bytes = Buffer.concat([
      Buffer.from("89504e470d0a1a0a", "hex"),
      Buffer.from("receipt"),
    ]);
    const receipt = await addCashReceipt(
      portal,
      report.id,
      { fileName: "receipt.png", buffer: bytes },
      { label: "Water", amount: "10.00" },
    );
    expect(receipt.storedPath.endsWith(".enc")).toBe(true);
    expect(
      (await getCashReceiptFile(portal, report.id, receipt.id)).bytes,
    ).toEqual(bytes);
    await expect(
      saveCash(
        portal,
        body(report.date, {
          version: report.version,
          entries: [line("COLLECTION", "1.00")],
        }),
      ),
    ).rejects.toMatchObject({ code: "forbidden" });
    const other = await saveCash(
      actor(),
      body("2026-12-01", { storeId: f.storeB.id }),
    );
    await expect(
      addCashReceipt(
        portal,
        other.id,
        { fileName: "receipt.png", buffer: bytes },
        {},
      ),
    ).rejects.toMatchObject({ code: "store_forbidden" });
    await expect(
      saveCashOpening(
        { ...f.users.storeManager.auth, permissions: [] },
        {
          companyId: f.companyId,
          storeId: f.storeA.id,
          date: report.date,
          amount: "0",
          notes: "Confirmed",
          version: 0,
        },
      ),
    ).rejects.toMatchObject({ code: "forbidden" });
    await prisma.employee.update({
      where: { id: employee.id },
      data: { status: "TERMINATED" },
    });
    await expect(
      getCashReceiptFile(portal, report.id, receipt.id),
    ).rejects.toMatchObject({ code: "inactive_employee" });
  });
  it("preserves legacy picked-up balances and requires reopening before changing locked expectations", async () => {
    await opening("2026-12-01");
    const source = await workbook([
      [f.storeA.name, "12/01/2026", "T1", "SALE", "Cash", 100, "Processed"],
    ]);
    await commitCashPosImport(
      f.users.admin.auth,
      f.companyId,
      source,
      "source.xlsx",
    );
    let r = (await getCash(actor(), f.companyId, "2026-12")).reports[0];
    await prisma.cashReport.update({
      where: { id: r.id },
      data: { ledgerVersion: 0 },
    });
    r = (await saveCash(actor(), {
      companyId: f.companyId,
      storeId: f.storeA.id,
      date: r.date,
      version: r.version,
      action: "pickup",
    })) as typeof r;
    expect(
      (await getCash(actor(), f.companyId, "2026-12")).ledger.find(
        (s) => s.storeId === f.storeA.id,
      )?.expectedCents,
    ).toBe(0);
    const changed = await workbook([
      [f.storeA.name, "12/01/2026", "T2", "SALE", "Cash", 10, "Processed"],
    ]);
    await expect(
      commitCashPosImport(
        f.users.admin.auth,
        f.companyId,
        changed,
        "changed.xlsx",
      ),
    ).rejects.toMatchObject({ code: "locked" });
    expect(await prisma.cashPosTransaction.count()).toBe(1);
  });
});
