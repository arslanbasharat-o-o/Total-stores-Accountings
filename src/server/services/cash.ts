import { randomUUID } from "node:crypto";
import {
  buildCashLedger,
  parseCashEntries,
  readCashEntries,
  cashReportDelta,
  type CashEntry,
} from "@/lib/cash-ledger";
import {
  encryptPrivateBuffer,
  decryptPrivateBuffer,
} from "@/server/security/private-fields";
import type { CashReportStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import {
  accessibleStoreFilter,
  hasCashPermission,
  type AuthUser,
} from "@/lib/auth/access";
import { assertCompanyAccess, assertStoreAccess } from "@/server/access";
import { findValidLink } from "./employee-profile-links";
import { resolveCashPendingNotifications } from "./notifications";
import { writeAudit } from "@/lib/audit";
import { parseAmountToCents } from "@/lib/money";
import { parseDateOnly, toDateInput } from "@/lib/dates";
import { deleteUpload, saveUpload, readUpload } from "@/server/storage";

export type Actor = { user: AuthUser } | { token: string };

function collectionSignature(e: CashEntry): string {
  return JSON.stringify([
    e.id,
    e.type,
    e.amountCents,
    e.memo,
    e.category,
    e.person,
    e.reference,
    e.treatment,
    e.loanId,
    e.receiptId ?? "",
  ]);
}

export function effectiveCashStatus(row: {
  pickedUpAt?: Date | string | null;
  verificationStatus?: CashReportStatus | string | null;
}): CashReportStatus {
  if (row.pickedUpAt || row.verificationStatus === "PICKED_UP")
    return "PICKED_UP";
  if (row.verificationStatus === "VERIFIED") return "VERIFIED";
  if (row.verificationStatus === "SUBMITTED") return "SUBMITTED";
  return "PENDING";
}

export async function cashScope(
  actor: Actor,
  companyId?: string,
  action: "view" | "create" | "pickup" = "view",
) {
  if ("user" in actor) {
    if (!hasCashPermission(actor.user, action))
      throw new ApiError(
        403,
        "You do not have access to this cash action",
        "forbidden",
      );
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
  const ids = [
    link.employee.storeId,
    ...assignments.map((a) => a.storeId),
  ].filter((id): id is string => Boolean(id));
  const resolvedCompanyId =
    link.employee.companyId ?? link.employee.store?.companyId ?? "__none__";
  return {
    companyId: resolvedCompanyId,
    stores: await prisma.store.findMany({
      where: {
        id: { in: ids },
        companyId: resolvedCompanyId,
        status: "ACTIVE",
      },
      select: { id: true, name: true, status: true },
      orderBy: { name: "asc" },
    }),
    email: `employee:${link.employee.employeeNumber}`,
    userId: null,
    employee: true,
  };
}

export function cashBalance(row: {
  cashCents: number;
  adnanCents: number;
  employeeCents: number;
  expenseCents: number;
}) {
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

export function parseCashQueryPeriod(
  searchParams: URLSearchParams,
): string | CashQueryPeriod | undefined {
  const from = searchParams.get("from")?.trim() || undefined;
  const to = searchParams.get("to")?.trim() || undefined;
  const yearParam = searchParams.get("year")?.trim();
  const monthParam = searchParams.get("month")?.trim();
  const all = searchParams.get("all") === "1";

  if (from || to) return { from, to };
  if (monthParam && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam))
    return monthParam;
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
  let dateWhere:
    { startsWith?: string; gte?: string; lte?: string } | undefined;
  let resolvedMonth = toDateInput(new Date()).slice(0, 7);

  if (typeof periodOrMonth === "string") {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodOrMonth))
      throw new ApiError(400, "Choose a valid month", "invalid");
    dateWhere = { startsWith: periodOrMonth };
    resolvedMonth = periodOrMonth;
  } else if (periodOrMonth.from || periodOrMonth.to) {
    if (periodOrMonth.from && !/^\d{4}-\d{2}-\d{2}$/.test(periodOrMonth.from))
      throw new ApiError(400, "Choose a valid start date", "invalid");
    if (periodOrMonth.to && !/^\d{4}-\d{2}-\d{2}$/.test(periodOrMonth.to))
      throw new ApiError(400, "Choose a valid end date", "invalid");
    if (periodOrMonth.from) parseDateOnly(periodOrMonth.from);
    if (periodOrMonth.to) parseDateOnly(periodOrMonth.to);
    dateWhere = {
      ...(periodOrMonth.from ? { gte: periodOrMonth.from } : {}),
      ...(periodOrMonth.to ? { lte: periodOrMonth.to } : {}),
    };
    resolvedMonth = (
      periodOrMonth.from ??
      periodOrMonth.to ??
      resolvedMonth
    ).slice(0, 7);
  } else if (periodOrMonth.monthString) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodOrMonth.monthString))
      throw new ApiError(400, "Choose a valid month", "invalid");
    dateWhere = { startsWith: periodOrMonth.monthString };
    resolvedMonth = periodOrMonth.monthString;
  } else if (
    !periodOrMonth.all &&
    periodOrMonth.year !== "" &&
    periodOrMonth.year !== undefined
  ) {
    const y = Number(periodOrMonth.year);
    if (!Number.isInteger(y) || y < 2000 || y > 2100)
      throw new ApiError(400, "Choose a valid year", "invalid");
    if (periodOrMonth.month !== "" && periodOrMonth.month !== undefined) {
      const m = Number(periodOrMonth.month);
      if (!Number.isInteger(m) || m < 1 || m > 12)
        throw new ApiError(400, "Choose a valid month", "invalid");
      resolvedMonth = `${y}-${String(m).padStart(2, "0")}`;
      dateWhere = { startsWith: resolvedMonth };
    } else {
      resolvedMonth = `${y}-12`;
      dateWhere = { startsWith: `${y}-` };
    }
  }

  const access = await cashScope(actor, companyId);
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
          where: {
            companyId: access.companyId,
            ...(accessibleStoreFilter(actor.user).id
              ? { uploadedById: actor.user.id }
              : {}),
          },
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

  const periodEnd =
    dateWhere?.lte ??
    (dateWhere?.startsWith
      ? new Date(
          Date.UTC(
            Number(resolvedMonth.slice(0, 4)),
            Number(resolvedMonth.slice(5, 7)),
            0,
          ),
        )
          .toISOString()
          .slice(0, 10)
      : toDateInput(new Date()));
  const asOf =
    periodEnd < toDateInput(new Date()) ? periodEnd : toDateInput(new Date());
  const [history, openings] = await Promise.all([
    prisma.cashReport.findMany({
      where: { storeId: { in: storeIds }, date: { lte: asOf } },
    }),
    prisma.cashOpeningBalance.findMany({
      where: { storeId: { in: storeIds } },
    }),
  ]);
  const ledger = buildCashLedger(history, openings, access.stores, asOf);
  return {
    stores: access.stores,
    ledger: ledger.summaries,
    asOf,
    reports: reports.map((r) => ({
      ...r,
      verificationStatus: effectiveCashStatus(r),
      ...ledger.byReport.get(r.id),
    })),
    posImports,
    month: resolvedMonth,
  };
}

