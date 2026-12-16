import { beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/db";
import { cleanCompanyData } from "@/server/services/admin";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";

let fixture: BaseFixture;

beforeEach(async () => {
  await resetDb();
  fixture = await seedBase();
});

describe("company data cleanup", () => {
  it("requires exact confirmation and clears business data while keeping access and settings", async () => {
    const employee = await prisma.employee.create({
      data: { employeeNumber: "EMP-TEST-1", name: "Test Employee", storeId: fixture.storeA.id, employmentStartDate: new Date("2026-01-01") },
    });
    const salaryImport = await prisma.salaryImport.create({
      data: {
        companyId: fixture.companyId,
        storeId: fixture.storeA.id,
        fileName: "salary.csv",
        fileHash: "cleanup-salary-hash",
        periodYear: 2026,
        periodMonth: 11,
      },
    });
    const salaryRecord = await prisma.salaryRecord.create({
      data: {
        employeeId: employee.id,
        storeId: fixture.storeA.id,
        periodYear: 2026,
        periodMonth: 11,
        netSalaryCents: 20_000,
        dueDate: new Date("2026-11-30"),
        importId: salaryImport.id,
      },
    });
    const payable = await prisma.payable.create({
      data: {
        companyId: fixture.companyId,
        storeId: fixture.storeA.id,
        categoryId: fixture.categories.RENT,
        vendorId: fixture.vendorId,
        salaryRecordId: salaryRecord.id,
        billingYear: 2026,
        billingMonth: 11,
        dueDate: new Date("2026-11-30"),
        description: "Test rent bill",
        originalAmountCents: 10_000,
        totalAmountCents: 10_000,
      },
    });
    const payment = await prisma.payment.create({
      data: {
        reference: "PMT-CLEANUP-TEST",
        companyId: fixture.companyId,
        method: "ACH",
        paymentDate: new Date("2026-11-15"),
        amountCents: 10_000,
        bankAccountId: fixture.bankAccountId,
        allocations: { create: { payableId: payable.id, amountCents: 10_000 } },
      },
    });
    const recurring = await prisma.recurringExpenseTemplate.create({
      data: { companyId: fixture.companyId, storeId: fixture.storeA.id, categoryId: fixture.categories.RENT, name: "Monthly Rent", startDate: new Date("2026-01-01") },
    });
    const statement = await prisma.bankStatement.create({
      data: {
        bankAccountId: fixture.bankAccountId,
        periodStart: new Date("2026-11-01"),
        periodEnd: new Date("2026-11-30"),
        fileName: "statement.csv",
        fileHash: "cleanup-statement-hash",
      },
    });
    const transaction = await prisma.bankTransaction.create({
      data: {
        statementId: statement.id,
        bankAccountId: fixture.bankAccountId,
        transactionDate: new Date("2026-11-15"),
        description: "Test payment",
        debitCents: 10_000,
        fingerprint: "cleanup-transaction-fingerprint",
      },
    });
    const match = await prisma.reconciliationMatch.create({
      data: { paymentId: payment.id, payableId: payable.id, bankTransactionId: transaction.id, amountCents: 10_000 },
    });
    await prisma.reconciliationAllocation.create({
      data: { matchId: match.id, bankTransactionId: transaction.id, paymentId: payment.id, payableId: payable.id, amountCents: 10_000 },
    });
    await prisma.attachment.create({
      data: { entityType: "Payable", entityId: payable.id, payableId: payable.id, fileName: "receipt.pdf", storedPath: "storage/test-uploads/receipt.pdf", mimeType: "application/pdf", sizeBytes: 10 },
    });
    await prisma.notification.create({
      data: { storeId: fixture.storeA.id, payableId: payable.id, type: "OVERDUE_PAYABLE", title: "Overdue", message: "Test" },
    });
    await prisma.systemSetting.create({ data: { key: "test.cleanup.keep", value: "kept", companyId: fixture.companyId, updatedById: fixture.users.admin.id } });

    const storageRoot = path.resolve(process.env.STORAGE_DIR ?? "./storage/uploads");
    mkdirSync(storageRoot, { recursive: true });
    const statementPath = path.join(storageRoot, "cleanup-statement.csv");
    const salaryPath = path.join(storageRoot, "cleanup-salary.csv");
    writeFileSync(statementPath, "Date,Description,Debit,Credit\n");
    writeFileSync(salaryPath, "Employee Name,Store Name,Net Salary\n");
    await prisma.bankStatement.update({ where: { id: statement.id }, data: { storedPath: path.relative(process.cwd(), statementPath) } });
    await prisma.salaryImport.update({ where: { id: salaryImport.id }, data: { storedPath: path.relative(process.cwd(), salaryPath) } });

    await expect(cleanCompanyData(fixture.users.admin.auth, fixture.companyId, "wrong name")).rejects.toMatchObject({ code: "confirmation_mismatch" });
    expect(await prisma.store.count({ where: { companyId: fixture.companyId } })).toBe(2);

    await prisma.cashReport.create({ data: { storeId: fixture.storeA.id, date: "2026-12-16", cashCents: 10000, updatedBy: "test" } });
    const result = await cleanCompanyData(fixture.users.admin.auth, fixture.companyId, "CLEAR");
    expect(result.counts.cashReports).toBe(1);
    expect(await prisma.cashReport.count()).toBe(0);
    expect(result.counts.stores).toBe(2);
    expect(result.counts.employees).toBe(1);
    expect(result.counts.payables).toBe(1);
    expect(result.counts.payments).toBe(1);
    expect(result.counts.transactions).toBe(1);
    expect(existsSync(statementPath)).toBe(false);
    expect(existsSync(salaryPath)).toBe(false);
    expect(await prisma.company.count({ where: { id: fixture.companyId } })).toBe(1);
    expect(await prisma.user.count()).toBe(4);
    expect(await prisma.role.count()).toBeGreaterThan(0);
    expect(await prisma.expenseCategory.count()).toBe(4);
    expect(await prisma.systemSetting.count({ where: { key: "test.cleanup.keep" } })).toBe(1);
    expect(await prisma.store.count({ where: { companyId: fixture.companyId } })).toBe(0);
    expect(await prisma.employee.count()).toBe(0);
    expect(await prisma.vendor.count({ where: { companyId: fixture.companyId } })).toBe(0);
    expect(await prisma.payable.count({ where: { companyId: fixture.companyId } })).toBe(0);
    expect(await prisma.payment.count({ where: { companyId: fixture.companyId } })).toBe(0);
    expect(await prisma.bankAccount.count({ where: { companyId: fixture.companyId } })).toBe(0);
    expect(await prisma.bankTransaction.count()).toBe(0);
    expect(await prisma.reconciliationMatch.count()).toBe(0);
    expect(await prisma.reconciliationAllocation.count()).toBe(0);
    expect(await prisma.attachment.count()).toBe(0);
    expect(await prisma.notification.count()).toBe(0);
    expect(await prisma.recurringExpenseTemplate.count()).toBe(0);
    expect(await prisma.salaryImport.count()).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: "COMPANY_DATA_CLEANED" } })).toBe(1);
    void recurring;
  });
});
