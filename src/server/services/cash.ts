import type { CashReportStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { accessibleStoreFilter, hasCashPermission, type AuthUser } from "@/lib/auth/access";
import { assertCompanyAccess, assertStoreAccess } from "@/server/access";
import { findValidLink } from "./employee-profile-links";
import { resolveCashPendingNotifications } from "./notifications";
import { writeAudit } from "@/lib/audit";
import { parseAmountToCents } from "@/lib/money";
import { parseDateOnly, toDateInput } from "@/lib/dates";
import { deleteUpload, saveUpload, readUpload } from "@/server/storage";

type Actor = { user: AuthUser } | { token: string };

export function effectiveCashStatus(row: {
  pickedUpAt?: Date | string | null;
  verificationStatus?: CashReportStatus | string | null;
}): CashReportStatus {
  if (row.pickedUpAt || row.verificationStatus === "PICKED_UP") return "PICKED_UP";
  if (row.verificationStatus === "VERIFIED") return "VERIFIED";
  if (row.verificationStatus === "SUBMITTED") return "SUBMITTED";
  return "PENDING";
}

async function scope(actor: Actor, companyId?: string, action: "view" | "create" | "pickup" = "view") {
  if ("user" in actor) {
    if (!hasCashPermission(actor.user, action)) throw new ApiError(403, "You do not have access to this cash action", "forbidden");
    if (!companyId) throw new ApiError(400, "Choose a workspace", "invalid");
    assertCompanyAccess(actor.user, companyId);
    return {
      companyId,
      stores: await prisma.store.findMany({
        where: { companyId, ...accessibleStoreFilter(actor.user) },
        select: { id: true, name: true, status: true },
        orderBy: { name: "asc" },
      }),
      email: actor.user.email,
      userId: actor.user.id,
      employee: actor.user.roleKey === "EMPLOYEE",
    };
  }
  const link = await findValidLink(prisma, actor.token);
  const assignments = await prisma.employeeStoreAssignment.findMany({
    where: {
      employeeId: link.employeeId,
      effectiveFrom: { lte: new Date() },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: new Date() } }],
    },
    select: { storeId: true },
  });
  const ids = [link.employee.storeId, ...assignments.map((a) => a.storeId)].filter((id): id is string => Boolean(id));
  const resolvedCompanyId = link.employee.companyId ?? link.employee.store?.companyId ?? "__none__";
  return {
    companyId: resolvedCompanyId,
    stores: await prisma.store.findMany({
      where: { id: { in: ids }, companyId: resolvedCompanyId },
      select: { id: true, name: true, status: true },
      orderBy: { name: "asc" },
    }),
    email: `employee:${link.employee.employeeNumber}`,
    userId: null,
    employee: true,
  };
}

export function cashBalance(row: { cashCents: number; adnanCents: number; employeeCents: number; expenseCents: number }) {
  return row.cashCents - row.adnanCents - row.employeeCents - row.expenseCents;
}

export interface CashQueryPeriod {
  year?: number | "";
  month?: number | "";
  from?: string;
  to?: string;
  monthString?: string;
  all?: boolean;
}

export function parseCashQueryPeriod(searchParams: URLSearchParams): string | CashQueryPeriod | undefined {
  const from = searchParams.get("from")?.trim() || undefined;
  const to = searchParams.get("to")?.trim() || undefined;
  const yearParam = searchParams.get("year")?.trim();
  const monthParam = searchParams.get("month")?.trim();
  const all = searchParams.get("all") === "1";

  if (from || to) return { from, to };
  if (monthParam && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam)) return monthParam;
  if (all) return { all: true };
  if (yearParam || monthParam) {
    return {
      year: yearParam ? Number(yearParam) : "",
      month: monthParam ? Number(monthParam) : "",
    };
  }
  return undefined;
}

