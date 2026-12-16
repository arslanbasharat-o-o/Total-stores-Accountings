import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { AuthUser } from "@/lib/auth/access";
import { prisma } from "@/lib/db";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";
import { POST } from "@/app/api/statements/import/route";
import { GET as downloadDraft } from "@/app/api/imports/drafts/route";
import { listStatements } from "@/server/services/statementsQuery";
import { GET as downloadOriginal } from "@/app/api/statements/[id]/file/route";
import { identifyStatementAccount } from "@/server/services/statement-account";
import { runReconciliation } from "@/server/services/reconciliation";
import { createPayable } from "@/server/services/payables";
import { recordPayment } from "@/server/services/payments";
import { extractStatementWithOpenAI } from "@/server/ai/statement-extraction";

const auth = vi.hoisted(() => ({ user: null as AuthUser | null }));
vi.mock("@/lib/auth/session", () => ({ getCurrentUser: async () => auth.user }));
vi.mock("@/server/ai/statement-extraction", () => ({ extractStatementWithOpenAI: vi.fn() }));
let f: BaseFixture;
beforeEach(async () => { vi.stubEnv("OPENAI_API_KEY", ""); await resetDb(); f = await seedBase(); auth.user = f.users.admin.auth; vi.mocked(extractStatementWithOpenAI).mockReset(); });
afterEach(() => vi.unstubAllEnvs());
async function upload(name: string, csv: string, fields: Record<string, string> = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries({ bankAccountId: f.bankAccountId, periodStart: "2026-12-01", periodEnd: "2026-12-31", notes: "December uploads", ...fields })) form.set(key, value);
  form.set("file", new File([csv], name));
  return POST(new NextRequest("http://localhost/api/statements/import", { method: "POST", body: form }), undefined);
}
describe("direct statement uploads", () => {
  it("imports multiple files for one period without preview or mapping and matches only on request", async () => {
    const payable = await createPayable(f.users.admin.auth, { companyId: f.companyId, storeId: f.storeA.id, categoryId: f.categories.RENT, vendorId: f.vendorId, billingYear: 2026, billingMonth: 12, dueDate: new Date("2026-12-02"), description: "December rent", amountCents: 10000 });
    await recordPayment(f.users.admin.auth, { payableIds: [payable.id], paymentDate: new Date("2026-12-02T12:00:00Z"), method: "ACH", bankAccountId: f.bankAccountId });
    const csv = "Date,Description,Debit,Credit\n2026-12-02,December rent,100.00,\n";
    for (let i = 0; i < 3; i++) {
      const response = await upload(`statement-${i}.csv`, i === 0 ? csv : csv.replace("December rent", `Other expense ${i}`).replace("100.00", `${i + 1}.00`));
      expect(response.status).toBe(200);
      expect((await response.json()).data).toMatchObject({ imported: 1, duplicateFile: false });
    }
    expect(await prisma.bankStatement.count()).toBe(3);
    const stored = await prisma.bankStatement.findFirstOrThrow({ where: { fileName: "statement-0.csv" } });
    expect(stored.notes).toBe("December uploads");
    expect([stored.periodStart.getFullYear(), stored.periodStart.getMonth() + 1, stored.periodStart.getDate()]).toEqual([2026, 12, 1]);
    expect([stored.periodEnd.getFullYear(), stored.periodEnd.getMonth() + 1, stored.periodEnd.getDate()]).toEqual([2026, 12, 31]);
    expect(await prisma.reconciliationMatch.count()).toBe(0);
    expect((await (await upload("copy.csv", csv)).json()).data.duplicateFile).toBe(true);
    expect(await prisma.bankTransaction.count()).toBe(3);
    const matched = await runReconciliation(f.users.admin.auth, { companyId: f.companyId, bankAccountId: f.bankAccountId });
    expect(matched.suggested + matched.autoConfirmed).toBeGreaterThan(0);
  });
  it("identifies an account from the file without a bank account field", async () => {
    await prisma.bankAccount.update({ where: { id: f.bankAccountId }, data: { last4: "1234" } });
    const response = await upload("auto.csv", "Account ending,1234\nDate,Description,Debit\n2026-12-02,Expense,20.00\n", { bankAccountId: "", companyId: f.companyId });
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({ imported: 1 });
    expect((await prisma.bankStatement.findFirstOrThrow()).bankAccountId).toBe(f.bankAccountId);
  });
  it("stores unidentified originals without assigning a real account or creating transactions", async () => {
    const response = await upload("unknown.csv", "Date,Description,Debit\n2026-12-02,Expense,20.00\n", { bankAccountId: "", companyId: f.companyId });
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({ accountPending: true, status: "NEEDS_REVIEW" });
    const saved = await prisma.bankStatement.findFirstOrThrow({ include: { bankAccount: true } });
    expect(saved.storedPath).toBeTruthy();
    expect(saved.bankAccount.active).toBe(false);
    expect(await prisma.bankTransaction.count()).toBe(0);
    expect(await prisma.reconciliationMatch.count()).toBe(0);
  });
  it("keeps unidentified originals private between store-scoped uploaders", async () => {
    auth.user = { ...f.users.storeManager.auth, permissions: ["statement.upload", "statement.view"] };
    const csv = "Date,Description,Debit\n2026-12-02,Private store expense,20.00\n";
    const response = await upload("private.csv", csv, { bankAccountId: "", companyId: f.companyId });
    const saved = (await response.json()).data;
    expect(saved.accountPending).toBe(true);
    expect(await listStatements(auth.user, f.companyId)).toHaveLength(1);
    const original = await downloadOriginal(new NextRequest("http://localhost/file"), { params: Promise.resolve({ id: saved.statementId }) });
    expect(Buffer.from(await original.arrayBuffer()).toString()).toBe(csv);
    auth.user = { ...f.users.accountant.auth, storeIds: [f.storeA.id], permissions: ["statement.view"] };
    expect(await listStatements(auth.user, f.companyId)).toHaveLength(0);
    expect((await downloadOriginal(new NextRequest("http://localhost/file"), { params: Promise.resolve({ id: saved.statementId }) })).status).toBe(403);
  });
  it("does not identify an account from a transaction's counterparty reference", async () => {
    await prisma.bankAccount.update({ where: { id: f.bankAccountId }, data: { last4: "1234" } });
    const response = await upload("reference.csv", "Date,Description,Debit\n2026-12-02,Transfer to account 1234,20.00\n", { bankAccountId: "", companyId: f.companyId });
    expect((await response.json()).data.accountPending).toBe(true);
  });
  it("uses automatic document extraction directly without a preview token", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-only");
    vi.mocked(extractStatementWithOpenAI).mockResolvedValue({ headers: ["Date", "Description", "Debit", "Credit"], rows: [["2026-12-02", "Store expense", "20.00", ""]], openingBalanceCents: 10000, closingBalanceCents: 8000 });
    const response = await upload("scan.pdf", "%PDF-1.4\nNot a text table");
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({ imported: 1, aiAssisted: true });
    expect(extractStatementWithOpenAI).toHaveBeenCalledOnce();
    expect((await prisma.bankStatement.findFirstOrThrow()).closingBalanceCents).toBe(8000);
  });
  it("keeps invalid rows downloadable after importing valid rows", async () => {
    const response = await upload("partial.csv", "Date,Description,Debit\n2026-12-02,Good expense,10.00\n2026-12-03,Needs correction,unknown\n");
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({ imported: 1, savedForReview: 1 });
    const draft = await prisma.importDraft.findFirstOrThrow({ where: { ownerId: f.users.admin.id, companyId: f.companyId, kind: "statements" } });
    const download = await downloadDraft(new NextRequest(`http://localhost/api/imports/drafts?companyId=${f.companyId}&kind=statements&id=${draft.id}`), undefined);
    expect(download.status).toBe(200);
    expect(download.headers.get("content-disposition")).toContain("review.xlsx");
    expect((await download.arrayBuffer()).byteLength).toBeGreaterThan(0);
    expect(await prisma.bankTransaction.count()).toBe(1);
  });
  it("rejects invalid periods and unauthorized accounts before processing files", async () => {
    const csv = "Date,Description,Debit\n2026-12-02,Expense,20.00\n";
    expect((await upload("valid.csv", csv, { periodEnd: "2026-11-01" })).status).toBe(400);
    auth.user = { ...f.users.finance.auth, storeIds: [f.storeB.id] };
    expect((await upload("valid.csv", csv)).status).toBe(403);
    expect(extractStatementWithOpenAI).not.toHaveBeenCalled();
    expect(await prisma.bankStatement.count()).toBe(0);
    await expect(identifyStatementAccount({ ...f.users.finance.auth, permissions: [] }, f.companyId, Buffer.from(csv), "valid.csv")).rejects.toMatchObject({ code: "forbidden" });
  });
});