export async function saveCash(actor: Actor, input: Record<string, unknown>) {
  const actionType = typeof input.action === "string" ? input.action : "save";
  const collectionOnly = actionType === "collect";
  const isManagerLifecycle =
    actionType === "pickup" ||
    actionType === "verify" ||
    actionType === "reopen";
  if ((isManagerLifecycle || collectionOnly) && "token" in actor) {
    throw new ApiError(
      403,
      "Only administrators can change verification or pickup status",
      "forbidden",
    );
  }
  const access = await cashScope(
    actor,
    typeof input.companyId === "string" ? input.companyId : undefined,
    isManagerLifecycle || collectionOnly ? "pickup" : "create",
  );
  if (
    typeof input.storeId !== "string" ||
    !access.stores.some((s) => s.id === input.storeId && s.status === "ACTIVE")
  ) {
    throw new ApiError(403, "Choose an assigned active store", "forbidden");
  }
  if ("user" in actor) assertStoreAccess(actor.user, input.storeId);
  if (
    typeof input.date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(input.date)
  ) {
    throw new ApiError(400, "Choose a valid date", "invalid");
  }
  parseDateOnly(input.date);
  const today = toDateInput(new Date());
  if (input.date > today) {
    throw new ApiError(
      400,
      "Employees can report dates in the current month through today",
      "invalid_date",
    );
  }

  const storeId = input.storeId;
  const date = input.date;
  const notes = typeof input.notes === "string" ? input.notes.trim() : "";
  if (notes.length > 2000)
    throw new ApiError(
      400,
      "Notes must be at most 2,000 characters",
      "invalid",
    );

  let shouldResolvePending = false;
  const result = await prisma.$transaction(async (tx) => {
    if ("token" in actor) await findValidLink(tx, actor.token, true);
    // Serialize reports for this store, including first creation and verification/pickup.
    await tx.$queryRaw`SELECT "id" FROM "Store" WHERE "id" = ${storeId} FOR UPDATE`;
    const before = await tx.cashReport.findUnique({
      where: { storeId_date: { storeId, date } },
    });
    if ((before?.version ?? 0) !== input.version) {
      throw new ApiError(
        409,
        "This report changed. Refresh and try again",
        "conflict",
      );
    }
    if (collectionOnly) {
      if (
        before?.countedCents != null &&
        (input.collectionCount === undefined || input.collectionCount === "")
      )
        throw new ApiError(
          400,
          "Enter the physical closing count after collection; the earlier staff count will remain in audit history",
          "invalid",
        );
      if (before && !before.ledgerVersion)
        throw new ApiError(
          400,
          "Convert the legacy report to an itemized report before adding a collection on this date",
          "invalid",
        );
      input = {
        ...input,
        cash: ((before?.cashCents ?? 0) / 100).toFixed(2),
        counted: input.collectionCount ?? "",
        entries: [
          ...readCashEntries(before?.entries),
          {
            id: randomUUID(),
            type: "COLLECTION",
            amount: input.collectionAmount,
            person: input.collector,
            memo: notes,
            category: "",
            reference: "",
            treatment: "IDENTIFY_ONLY",
            loanId: "",
          },
        ].map((e) =>
          "amountCents" in e
            ? { ...e, amount: (e.amountCents / 100).toFixed(2) }
            : e,
        ),
      };
    }
    const currentStatus = before ? effectiveCashStatus(before) : "PENDING";

    // Allow employees to complete existing POS-imported pending/submitted reports even right after month end,
    // while restricting brand-new manual reports by employees to the current month.
    if (!before && access.employee && !date.startsWith(today.slice(0, 7))) {
      throw new ApiError(
        400,
        "Employees can report dates in the current month through today",
        "invalid_date",
      );
    }

    let after;
    if (actionType === "pickup" && before?.ledgerVersion) {
      throw new ApiError(
        400,
        "Record a collection amount in the cash lines instead of marking an entire day picked up",
        "invalid",
      );
    }
    if (isManagerLifecycle) {
      if (!before)
        throw new ApiError(
          404,
          "Save a report before changing status",
          "not_found",
        );
      if (actionType === "reopen") {
        if (!notes)
          throw new ApiError(
            400,
            "Enter a reason to reopen this report",
            "invalid",
          );
        if (currentStatus !== "VERIFIED" && currentStatus !== "PICKED_UP") {
          throw new ApiError(
            409,
            "Only verified or picked-up reports can be reopened",
            "conflict",
          );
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
        if (before.ledgerVersion) {
          const opening = await tx.cashOpeningBalance.findUnique({
            where: { storeId },
          });
          if (!opening || opening.date > date || before.countedCents === null)
            throw new ApiError(
              400,
              "Confirm an opening balance and physical count before verification",
              "invalid",
            );
        }
        if (currentStatus === "VERIFIED" || currentStatus === "PICKED_UP") {
          throw new ApiError(
            409,
            "This report is already verified",
            "conflict",
          );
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
        throw new ApiError(
          409,
          "This cash was verified or picked up. Ask an administrator to reopen the report",
          "locked",
        );
      }
      const amount = (key: string) => {
        if (typeof input[key] !== "string")
          throw new ApiError(400, "Enter valid cash amounts", "invalid");
        try {
          return parseAmountToCents(input[key] as string);
        } catch {
          throw new ApiError(
            400,
            "Enter nonnegative amounts with at most two decimal places",
            "invalid",
          );
        }
      };
      if (before?.ledgerVersion && input.entries === undefined)
        throw new ApiError(
          400,
          "Refresh and save the itemized cash lines",
          "invalid",
        );
      let entries: CashEntry[] | undefined;
      if (input.entries !== undefined) {
        try {
          entries = parseCashEntries(input.entries);
        } catch (e) {
          throw new ApiError(
            400,
            e instanceof Error ? e.message : "Invalid cash lines",
            "invalid",
          );
        }
        for (const entry of entries.filter((e) => e.receiptId)) {
          const receipt =
            before &&
            (await tx.cashReceipt.findFirst({
              where: { id: entry.receiptId, cashReportId: before.id },
            }));
          if (!receipt)
            throw new ApiError(
              400,
              "Choose a receipt attached to this cash report",
              "invalid",
            );
        }
        const historical = await tx.cashReport.findMany({
          where: { storeId, id: { not: before?.id ?? "" } },
        });
        const priorLines = historical.flatMap((r) =>
          readCashEntries(r.entries).map((entry) => ({
            ...entry,
            date: r.date,
          })),
        );
        const allLines = [
          ...priorLines,
          ...entries.map((entry) => ({ ...entry, date })),
        ];
        if (new Set(allLines.map((e) => e.id)).size !== allLines.length)
          throw new ApiError(
            409,
            "A cash line already belongs to another report",
            "conflict",
          );
        const canCollect =
          "user" in actor && hasCashPermission(actor.user, "pickup");
        const oldCollections = readCashEntries(before?.entries).filter(
          (e) => e.type === "COLLECTION",
        );
        if (
          !canCollect &&
          JSON.stringify(
            entries
              .filter((e) => e.type === "COLLECTION")
              .map(collectionSignature)
              .sort(),
          ) !== JSON.stringify(oldCollections.map(collectionSignature).sort())
        )
          throw new ApiError(
            403,
            "Only authorized managers can record or change collections",
            "forbidden",
          );
        for (const e of allLines.filter((e) => e.type === "REPAYMENT")) {
          const loan = allLines.find(
            (l) => l.type === "LOAN" && l.id === e.loanId && l.date <= e.date,
          );
          if (!loan)
            throw new ApiError(
              400,
              "Choose an existing loan from this store on or before the repayment date",
              "invalid",
            );
          const repaid = allLines
            .filter((l) => l.type === "REPAYMENT" && l.loanId === loan.id)
            .reduce((n, l) => n + l.amountCents, 0);
          if (repaid > loan.amountCents)
            throw new ApiError(
              400,
              "Repayments cannot exceed the loan amount",
              "invalid",
            );
        }
        const refs = allLines.filter((e) => e.type === "REFERENCE");
        if (
          new Set(refs.map((e) => `${e.date}:${e.reference}`)).size !==
          refs.length
        )
          throw new ApiError(
            409,
            "This transaction number already has a reference entry for this store",
            "conflict",
          );
        for (const e of entries.filter(
          (e) => e.type === "REFERENCE" && e.treatment !== "IDENTIFY_ONLY",
        )) {
          const source = await tx.cashPosTransaction.aggregate({
            where: { storeId, transactionId: e.reference, date },
            _sum: { amountCents: true },
          });
          if (source._sum.amountCents !== e.amountCents)
            throw new ApiError(
              400,
              "A cash-adjusting reference must match an imported transaction number, date, and amount. Use Reference only until the source is available.",
              "invalid",
            );
        }
        const opening = await tx.cashOpeningBalance.findUnique({
          where: { storeId },
        });
        const hypothetical = {
          id: before?.id ?? "new",
          storeId,
          date,
          cashCents: before?.posExpectedCents ?? amount("cash"),
          posExpectedCents: before?.posExpectedCents ?? null,
          adnanCents: 0,
          employeeCents: 0,
          expenseCents: 0,
          countedCents: null,
          ledgerVersion: 1,
          entries,
          pickedUpAt: null,
          verificationStatus: "SUBMITTED",
        };
        if (
          (before ? cashReportDelta(before) : 0) !==
            cashReportDelta(hypothetical) &&
          historical.some(
            (r) =>
              r.date > date &&
              ["VERIFIED", "PICKED_UP"].includes(effectiveCashStatus(r)),
          )
        )
          throw new ApiError(
            409,
            "Reopen later verified reports before changing historical cash movements",
            "locked",
          );
        if (
          opening &&
          date >= opening.date &&
          input.counted !== "" &&
          input.counted != null
        ) {
          const projected = buildCashLedger(
            [...historical, hypothetical],
            [opening],
            [{ id: storeId, name: "" }],
            date,
          ).summaries[0];
          if (projected.expectedCents !== amount("counted") && !notes)
            throw new ApiError(
              400,
              "Explain the physical cash count discrepancy in the notes",
              "invalid",
            );
        }
        if (opening && date >= opening.date) {
          const projected = buildCashLedger(
            [...historical, hypothetical],
            [opening],
            [{ id: storeId, name: "" }],
            toDateInput(new Date()),
          );
          if (
            historical.some(
              (r) =>
                r.date >= date &&
                readCashEntries(r.entries).some(
                  (e) => e.type === "COLLECTION",
                ) &&
                (projected.byReport.get(r.id)?.expectedCents ?? 0) < 0,
            )
          )
            throw new ApiError(
              400,
              "This change leaves insufficient cash for a recorded collection",
              "invalid",
            );
        }
        if (entries.some((e) => e.type === "COLLECTION")) {
          if (!opening || date < opening.date)
            throw new ApiError(
              400,
              "Confirm the store opening balance before recording collections",
              "invalid",
            );
          const projected = buildCashLedger(
            [...historical, hypothetical],
            [opening],
            [{ id: storeId, name: "" }],
            date,
          ).summaries[0];
          if (projected.expectedCents === null || projected.expectedCents < 0)
            throw new ApiError(
              400,
              "Collections cannot exceed the expected cash held",
              "invalid",
            );
        }
      }
      if (
        entries &&
        ["EXPENSE", "LOAN"].some(
          (kind) =>
            entries
              .filter((e) => e.type === kind)
              .reduce((n, e) => n + e.amountCents, 0) > 2147483647,
        )
      )
        throw new ApiError(400, "Cash line totals are out of range", "invalid");
      const values = {
        cashCents:
          before?.posExpectedCents !== null &&
          before?.posExpectedCents !== undefined
            ? Math.max(0, before.posExpectedCents)
            : amount("cash"),
        adnanCents: entries ? 0 : amount("adnan"),
        employeeCents: entries
          ? entries
              .filter((e) => e.type === "LOAN")
              .reduce((n, e) => n + e.amountCents, 0)
          : amount("employee"),
        expenseCents: entries
          ? entries
              .filter((e) => e.type === "EXPENSE")
              .reduce((n, e) => n + e.amountCents, 0)
          : amount("expense"),
        countedCents:
          input.counted === "" || input.counted == null
            ? null
            : amount("counted"),
        notes,
        ...(entries
          ? {
              entries: entries as unknown as Prisma.InputJsonValue,
              ledgerVersion: 1,
            }
          : {}),
        updatedBy: access.email,
      };
      if (!entries && cashBalance(values) < 0) {
        throw new ApiError(
          400,
          "Withdrawals cannot exceed cash received",
          "invalid",
        );
      }
      if (
        !entries &&
        (values.adnanCents + values.employeeCents + values.expenseCents > 0 ||
          (values.countedCents !== null &&
            values.countedCents !== cashBalance(values))) &&
        !notes
      ) {
        throw new ApiError(
          400,
          "Explain withdrawals, loans, or count differences in the notes",
          "invalid",
        );
      }
      const markSubmitted =
        actionType === "submit" || access.employee || input.submit === true;
      const now = new Date();
      const nextStatus: CashReportStatus = markSubmitted
        ? "SUBMITTED"
        : currentStatus;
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
        action: collectionOnly
          ? "CASH_COLLECTED"
          : isManagerLifecycle
            ? `CASH_${actionType.toUpperCase()}`
            : "CASH_REPORT_SAVED",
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
  identity: AuthUser | { token: string },
  reportId: string,
  file: { fileName: string; buffer: Buffer },
  meta: { label?: string; amount?: string },
) {
  const report = await prisma.cashReport.findUnique({
    where: { id: reportId },
    include: { store: { select: { companyId: true, status: true } } },
  });
  if (!report) throw new ApiError(404, "Cash report not found", "not_found");
  const actor: Actor = "token" in identity ? identity : { user: identity };
  const access = await cashScope(
    actor,
    report.store.companyId,
    "user" in actor && hasCashPermission(actor.user, "pickup")
      ? "pickup"
      : "create",
  );
  if (
    !access.stores.some((s) => s.id === report.storeId && s.status === "ACTIVE")
  )
    throw new ApiError(
      403,
      "Choose an assigned active store",
      "store_forbidden",
    );

  const status = effectiveCashStatus(report);
  if (status === "VERIFIED" || status === "PICKED_UP") {
    throw new ApiError(
      409,
      "This report is verified or picked up. Ask an administrator to reopen it before editing receipts",
      "locked",
    );
  }

  const extension = file.fileName.split(".").pop()?.toLowerCase();
  const mimeType =
    extension === "pdf" && file.buffer.subarray(0, 5).toString() === "%PDF-"
      ? "application/pdf"
      : extension === "png" &&
          file.buffer.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
        ? "image/png"
        : (extension === "jpg" || extension === "jpeg") &&
            file.buffer.subarray(0, 3).toString("hex") === "ffd8ff"
          ? "image/jpeg"
          : null;
  if (!mimeType) {
    throw new ApiError(
      400,
      "Upload a valid PDF, PNG, or JPEG receipt",
      "invalid_receipt",
    );
  }

  const label = (meta.label ?? "").trim().slice(0, 120);
  let amountCents: number | null = null;
  if (meta.amount && meta.amount.trim() !== "") {
    try {
      amountCents = parseAmountToCents(meta.amount.trim());
    } catch {
      throw new ApiError(
        400,
        "Enter a valid nonnegative receipt amount",
        "invalid",
      );
    }
  }

  const receiptId = randomUUID();
  const encrypted = encryptPrivateBuffer(
    file.buffer,
    `cash:${report.id}:receipt:${receiptId}`,
  );
  const saved = await saveUpload(
    encrypted,
    `${receiptId}.enc`,
    "cash-receipts",
  );
  try {
    return await prisma.$transaction(async (tx) => {
      if ("token" in actor) await findValidLink(tx, actor.token, true);
      await tx.$queryRaw`SELECT "id" FROM "Store" WHERE "id" = ${report.storeId} FOR UPDATE`;
      const current = await tx.cashReport.findUniqueOrThrow({
        where: { id: reportId },
      });
      if (["VERIFIED", "PICKED_UP"].includes(effectiveCashStatus(current)))
        throw new ApiError(
          409,
          "Reopen the report before changing receipts",
          "locked",
        );
      const receipt = await tx.cashReceipt.create({
        data: {
          id: receiptId,
          cashReportId: report.id,
          fileName: file.fileName,
          storedPath: saved.storedPath,
          mimeType,
          sizeBytes: file.buffer.length,
          sha256: saved.hash,
          label,
          amountCents,
          uploadedBy: access.email,
          uploadedById: access.userId,
        },
      });
      await writeAudit(
        {
          userId: access.userId,
          userEmail: access.email,
          action: "CASH_RECEIPT_UPLOADED",
          entityType: "CashReceipt",
          entityId: receipt.id,
          after: {
            cashReportId: report.id,
            fileName: file.fileName,
            label,
            amountCents,
          },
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

export async function getCashReceiptFile(
  identity: AuthUser | { token: string },
  reportId: string,
  receiptId: string,
) {
  const receipt = await prisma.cashReceipt.findFirst({
    where: { id: receiptId, cashReportId: reportId },
    include: {
      cashReport: { include: { store: { select: { companyId: true } } } },
    },
  });
  if (!receipt) throw new ApiError(404, "Receipt not found", "not_found");
  const actor: Actor = "token" in identity ? identity : { user: identity };
  const access = await cashScope(actor, receipt.cashReport.store.companyId);
  if (!access.stores.some((s) => s.id === receipt.cashReport.storeId))
    throw new ApiError(
      403,
      "This receipt belongs to another store",
      "store_forbidden",
    );
  const bytes = await readUpload(receipt.storedPath).catch(() => null);
  if (!bytes) throw new ApiError(404, "Receipt file not found", "not_found");
  return {
    receipt,
    bytes: receipt.storedPath.endsWith(".enc")
      ? decryptPrivateBuffer(bytes, `cash:${reportId}:receipt:${receipt.id}`)
      : bytes,
  };
}

export async function removeCashReceipt(
  identity: AuthUser | { token: string },
  reportId: string,
  receiptId: string,
) {
  const receipt = await prisma.cashReceipt.findFirst({
    where: { id: receiptId, cashReportId: reportId },
    include: {
      cashReport: { include: { store: { select: { companyId: true } } } },
    },
  });
  if (!receipt) throw new ApiError(404, "Receipt not found", "not_found");
  const actor: Actor = "token" in identity ? identity : { user: identity };
  const access = await cashScope(
    actor,
    receipt.cashReport.store.companyId,
    "user" in actor && hasCashPermission(actor.user, "pickup")
      ? "pickup"
      : "create",
  );
  if (!access.stores.some((s) => s.id === receipt.cashReport.storeId))
    throw new ApiError(
      403,
      "This receipt belongs to another store",
      "store_forbidden",
    );
  const status = effectiveCashStatus(receipt.cashReport);
  if (status === "VERIFIED" || status === "PICKED_UP") {
    throw new ApiError(
      409,
      "Cannot remove receipts on a verified or picked-up report",
      "locked",
    );
  }

  await prisma.$transaction(async (tx) => {
    if ("token" in actor) await findValidLink(tx, actor.token, true);
    await tx.$queryRaw`SELECT "id" FROM "Store" WHERE "id" = ${receipt.cashReport.storeId} FOR UPDATE`;
    const current = await tx.cashReport.findUniqueOrThrow({
      where: { id: reportId },
    });
    if (["VERIFIED", "PICKED_UP"].includes(effectiveCashStatus(current)))
      throw new ApiError(
        409,
        "Reopen the report before changing receipts",
        "locked",
      );
    if (
      readCashEntries(current.entries).some((e) => e.receiptId === receipt.id)
    )
      throw new ApiError(
        409,
        "Unlink this receipt from its cash line before removing it",
        "conflict",
      );
    await tx.cashReceipt.delete({ where: { id: receipt.id } });
    await writeAudit(
      {
        userId: access.userId,
        userEmail: access.email,
        action: "CASH_RECEIPT_DELETED",
        entityType: "CashReceipt",
        entityId: receipt.id,
        before: {
          cashReportId: reportId,
          fileName: receipt.fileName,
          label: receipt.label,
        },
      },
      tx,
    );
  });
  await deleteUpload(receipt.storedPath).catch(() => undefined);
  return { id: receipt.id };
}

export async function saveCashOpening(
  user: AuthUser,
  input: Record<string, unknown>,
) {
  const companyId = String(input.companyId ?? "");
  const access = await cashScope({ user }, companyId, "pickup");
  const storeId = String(input.storeId ?? ""),
    date = String(input.date ?? ""),
    notes = String(input.notes ?? "").trim();
  if (!access.stores.some((s) => s.id === storeId && s.status === "ACTIVE"))
    throw new ApiError(403, "Choose an assigned active store", "forbidden");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > toDateInput(new Date()))
    throw new ApiError(
      400,
      "Choose a valid opening date through today",
      "invalid",
    );
  parseDateOnly(date);
  if (!notes || notes.length > 2000)
    throw new ApiError(
      400,
      "Explain and confirm the opening balance",
      "invalid",
    );
  let amountCents: number;
  try {
    amountCents = parseAmountToCents(String(input.amount ?? ""));
  } catch {
    throw new ApiError(400, "Enter a valid opening cash amount", "invalid");
  }
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Store" WHERE "id" = ${storeId} FOR UPDATE`;
    const before = await tx.cashOpeningBalance.findUnique({
      where: { storeId },
    });
    if ((before?.version ?? 0) !== input.version)
      throw new ApiError(
        409,
        "The opening balance changed. Refresh and try again",
        "conflict",
      );
    const reports = await tx.cashReport.findMany({ where: { storeId } });
    const projected = buildCashLedger(
      reports,
      [{ storeId, date, amountCents, notes, version: 1 }],
      [{ id: storeId, name: "" }],
      toDateInput(new Date()),
    );
    if (
      reports.some(
        (r) =>
          r.date >= date &&
          readCashEntries(r.entries).some((e) => e.type === "COLLECTION") &&
          (projected.byReport.get(r.id)?.expectedCents ?? 0) < 0,
      )
    )
      throw new ApiError(
        400,
        "Correct the recorded collections before confirming an opening balance that leaves insufficient cash",
        "invalid",
      );
    const data = { date, amountCents, notes, updatedBy: access.email };
    const after = await tx.cashOpeningBalance.upsert({
      where: { storeId },
      create: { storeId, ...data },
      update: { ...data, version: { increment: 1 } },
    });
    await writeAudit(
      {
        userId: access.userId,
        userEmail: access.email,
        action: "CASH_OPENING_CONFIRMED",
        entityType: "CashOpeningBalance",
        entityId: storeId,
        before,
        after,
        reason: notes,
      },
      tx,
    );
    return after;
  });
}