export async function getCash(
  actor: Actor,
  companyId?: string,
  periodOrMonth: string | CashQueryPeriod = toDateInput(new Date()).slice(0, 7),
) {
  let dateWhere: { startsWith?: string; gte?: string; lte?: string } | undefined;
  let resolvedMonth = toDateInput(new Date()).slice(0, 7);

  if (typeof periodOrMonth === "string") {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodOrMonth)) throw new ApiError(400, "Choose a valid month", "invalid");
    dateWhere = { startsWith: periodOrMonth };
    resolvedMonth = periodOrMonth;
  } else if (periodOrMonth.from || periodOrMonth.to) {
    if (periodOrMonth.from && !/^\d{4}-\d{2}-\d{2}$/.test(periodOrMonth.from)) throw new ApiError(400, "Choose a valid start date", "invalid");
    if (periodOrMonth.to && !/^\d{4}-\d{2}-\d{2}$/.test(periodOrMonth.to)) throw new ApiError(400, "Choose a valid end date", "invalid");
    if (periodOrMonth.from) parseDateOnly(periodOrMonth.from);
    if (periodOrMonth.to) parseDateOnly(periodOrMonth.to);
    dateWhere = {
      ...(periodOrMonth.from ? { gte: periodOrMonth.from } : {}),
      ...(periodOrMonth.to ? { lte: periodOrMonth.to } : {}),
    };
    resolvedMonth = (periodOrMonth.from ?? periodOrMonth.to ?? resolvedMonth).slice(0, 7);
  } else if (periodOrMonth.monthString) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodOrMonth.monthString)) throw new ApiError(400, "Choose a valid month", "invalid");
    dateWhere = { startsWith: periodOrMonth.monthString };
    resolvedMonth = periodOrMonth.monthString;
  } else if (!periodOrMonth.all && periodOrMonth.year !== "" && periodOrMonth.year !== undefined) {
    const y = Number(periodOrMonth.year);
    if (!Number.isInteger(y) || y < 2000 || y > 2100) throw new ApiError(400, "Choose a valid year", "invalid");
    if (periodOrMonth.month !== "" && periodOrMonth.month !== undefined) {
      const m = Number(periodOrMonth.month);
      if (!Number.isInteger(m) || m < 1 || m > 12) throw new ApiError(400, "Choose a valid month", "invalid");
      resolvedMonth = `${y}-${String(m).padStart(2, "0")}`;
      dateWhere = { startsWith: resolvedMonth };
    } else {
      resolvedMonth = `${y}-01`;
      dateWhere = { startsWith: `${y}-` };
    }
  }

  const access = await scope(actor, companyId);
  const storeIds = access.stores.map((s) => s.id);
  const [reports, posImports] = await Promise.all([
    prisma.cashReport.findMany({
      where: {
        storeId: { in: storeIds },
        ...(dateWhere ? { date: dateWhere } : {}),
      },
      include: {
        store: { select: { name: true } },
        posImport: { select: { id: true, fileName: true, createdAt: true } },
        receipts: {
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            fileName: true,
            mimeType: true,
            sizeBytes: true,
            label: true,
            amountCents: true,
            uploadedBy: true,
            createdAt: true,
          },
        },
      },
      orderBy: [{ date: "desc" }, { store: { name: "asc" } }],
    }),
    "user" in actor && !access.employee
      ? prisma.cashPosImport.findMany({
          where: { companyId: access.companyId },
          orderBy: { createdAt: "desc" },
          take: 10,
          select: {
            id: true,
            fileName: true,
            periodFrom: true,
            periodTo: true,
            totalRows: true,
            processedCashRows: true,
            skippedRows: true,
            storeDayCount: true,
            totalCashCents: true,
            notificationsSent: true,
            uploadedByEmail: true,
            createdAt: true,
          },
        })
      : Promise.resolve([]),
  ]);

  return {
    stores: access.stores,
    reports: reports.map((r) => ({ ...r, verificationStatus: effectiveCashStatus(r) })),
    posImports,
    month: resolvedMonth,
  };
}

