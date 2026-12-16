import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { AuthUser } from "@/lib/auth/access";
import { prisma } from "@/lib/db";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";
import { POST } from "@/app/api/statements/import/route";
import { GET as downloadDraft } from "@/app/api/imports/drafts/route";
import { listStatements, statementCoverage } from "@/server/services/statementsQuery";
import { listBankAccounts } from "@/server/services/masterData";
import { GET as downloadOriginal } from "@/app/api/statements/[id]/file/route";
import { POST as reprocessStatement } from "@/app/api/statements/[id]/reprocess/route";
import { identifyStatementAccount, saveUnidentifiedStatement } from "@/server/services/statement-account";
import { parseCombinedStatementText } from "@/server/services/combined-statements";
import { statementCoversDate } from "@/server/services/statements";
import { encryptPrivateField } from "@/server/security/private-fields";
import { confirmMatch, runReconciliation } from "@/server/services/reconciliation";
import { getReconciliationOverview } from "@/server/services/reports";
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
    const listedAccounts = await listBankAccounts(f.users.admin.auth, f.companyId);
    expect(listedAccounts.map((a) => a.id)).toContain(f.bankAccountId);
    expect(listedAccounts.map((a) => a.id)).not.toContain(saved.bankAccountId);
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

  it("parses wrapped combined statement text with separate debits and credits", () => {
    const sample = [
      "Page 1",
      "Combined Bank Account Activity – Master Sheet",
      "Accounts combined: 2 | Transactions: 3 | Date range: 12/01/2026 to 12/15/2026",
      "Bank Account Transaction Date Transaction Description Amount Balance",
      "7741 12/08/2026 DOMESTIC INCOMING WIRE REF:202612080002P0112890",
      "OF 26/12/08 OBI:LOAN ZM MOBILITY",
      "50,000.00 87,433.45",
      "7741 12/08/2026 COX COMM PHX PURCHASE ACH WEB -229.56 87,203.89",
      "2468 12/09/2026 MERCHANT SERVICE DEP 114.98 1,200.00",
    ].join("\n");

    const rows = parseCombinedStatementText(sample);
    expect(rows).toHaveLength(3);
    expect(rows?.[0]).toMatchObject({ account: "7741", debit: "", credit: "50000.00" });
    expect(rows?.[1]).toMatchObject({ account: "7741", debit: "229.56", credit: "" });
    expect(rows?.[2]).toMatchObject({ account: "2468", debit: "", credit: "114.98" });
  });

  it("splits combined CSV uploads across shared aliases, flags conflicting identities, and matches payments", async () => {
    const secret = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    vi.stubEnv("SETTINGS_ENCRYPTION_KEY", secret);
    const aliasA = await prisma.bankAccount.create({
      data: { companyId: f.companyId, storeId: f.storeA.id, institution: "PNC", nickname: "Store A 7741", type: "OTHER", maskedNumber: "••••7741", last4: "7741" },
    });
    const aliasB = await prisma.bankAccount.create({
      data: { companyId: f.companyId, storeId: f.storeB.id, institution: "PNC", nickname: "Store B 7741", type: "OTHER", maskedNumber: "••••7741", last4: "7741" },
    });
    await prisma.storeBusinessProfile.createMany({
      data: [
        { storeId: f.storeA.id, dataEncrypted: encryptPrivateField(JSON.stringify({ operatingBankAccount: "1000007741", operatingBankRouting: "041000124", internetProvider: "Cox" }), `store:${f.storeA.id}:business-details`) },
        { storeId: f.storeB.id, dataEncrypted: encryptPrivateField(JSON.stringify({ operatingBankAccount: "1000007741", operatingBankRouting: "041000124" }), `store:${f.storeB.id}:business-details`) },
      ],
    });
    // Conflicting store accounts under 0732 should be flagged NEEDS_REVIEW.
    const conflictA = await prisma.store.create({ data: { companyId: f.companyId, code: "STORE-003", name: "East", status: "ACTIVE" } });
    const conflictB = await prisma.store.create({ data: { companyId: f.companyId, code: "STORE-004", name: "West", status: "ACTIVE" } });
    await prisma.bankAccount.createMany({
      data: [
        { companyId: f.companyId, storeId: conflictA.id, institution: "PNC", nickname: "East 0732", type: "OTHER", maskedNumber: "••••0732", last4: "0732" },
        { companyId: f.companyId, storeId: conflictB.id, institution: "PNC", nickname: "West 0732", type: "OTHER", maskedNumber: "••••0732", last4: "0732" },
      ],
    });
    await prisma.storeBusinessProfile.createMany({
      data: [
        { storeId: conflictA.id, dataEncrypted: encryptPrivateField(JSON.stringify({ operatingBankAccount: "1000000732", operatingBankRouting: "041000124" }), `store:${conflictA.id}:business-details`) },
        { storeId: conflictB.id, dataEncrypted: encryptPrivateField(JSON.stringify({ operatingBankAccount: "2000000732", operatingBankRouting: "041000124" }), `store:${conflictB.id}:business-details`) },
      ],
    });

    const payable = await createPayable(f.users.admin.auth, {
      companyId: f.companyId,
      storeId: f.storeA.id,
      categoryId: f.categories.OTHER,
      billingYear: 2026,
      billingMonth: 12,
      dueDate: new Date("2026-12-04T12:00:00Z"),
      description: "Internet service",
      amountCents: 22956,
    });
    const payment = await recordPayment(f.users.admin.auth, {
      payableIds: [payable.id],
      paymentDate: new Date("2026-12-02T12:00:00Z"),
      method: "ACH",
      bankAccountId: aliasA.id,
    });

    const combinedCsv = [
      "Bank Account,Transaction Date,Transaction Description,Amount,Balance",
      "7741,12/04/2026,COX COMM PHX PURCHASE ACH WEB,-229.56,1000.00",
      "7741,12/05/2026,MERCHANT SERVICE DEPOSIT,150.00,1150.00",
      "0732,12/05/2026,ALABAMA POWER ACH,-120.00,500.00",
    ].join("\n");

    const response = await upload("combined.csv", combinedCsv, { bankAccountId: "", companyId: f.companyId });
    expect(response.status).toBe(200);
    const body = (await response.json()).data;
    expect(body).toMatchObject({ imported: 3, accountCount: 2, status: "NEEDS_REVIEW", duplicateFile: false });

    const stmt7741 = await prisma.bankStatement.findFirstOrThrow({
      where: { bankAccount: { last4: "7741", storeId: null } },
      include: { transactions: true },
    });
    expect(stmt7741.status).toBe("IMPORTED");
    expect(stmt7741.transactions.find((t) => t.description.includes("MERCHANT"))?.creditCents).toBe(15000);
    expect(stmt7741.transactions.find((t) => t.description.includes("COX"))?.debitCents).toBe(22956);

    const stmt0732 = await prisma.bankStatement.findFirstOrThrow({
      where: { bankAccount: { last4: "0732", storeId: null } },
    });
    expect(stmt0732.status).toBe("NEEDS_REVIEW");

    // Alias coverage and date coverage resolve through sourceAccountIds.
    expect(await statementCoversDate(aliasA.id, new Date("2026-12-04T12:00:00Z"))).toBe(true);
    const coverage = await statementCoverage(f.users.admin.auth, f.companyId, 2026, 12);
    expect(coverage.find((c) => c.id === aliasA.id)?.covered).toBe(true);
    expect(coverage.find((c) => c.id === aliasB.id)).toBeUndefined(); // no Dec payments/txs on aliasB alone

    // Reconciliation matches aliasA payment against canonical 7741 transaction.
    const recon = await runReconciliation(f.users.admin.auth, { companyId: f.companyId, autoConfirm: false });
    expect(recon.suggested).toBeGreaterThanOrEqual(1);
    const match = await prisma.reconciliationMatch.findFirstOrThrow({ where: { paymentId: payment.id } });
    const confirmed = await confirmMatch(f.users.admin.auth, match.id);
    expect(confirmed.status).toBe("CONFIRMED");
  });

  it("reprocesses a pending inbox statement and removes the placeholder", async () => {
    await prisma.bankAccount.update({ where: { id: f.bankAccountId }, data: { last4: "2468" } });
    const csv = "Bank Account,Transaction Date,Transaction Description,Amount,Balance\n2468,12/04/2026,TEST DEBIT,-50.00,950.00\n";
    const pending = await saveUnidentifiedStatement(f.users.admin.auth, {
      companyId: f.companyId,
      periodStart: new Date("2026-12-01T00:00:00Z"),
      periodEnd: new Date("2026-12-31T23:59:59Z"),
      fileName: "pending-combined.csv",
      storedPath: await (async () => {
        const { saveUpload } = await import("@/server/storage");
        return (await saveUpload(Buffer.from(csv), "pending-combined.csv", "statements")).storedPath;
      })(),
      fileHash: (await import("node:crypto")).createHash("sha256").update(Buffer.from(csv)).digest("hex"),
      notes: "Pending combined",
    });

    const res = await reprocessStatement(new NextRequest("http://localhost/reprocess", { method: "POST" }), {
      params: Promise.resolve({ id: pending.statementId }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).data).toMatchObject({ imported: 1, accountCount: 1 });
    expect(await prisma.bankStatement.findUnique({ where: { id: pending.statementId } })).toBeNull();
    expect(await prisma.bankTransaction.count({ where: { bankAccountId: f.bankAccountId } })).toBe(1);
  });

  it("returns more than 200 unmatched transactions in getReconciliationOverview", async () => {
    const stmt = await prisma.bankStatement.create({
      data: {
        bankAccountId: f.bankAccountId,
        periodStart: new Date("2026-12-01T00:00:00Z"),
        periodEnd: new Date("2026-12-31T23:59:59Z"),
        fileName: "many.csv",
        fileHash: "many-rows-hash",
        status: "IMPORTED",
      },
    });
    await prisma.bankTransaction.createMany({
      data: Array.from({ length: 225 }, (_, i) => ({
        statementId: stmt.id,
        bankAccountId: f.bankAccountId,
        transactionDate: new Date("2026-12-05T12:00:00Z"),
        description: `Row ${i}`,
        rawDescription: `Row ${i}`,
        debitCents: 1000 + i,
        creditCents: 0,
        fingerprint: `fp-many-${i}`,
      })),
    });
    const overview = await getReconciliationOverview(f.users.admin.auth, f.companyId);
    expect(overview.unmatched).toHaveLength(225);
  });
});
