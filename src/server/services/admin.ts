import { rm } from "fs/promises";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import type { AuthUser } from "@/lib/auth/access";
import { safeUploadPath } from "@/server/storage";

export async function getCleanupSummary(companyId: string) {
  const workspace = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
  if (!workspace) throw new ApiError(404, "Workspace not found", "not_found");
  const [stores, employees, vendors, recurring, payables, payments, bankAccounts, salaryImports, importDrafts, cashReports] = await Promise.all([
    prisma.store.count({ where: { companyId } }),
    prisma.employee.count({ where: { OR: [{ store: { companyId } }, { storeAssignments: { some: { store: { companyId } } } }, { salaryRecords: { some: { store: { companyId } } } }, { payables: { some: { companyId } } }, { payments: { some: { companyId } } }] } }),
    prisma.vendor.count({ where: { companyId } }),
    prisma.recurringExpenseTemplate.count({ where: { companyId } }),
    prisma.payable.count({ where: { companyId } }),
    prisma.payment.count({ where: { companyId } }),
    prisma.bankAccount.count({ where: { companyId } }),
    prisma.salaryImport.count({ where: { companyId } }),
    prisma.importDraft.count({ where: { companyId } }),
    prisma.cashReport.count({ where: { store: { companyId } } }),
  ]);
  const [statements, transactions] = await Promise.all([
    prisma.bankStatement.count({ where: { bankAccount: { companyId } } }),
    prisma.bankTransaction.count({ where: { bankAccount: { companyId } } }),
  ]);
  return { counts: { stores, employees, vendors, recurring, payables, payments, bankAccounts, statements, transactions, salaryImports, importDrafts, cashReports } };
}