export async function saveCash(actor: Actor, input: Record<string, unknown>) {
  const actionType = typeof input.action === "string" ? input.action : "save";
  const isManagerLifecycle = actionType === "pickup" || actionType === "verify" || actionType === "reopen";
  if (isManagerLifecycle && "token" in actor) {
    throw new ApiError(403, "Only administrators can change verification or pickup status", "forbidden");
  }
  const access = await scope(
    actor,
    typeof input.companyId === "string" ? input.companyId : undefined,
    isManagerLifecycle ? "pickup" : "create",
  );
  if (typeof input.storeId !== "string" || !access.stores.some((s) => s.id === input.storeId && s.status === "ACTIVE")) {
    throw new ApiError(403, "Choose an assigned active store", "forbidden");
  }
  if ("user" in actor) assertStoreAccess(actor.user, input.storeId);
  if (typeof input.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
    throw new ApiError(400, "Choose a valid date", "invalid");
  }
  parseDateOnly(input.date);
  const today = toDateInput(new Date());
  if (input.date > today) {
    throw new ApiError(400, "Employees can report dates in the current month through today", "invalid_date");
  }

  const storeId = input.storeId;
  const date = input.date;
  const notes = typeof input.notes === "string" ? input.notes.trim() : "";
  if (notes.length > 2000) throw new ApiError(400, "Notes must be at most 2,000 characters", "invalid");

  let shouldResolvePending = false;
  const result = await prisma.$transaction(async (tx) => {
    if ("token" in actor) await findValidLink(tx, actor.token, true);
    // Serialize reports for this store, including first creation and verification/pickup.
    await tx.$queryRaw`SELECT "id" FROM "Store" WHERE "id" = ${storeId} FOR UPDATE`;
    const before = await tx.cashReport.findUnique({ where: { storeId_date: { storeId, date } } });
    if ((before?.version ?? 0) !== input.version) {
      throw new ApiError(409, "This report changed. Refresh and try again", "conflict");
    }
    const currentStatus = before ? effectiveCashStatus(before) : "PENDING";

    // Allow employees to complete existing POS-imported pending/submitted reports even right after month end,
    // while restricting brand-new manual reports by employees to the current month.
    if (!before && access.employee && !date.startsWith(today.slice(0, 7))) {
      throw new ApiError(400, "Employees can report dates in the current month through today", "invalid_date");
    }

    let after;
    if (isManagerLifecycle) {
      if (!before) throw new ApiError(404, "Save a report before changing status", "not_found");
      if (actionType === "reopen") {
        if (!notes) throw new ApiError(400, "Enter a reason to reopen this report", "invalid");
        if (currentStatus !== "VERIFIED" && currentStatus !== "PICKED_UP") {
          throw new ApiError(409, "Only verified or picked-up reports can be reopened", "conflict");
        }
        after = await tx.cashReport.update({
          where: { id: before.id },
          data: {
            pickedUpAt: null,
            pickedUpBy: null,
            verifiedAt: null,
            verifiedBy: null,
            verificationStatus: before.submittedAt ? "SUBMITTED" : "PENDING",
            version: { increment: 1 },
            updatedBy: access.email,
          },
        });
      } else if (actionType === "verify") {
        if (currentStatus === "VERIFIED" || currentStatus === "PICKED_UP") {
          throw new ApiError(409, "This report is already verified", "conflict");
        }
        const now = new Date();
        after = await tx.cashReport.update({
          where: { id: before.id },
          data: {
            verificationStatus: "VERIFIED",
            verifiedAt: now,
            verifiedBy: access.email,
            submittedAt: before.submittedAt ?? now,
            submittedBy: before.submittedBy ?? access.email,
            version: { increment: 1 },
            updatedBy: access.email,
          },
        });
        shouldResolvePending = true;
      } else {
        if (currentStatus === "PICKED_UP") {
          throw new ApiError(409, "Pickup status already changed", "conflict");
        }
        const now = new Date();
        after = await tx.cashReport.update({
          where: { id: before.id },
          data: {
            verificationStatus: "PICKED_UP",
            pickedUpAt: now,
            pickedUpBy: access.email,
            verifiedAt: before.verifiedAt ?? now,
            verifiedBy: before.verifiedBy ?? access.email,
            submittedAt: before.submittedAt ?? now,
            submittedBy: before.submittedBy ?? access.email,
            version: { increment: 1 },
            updatedBy: access.email,
          },
        });
        shouldResolvePending = true;
      }
    } else {
      if (currentStatus === "VERIFIED" || currentStatus === "PICKED_UP") {
        throw new ApiError(409, "This cash was verified or picked up. Ask an administrator to reopen the report", "locked");
      }
      const amount = (key: string) => {
        if (typeof input[key] !== "string") throw new ApiError(400, "Enter valid cash amounts", "invalid");
        try {
          return parseAmountToCents(input[key] as string);
        } catch {
          throw new ApiError(400, "Enter nonnegative amounts with at most two decimal places", "invalid");
        }
      };
      const values = {
        cashCents: amount("cash"),
        adnanCents: amount("adnan"),
        employeeCents: amount("employee"),
        expenseCents: amount("expense"),
        countedCents: input.counted === "" || input.counted == null ? null : amount("counted"),
        notes,
        updatedBy: access.email,
      };
      if (cashBalance(values) < 0) {
        throw new ApiError(400, "Withdrawals cannot exceed cash received", "invalid");
      }
      if (
        (values.adnanCents + values.employeeCents + values.expenseCents > 0 ||
          (values.countedCents !== null && values.countedCents !== cashBalance(values))) &&
        !notes
      ) {
        throw new ApiError(400, "Explain withdrawals, loans, or count differences in the notes", "invalid");
      }
      const markSubmitted = actionType === "submit" || access.employee || input.submit === true;
      const now = new Date();
      const nextStatus: CashReportStatus = markSubmitted ? "SUBMITTED" : currentStatus;
      if (nextStatus === "SUBMITTED") shouldResolvePending = true;

      after = before
        ? await tx.cashReport.update({
            where: { id: before.id },
            data: {
              ...values,
              verificationStatus: nextStatus,
              ...(nextStatus === "SUBMITTED"
                ? { submittedAt: now, submittedBy: access.email }
                : {}),
              version: { increment: 1 },
            },
          })
        : await tx.cashReport.create({
            data: {
              ...values,
              storeId,
              date,
              verificationStatus: nextStatus,
              ...(nextStatus === "SUBMITTED"
                ? { submittedAt: now, submittedBy: access.email }
                : {}),
            },
          });
    }

    await writeAudit(
      {
        userId: access.userId,
        userEmail: access.email,
        action: isManagerLifecycle ? `CASH_${actionType.toUpperCase()}` : "CASH_REPORT_SAVED",
        entityType: "CashReport",
        entityId: after.id,
        before,
        after,
        reason: isManagerLifecycle ? notes : undefined,
      },
      tx,
    );
    return after;
  });

  if (shouldResolvePending) {
    await resolveCashPendingNotifications(result.id).catch(() => undefined);
  }
  return result;
}

