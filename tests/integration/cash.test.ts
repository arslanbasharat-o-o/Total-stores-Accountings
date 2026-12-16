import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { cashBalance, getCash, saveCash } from "@/server/services/cash";
import { createEmployeeProfileLink } from "@/server/services/employee-profile-links";
import { toDateInput } from "@/lib/dates";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";
let f: BaseFixture;
beforeEach(async () => { await resetDb(); f = await seedBase(); });
const body = () => ({ companyId: f.companyId, storeId: f.storeA.id, date: toDateInput(new Date()), cash: "547.11", adnan: "284.00", employee: "43.00", expense: "0.00", counted: "220.11", notes: "Adnan collection and employee loan", version: 0 });
describe("cash reports", () => {
  it("computes sheet balances, enforces versions and locks picked-up reports", async () => {
    const actor = { user: f.users.admin.auth };
    const row = await saveCash(actor, body());
    expect(cashBalance(row)).toBe(22011);
    await expect(saveCash(actor, body())).rejects.toMatchObject({ code: "conflict" });
    await expect(saveCash(actor, { ...body(), version: 1, notes: "" })).rejects.toMatchObject({ code: "invalid" });
    await expect(saveCash(actor, { ...body(), version: 1, cash: "1.00" })).rejects.toMatchObject({ code: "invalid" });
    const picked = await saveCash(actor, { ...body(), version: 1, action: "pickup" });
    expect(picked.pickedUpAt).toBeTruthy();
    await expect(saveCash(actor, { ...body(), version: 2 })).rejects.toMatchObject({ code: "locked" });
    await expect(saveCash(actor, { ...body(), version: 2, action: "reopen", notes: "" })).rejects.toMatchObject({ code: "invalid" });
    await saveCash(actor, { ...body(), version: 2, action: "reopen", notes: "Correct count" });
    expect(await prisma.auditLog.count({ where: { entityId: row.id } })).toBe(3);
  });
  it("limits employee access to assigned stores and blocks pickup and inactive links", async () => {
    const e = await prisma.employee.create({ data: { employeeNumber: "CASH-001", firstName: "Cash", lastName: "Tester", name: "Cash Tester", companyId: f.companyId, storeId: f.storeA.id, salaryType: "FIXED", employmentStartDate: new Date("2026-01-01") } });
    const link = await createEmployeeProfileLink(f.users.admin.auth, e.id);
    const actor = { token: link.token };
    expect((await getCash(actor)).stores.map(s => s.id)).toEqual([f.storeA.id]);
    await expect(saveCash(actor, { ...body(), storeId: f.storeB.id })).rejects.toMatchObject({ code: "forbidden" });
    await saveCash(actor, body());
    await expect(saveCash(actor, { ...body(), action: "pickup", version: 1 })).rejects.toMatchObject({ code: "forbidden" });
    await expect(saveCash(actor, { ...body(), date: "2020-01-01" })).rejects.toMatchObject({ code: "invalid_date" });
    await prisma.employee.update({ where: { id: e.id }, data: { status: "TERMINATED" } });
    await expect(getCash(actor)).rejects.toMatchObject({ code: "inactive_employee" });
  });
  it("enforces user company, store and permission boundaries", async () => {
    await expect(getCash({ user: { ...f.users.finance.auth, companyIds: [] } }, f.companyId)).rejects.toMatchObject({ code: "company_forbidden" });
    await expect(saveCash({ user: { ...f.users.finance.auth, permissions: [] } }, body())).rejects.toMatchObject({ code: "forbidden" });
    await expect(saveCash({ user: f.users.storeManager.auth }, { ...body(), storeId: f.storeB.id })).rejects.toMatchObject({ code: "forbidden" });
    await expect(saveCash({ user: f.users.admin.auth }, { ...body(), cash: "NaN" })).rejects.toMatchObject({ code: "invalid" });
    await expect(saveCash({ user: f.users.admin.auth }, { ...body(), counted: "220.10", notes: "" })).rejects.toMatchObject({ code: "invalid" });
  });
});