export async function cleanCompanyData(auth: AuthUser, companyId: string, confirmation: string) {
  const summary = await getCleanupSummary(companyId);
  if (confirmation !== "CLEAR") {
    throw new ApiError(400, "Type CLEAR to confirm", "confirmation_mismatch");
  }

  const removed = await prisma.$transaction(async (tx) => {
    const storeRows = await tx.store.findMany({ where: { companyId }, select: { id: true } });
    const storeIds = storeRows.map(({ id }) => id);
    const bankAccounts = await tx.bankAccount.findMany({ where: { companyId }, select: { id: true } });
    const bankAccountIds = bankAccounts.map(({ id }) => id);
    const payableRows = await tx.payable.findMany({ where: { companyId }, select: { id: true } });
    const payableIds = payableRows.map(({ id }) => id);
    const paymentRows = await tx.payment.findMany({ where: { companyId }, select: { id: true } });
    const paymentIds = paymentRows.map(({ id }) => id);
    const templates = await tx.recurringExpenseTemplate.findMany({ where: { companyId }, select: { id: true } });
    const templateIds = templates.map(({ id }) => id);
    const employees = await tx.employee.findMany({
      where: {
        OR: [
          ...(storeIds.length ? [{ storeId: { in: storeIds } }, { storeAssignments: { some: { storeId: { in: storeIds } } } }, { salaryRecords: { some: { storeId: { in: storeIds } } } }] : []),
          { payables: { some: { companyId } } },
          { payments: { some: { companyId } } },
        ],
      },
      select: { id: true },
    });
    const employeeIds = employees.map(({ id }) => id);
    const imports = await tx.salaryImport.findMany({ where: { companyId }, select: { id: true, storedPath: true } });
    const statements = bankAccountIds.length
      ? await tx.bankStatement.findMany({ where: { bankAccountId: { in: bankAccountIds } }, select: { id: true, storedPath: true } })
      : [];
    const transactionIds = bankAccountIds.length
      ? (await tx.bankTransaction.findMany({ where: { bankAccountId: { in: bankAccountIds } }, select: { id: true } })).map(({ id }) => id)
      : [];
    const attachmentWhere = {
      OR: [
        ...(payableIds.length ? [{ payableId: { in: payableIds } }] : []),
        ...(paymentIds.length ? [{ paymentId: { in: paymentIds } }] : []),
        ...(templateIds.length ? [{ recurringTemplateId: { in: templateIds } }] : []),
      ],
    };
    const attachmentPaths = (payableIds.length || paymentIds.length || templateIds.length)
      ? (await tx.attachment.findMany({ where: attachmentWhere, select: { storedPath: true } })).map(({ storedPath }) => storedPath)
      : [];
    const filePaths = [
      ...imports.map(({ storedPath }) => storedPath),
      ...statements.map(({ storedPath }) => storedPath),
      ...attachmentPaths,
    ].filter((value): value is string => Boolean(value));

    const notifications = await tx.notification.deleteMany({
      where: { OR: [...(storeIds.length ? [{ storeId: { in: storeIds } }] : []), ...(payableIds.length ? [{ payableId: { in: payableIds } }] : [])] },
    });
    await tx.reconciliationException.deleteMany({ where: { companyId } });
    const reconciliationLinks = [
      ...(transactionIds.length ? [{ bankTransactionId: { in: transactionIds } }] : []),
      ...(paymentIds.length ? [{ paymentId: { in: paymentIds } }] : []),
      ...(payableIds.length ? [{ payableId: { in: payableIds } }] : []),
    ];
    if (reconciliationLinks.length) {
      await tx.reconciliationAllocation.deleteMany({ where: { OR: reconciliationLinks } });
      await tx.reconciliationMatch.deleteMany({ where: { OR: reconciliationLinks } });
    }
    if (payableIds.length || paymentIds.length) {
      await tx.paymentAllocation.deleteMany({ where: { OR: [...(payableIds.length ? [{ payableId: { in: payableIds } }] : []), ...(paymentIds.length ? [{ paymentId: { in: paymentIds } }] : [])] } });
    }
    if (payableIds.length) await tx.payableAdjustment.deleteMany({ where: { payableId: { in: payableIds } } });
    if (payableIds.length || paymentIds.length || templateIds.length) await tx.attachment.deleteMany({ where: attachmentWhere });
    const salaryRecords = storeIds.length
      ? await tx.salaryRecord.deleteMany({ where: { storeId: { in: storeIds } } })
      : { count: 0 };
    const recurring = await tx.recurringExpenseTemplate.deleteMany({ where: { companyId } });
    const paymentsDeleted = await tx.payment.deleteMany({ where: { companyId } });
    const payablesDeleted = await tx.payable.deleteMany({ where: { companyId } });
    const salaryImports = await tx.salaryImport.deleteMany({ where: { companyId } });
    const importDrafts = await tx.importDraft.deleteMany({ where: { companyId } });
    if (transactionIds.length) await tx.bankTransaction.deleteMany({ where: { id: { in: transactionIds } } });
    if (bankAccountIds.length) {
      await tx.bankStatement.deleteMany({ where: { bankAccountId: { in: bankAccountIds } } });
      await tx.bankAccount.deleteMany({ where: { id: { in: bankAccountIds } } });
    }
    if (storeIds.length) await tx.employeeStoreAssignment.deleteMany({ where: { storeId: { in: storeIds } } });
    const employeesDeleted = employeeIds.length ? await tx.employee.deleteMany({
        where: {
          id: { in: employeeIds },
          salaryRecords: { none: {} },
          payables: { none: {} },
          payments: { none: {} },
          storeAssignments: { none: {} },
        },
      }) : { count: 0 };
    const vendors = await tx.vendor.deleteMany({ where: { companyId } });
    await tx.cashPosTransaction.deleteMany({ where: { storeId: { in: storeIds } } });
    await tx.cashOpeningBalance.deleteMany({ where: { storeId: { in: storeIds } } });
    const cashReports = await tx.cashReport.deleteMany({ where: { storeId: { in: storeIds } } });
    const storesDeleted = await tx.store.deleteMany({ where: { companyId } });
    return {
      counts: {
        cashReports: cashReports.count,
        stores: storesDeleted.count,
        employees: employeesDeleted.count,
        vendors: vendors.count,
        recurring: recurring.count,
        payables: payablesDeleted.count,
        payments: paymentsDeleted.count,
        bankAccounts: bankAccountIds.length,
        statements: statements.length,
        transactions: transactionIds.length,
        salaryRecords: salaryRecords.count,
        salaryImports: salaryImports.count,
        importDrafts: importDrafts.count,
        notifications: notifications.count,
      },
      filePaths,
    };
  }, { maxWait: 10_000, timeout: 60_000 });

  const deletedFiles = await Promise.all(removed.filePaths.map(async (storedPath) => {
    const absolute = safeUploadPath(storedPath);
    if (!absolute) return false;
    try {
      await rm(absolute, { force: true });
      return true;
    } catch {
      return false;
    }
  }));

  await writeAudit({
    userId: auth.id,
    userEmail: auth.email,
    action: "COMPANY_DATA_CLEANED",
    entityType: "Company",
    entityId: companyId,
    before: summary.counts,
    after: { ...removed.counts, deletedFiles: deletedFiles.filter(Boolean).length },
    reason: "Admin confirmed workspace data cleanup by typing CLEAR",
  });

  return { counts: removed.counts, deletedFiles: deletedFiles.filter(Boolean).length };
}