export async function addCashReceipt(
  user: AuthUser,
  reportId: string,
  file: { fileName: string; buffer: Buffer },
  meta: { label?: string; amount?: string },
) {
  if (!hasCashPermission(user, "create") && !hasCashPermission(user, "pickup")) {
    throw new ApiError(403, "You do not have permission to upload cash receipts", "forbidden");
  }
  const report = await prisma.cashReport.findUnique({
    where: { id: reportId },
    include: { store: { select: { companyId: true, status: true } } },
  });
  if (!report) throw new ApiError(404, "Cash report not found", "not_found");
  assertCompanyAccess(user, report.store.companyId);
  assertStoreAccess(user, report.storeId);

  const status = effectiveCashStatus(report);
  if ((status === "VERIFIED" || status === "PICKED_UP") && !hasCashPermission(user, "pickup")) {
    throw new ApiError(409, "This report is verified or picked up. Ask an administrator to reopen it before editing receipts", "locked");
  }

  const extension = file.fileName.split(".").pop()?.toLowerCase();
  const mimeType =
    extension === "pdf" && file.buffer.subarray(0, 5).toString() === "%PDF-"
      ? "application/pdf"
      : extension === "png" && file.buffer.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
        ? "image/png"
        : (extension === "jpg" || extension === "jpeg") && file.buffer.subarray(0, 3).toString("hex") === "ffd8ff"
          ? "image/jpeg"
          : null;
  if (!mimeType) {
    throw new ApiError(400, "Upload a valid PDF, PNG, or JPEG receipt", "invalid_receipt");
  }

  const label = (meta.label ?? "").trim().slice(0, 120);
  let amountCents: number | null = null;
  if (meta.amount && meta.amount.trim() !== "") {
    try {
      amountCents = parseAmountToCents(meta.amount.trim());
    } catch {
      throw new ApiError(400, "Enter a valid nonnegative receipt amount", "invalid");
    }
  }

  const saved = await saveUpload(file.buffer, file.fileName, "cash-receipts");
  try {
    return await prisma.$transaction(async (tx) => {
      const receipt = await tx.cashReceipt.create({
        data: {
          cashReportId: report.id,
          fileName: file.fileName,
          storedPath: saved.storedPath,
          mimeType,
          sizeBytes: file.buffer.length,
          sha256: saved.hash,
          label,
          amountCents,
          uploadedBy: user.email,
          uploadedById: user.id,
        },
      });
      await writeAudit(
        {
          userId: user.id,
          userEmail: user.email,
          action: "CASH_RECEIPT_UPLOADED",
          entityType: "CashReceipt",
          entityId: receipt.id,
          after: { cashReportId: report.id, fileName: file.fileName, label, amountCents },
        },
        tx,
      );
      return receipt;
    });
  } catch (error) {
    await deleteUpload(saved.storedPath).catch(() => undefined);
    throw error;
  }
}

export async function getCashReceiptFile(user: AuthUser, reportId: string, receiptId: string) {
  if (!hasCashPermission(user, "view")) {
    throw new ApiError(403, "You do not have permission to view cash receipts", "forbidden");
  }
  const receipt = await prisma.cashReceipt.findFirst({
    where: { id: receiptId, cashReportId: reportId },
    include: { cashReport: { include: { store: { select: { companyId: true } } } } },
  });
  if (!receipt) throw new ApiError(404, "Receipt not found", "not_found");
  assertCompanyAccess(user, receipt.cashReport.store.companyId);
  assertStoreAccess(user, receipt.cashReport.storeId);
  const bytes = await readUpload(receipt.storedPath).catch(() => null);
  if (!bytes) throw new ApiError(404, "Receipt file not found", "not_found");
  return { receipt, bytes };
}

export async function removeCashReceipt(user: AuthUser, reportId: string, receiptId: string) {
  if (!hasCashPermission(user, "create") && !hasCashPermission(user, "pickup")) {
    throw new ApiError(403, "You do not have permission to delete cash receipts", "forbidden");
  }
  const receipt = await prisma.cashReceipt.findFirst({
    where: { id: receiptId, cashReportId: reportId },
    include: { cashReport: { include: { store: { select: { companyId: true } } } } },
  });
  if (!receipt) throw new ApiError(404, "Receipt not found", "not_found");
  assertCompanyAccess(user, receipt.cashReport.store.companyId);
  assertStoreAccess(user, receipt.cashReport.storeId);
  const status = effectiveCashStatus(receipt.cashReport);
  if ((status === "VERIFIED" || status === "PICKED_UP") && !hasCashPermission(user, "pickup")) {
    throw new ApiError(409, "Cannot remove receipts on a verified or picked-up report", "locked");
  }

  await prisma.$transaction(async (tx) => {
    await tx.cashReceipt.delete({ where: { id: receipt.id } });
    await writeAudit(
      {
        userId: user.id,
        userEmail: user.email,
        action: "CASH_RECEIPT_DELETED",
        entityType: "CashReceipt",
        entityId: receipt.id,
        before: { cashReportId: reportId, fileName: receipt.fileName, label: receipt.label },
      },
      tx,
    );
  });
  await deleteUpload(receipt.storedPath).catch(() => undefined);
  return { id: receipt.id };
}
