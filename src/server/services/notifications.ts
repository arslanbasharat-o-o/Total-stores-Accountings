import { accessibleStoreFilter, hasAnyPayablePermission, hasCashPermission, hasCategoryPermission, hasPermission, type AuthUser } from "@/lib/auth/access";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { PERMISSIONS, ROLE_KEYS } from "@/lib/constants";
import { formatCents } from "@/lib/money";
import { daysBetween, toDateInput } from "@/lib/dates";
import { getNumberArraySetting } from "@/lib/settings";
import { outstandingCents } from "@/server/services/payables";

const PAYMENT_NOT_IN_BANK_PREFIX = "marked-paid-not-in-bank";
const PAYABLE_ALERT_PREFIX = "payable-alert";
const CASH_PENDING_PREFIX = "cash-pending";

async function upsertScopedNotification(data: {
  dedupeKey: string;
  userId: string;
  storeId: string | null;
  payableId: string | null;
  type: "RECONCILIATION_MISMATCH" | "CASH_PENDING";
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  title: string;
  message: string;
  link: string;
}) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${data.dedupeKey}, 0)) IS NOT NULL AS locked`;
    const existing = await tx.notification.findFirst({ where: { dedupeKey: data.dedupeKey } });
    if (!existing) {
      await tx.notification.create({ data });
      return;
    }
    await tx.notification.update({
      where: { id: existing.id },
      data: {
        ...data,
        ...(existing.resolvedAt ? { readAt: null, resolvedAt: null, createdAt: new Date() } : {}),
      },
    });
  });
}

export async function notifyPaymentNotInBank(input: {
  companyId: string;
  paymentId: string;
  payableId: string;
  storeIds: string[];
  amountCents: number;
  paymentDate: Date;
}) {
  const storeIds = [...new Set(input.storeIds)];
  if (!storeIds.length) return;

  const defaultCompany = await prisma.company.findFirst({ select: { id: true } });
  const companyWideAccess = defaultCompany?.id === input.companyId;
  const recipients = await prisma.user.findMany({
    where: {
      isActive: true,
      AND: [
        { role: { key: { not: ROLE_KEYS.EMPLOYEE } } },
        {
          OR: [
            { role: { key: "SUPER_ADMIN" } },
            { role: { permissions: { some: { permission: { key: PERMISSIONS.RECONCILIATION_VIEW } } } } },
            { role: { permissions: { some: { permission: { key: PERMISSIONS.PAYMENT_VIEW } } } } },
          ],
        },
        {
          OR: [
            { storeAssignments: { some: { storeId: { in: storeIds } } } },
            ...(companyWideAccess ? [{ storeAssignments: { none: {} } }] : []),
          ],
        },
      ],
    },
    select: { id: true },
  });

  const date = input.paymentDate.toISOString().slice(0, 10);
  for (const recipient of recipients) {
    const dedupeKey = `${PAYMENT_NOT_IN_BANK_PREFIX}:${input.companyId}:${input.paymentId}:${recipient.id}`;
    const data = {
      userId: recipient.id,
      storeId: storeIds[0],
      payableId: input.payableId || null,
      dedupeKey,
      type: "RECONCILIATION_MISMATCH" as const,
      severity: "HIGH" as const,
      title: "Marked paid, but not found in bank",
      message: `Payment ${date} for ${formatCents(input.amountCents)} has not been found in a statement covering its date. Review it before treating it as bank verified.`,
      link: "/reconciliation",
    };
    await upsertScopedNotification({
      userId: recipient.id,
      storeId: storeIds[0],
      payableId: input.payableId || null,
      dedupeKey,
      type: "RECONCILIATION_MISMATCH",
      severity: "HIGH",
      title: "Marked paid, but not found in bank",
      message: `Payment ${date} for ${formatCents(input.amountCents)} has not been found in a statement covering its date. Review it before treating it as bank verified.`,
      link: "/reconciliation",
    });
  }
}

export async function notifyCashPendingForStore(input: {
  cashReportId: string;
  storeId: string;
  storeName: string;
  date: string;
  expectedCashCents: number;
  transactionCount: number;
  excludeUserId?: string | null;
}) {
  const employeesAtStore = await prisma.employee.findMany({
    where: {
      status: "ACTIVE",
      userId: { not: null },
      OR: [
        { storeId: input.storeId },
        { storeAssignments: { some: { storeId: input.storeId, effectiveTo: null } } },
      ],
    },
    select: { userId: true },
  });
  const linkedUserIds = employeesAtStore.map((e) => e.userId).filter((id): id is string => Boolean(id));

  const recipients = await prisma.user.findMany({
    where: {
      isActive: true,
      ...(input.excludeUserId ? { id: { not: input.excludeUserId } } : {}),
      OR: [
        {
          id: { in: linkedUserIds.length ? linkedUserIds : ["__none__"] },
          OR: [
            { role: { key: ROLE_KEYS.EMPLOYEE } },
            { role: { permissions: { some: { permission: { key: PERMISSIONS.CASH_VIEW } } } } },
          ],
        },
        {
          storeAssignments: { some: { storeId: input.storeId } },
          role: {
            OR: [
              { key: ROLE_KEYS.EMPLOYEE },
              { permissions: { some: { permission: { key: PERMISSIONS.CASH_CREATE } } } },
            ],
          },
        },
        {
          managedStores: { some: { id: input.storeId } },
          role: { permissions: { some: { permission: { key: PERMISSIONS.CASH_VIEW } } } },
        },
      ],
    },
    select: { id: true },
  });

  const uniqueRecipientIds = [...new Set(recipients.map((r) => r.id))];
  const month = input.date.slice(0, 7);
  for (const userId of uniqueRecipientIds) {
    await upsertScopedNotification({
      dedupeKey: `${CASH_PENDING_PREFIX}:${input.cashReportId}:${userId}`,
      userId,
      storeId: input.storeId,
      payableId: null,
      type: "CASH_PENDING",
      severity: input.expectedCashCents > 0 ? "HIGH" : "MEDIUM",
      title: `Cash verification pending — ${input.storeName}`,
      message: `${input.date}: POS cash total ${formatCents(input.expectedCashCents)} (${input.transactionCount} transaction${input.transactionCount === 1 ? "" : "s"}) is pending your cash record and purchase receipts.`,
      link: `/cash?month=${encodeURIComponent(month)}&storeId=${encodeURIComponent(input.storeId)}&date=${encodeURIComponent(input.date)}`,
    });
  }
  return uniqueRecipientIds.length;
}

export async function resolveCashPendingNotifications(cashReportId: string) {
  const now = new Date();
  await prisma.notification.updateMany({
    where: {
      dedupeKey: { startsWith: `${CASH_PENDING_PREFIX}:${cashReportId}:` },
      resolvedAt: null,
    },
    data: { readAt: now, resolvedAt: now },
  });
}

function canSeeReconciliationAlert(user: AuthUser): boolean {
  if (user.roleKey === ROLE_KEYS.SUPER_ADMIN) return true;
  if (user.roleKey === ROLE_KEYS.EMPLOYEE) {
    return hasPermission(user, PERMISSIONS.RECONCILIATION_VIEW);
  }
  return hasPermission(user, PERMISSIONS.RECONCILIATION_VIEW) || hasPermission(user, PERMISSIONS.PAYMENT_VIEW);
}

function canSeePayableAlert(user: AuthUser, categoryCode?: string | null): boolean {
  if (user.roleKey === ROLE_KEYS.SUPER_ADMIN) return true;
  if (user.roleKey === ROLE_KEYS.EMPLOYEE && !hasAnyPayablePermission(user, "view")) {
    return false;
  }
  return hasCategoryPermission(user, categoryCode, "view");
}

export async function listUserNotifications(user: AuthUser) {
  const where = { userId: user.id, resolvedAt: null };
  const rows = await prisma.notification.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 60,
    select: {
      id: true,
      type: true,
      severity: true,
      title: true,
      message: true,
      link: true,
      readAt: true,
      createdAt: true,
      payable: { select: { category: { select: { code: true } } } },
    },
  });
  const items = rows
    .filter((row) => {
      if (row.type === "CASH_PENDING") {
        return hasCashPermission(user, "view");
      }
      if (row.type === "RECONCILIATION_MISMATCH") {
        return canSeeReconciliationAlert(user);
      }
      if (row.type === "UPCOMING_PAYMENT" || row.type === "OVERDUE_PAYABLE") {
        return canSeePayableAlert(user, row.payable?.category?.code ?? null);
      }
      return user.roleKey !== ROLE_KEYS.EMPLOYEE;
    })
    .slice(0, 25)
    .map(({ payable: _payable, ...rest }) => {
      void _payable;
      return rest;
    });
  const unreadCount = items.filter((item) => !item.readAt).length;
  return { items, unreadCount };
}

function futureThreshold(daysUntilDue: number, thresholds: number[]) {
  return thresholds.find((threshold) => threshold >= daysUntilDue) ?? null;
}

function overdueThreshold(daysOverdue: number, thresholds: number[]) {
  return thresholds.filter((threshold) => threshold <= daysOverdue).at(-1) ?? null;
}

/**
 * Materialize configured due/overdue alerts when the bell is opened. This
 * keeps the notification center useful without relying on a separate worker.
 */
export async function syncPayableNotifications(user: AuthUser) {
  const [leadDays, overdueDays] = await Promise.all([
    getNumberArraySetting("notifications.leadDays"),
    getNumberArraySetting("notifications.overdueDays"),
  ]);
  if (!leadDays.length && !overdueDays.length) return;

  if (!hasAnyPayablePermission(user, "view") || user.roleKey === ROLE_KEYS.EMPLOYEE) {
    await prisma.notification.updateMany({
      where: {
        userId: user.id,
        resolvedAt: null,
        dedupeKey: { startsWith: `${PAYABLE_ALERT_PREFIX}:${user.id}:` },
      },
      data: { readAt: new Date(), resolvedAt: new Date() },
    });
    return;
  }

  const companyScope = user.roleKey === "SUPER_ADMIN"
    ? {}
    : { companyId: { in: user.companyIds.length ? user.companyIds : ["__none__"] } };
  const payables = await prisma.payable.findMany({
    where: {
      ...companyScope,
      cancelledAt: null,
      hasAmount: true,
      paymentStatus: { in: ["UNPAID", "PARTIALLY_PAID", "REVERSED"] },
      store: accessibleStoreFilter(user),
    },
    select: {
      id: true,
      storeId: true,
      description: true,
      dueDate: true,
      totalAmountCents: true,
      paidCents: true,
      category: { select: { code: true } },
      store: { select: { name: true } },
    },
  });

  const now = new Date();
  const activeDedupeKeys = new Set<string>();
  for (const payable of payables) {
    if (!canSeePayableAlert(user, payable.category.code)) continue;
    const outstanding = outstandingCents(payable);
    const daysUntilDue = daysBetween(now, payable.dueDate);
    const dueThreshold = daysUntilDue >= 0 ? futureThreshold(daysUntilDue, leadDays) : null;
    const lateThreshold = daysUntilDue < 0 ? overdueThreshold(Math.abs(daysUntilDue), overdueDays) : null;
    const threshold = dueThreshold ?? lateThreshold;
    const kind = dueThreshold !== null ? "upcoming" : lateThreshold !== null ? "overdue" : null;
    if (outstanding <= 0 || threshold === null || kind === null) continue;

    const dedupeKey = `${PAYABLE_ALERT_PREFIX}:${user.id}:${payable.id}:${kind}:${threshold}`;
    activeDedupeKeys.add(dedupeKey);
    const prefix = `${PAYABLE_ALERT_PREFIX}:${user.id}:${payable.id}:`;
    const title = kind === "upcoming" ? "Expense is due soon" : "Expense is overdue";
    const message = kind === "upcoming"
      ? `${payable.store.name} · ${payable.description} is due ${toDateInput(payable.dueDate)}. Remaining ${formatCents(outstanding)}.`
      : `${payable.store.name} · ${payable.description} is ${Math.abs(daysUntilDue)} days overdue. Remaining ${formatCents(outstanding)}.`;
    const severity = kind === "overdue" ? "HIGH" : "MEDIUM";

    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${dedupeKey}, 0)) IS NOT NULL AS locked`;
      await tx.notification.updateMany({
        where: { userId: user.id, payableId: payable.id, dedupeKey: { startsWith: prefix, not: dedupeKey }, resolvedAt: null },
        data: { readAt: new Date(), resolvedAt: new Date() },
      });
      const existing = await tx.notification.findFirst({ where: { dedupeKey } });
      const type: "UPCOMING_PAYMENT" | "OVERDUE_PAYABLE" = kind === "upcoming" ? "UPCOMING_PAYMENT" : "OVERDUE_PAYABLE";
      const data = {
        userId: user.id,
        storeId: payable.storeId,
        payableId: payable.id,
        dedupeKey,
        type,
        severity: severity as "HIGH" | "MEDIUM",
        title,
        message,
        link: "/payables",
      };
      if (!existing) {
        await tx.notification.create({ data });
      } else if (existing.resolvedAt) {
        await tx.notification.update({ where: { id: existing.id }, data: { ...data, readAt: null, resolvedAt: null, createdAt: new Date() } });
      }
    });
  }

  const userPrefix = `${PAYABLE_ALERT_PREFIX}:${user.id}:`;
  await prisma.notification.updateMany({
    where: {
      userId: user.id,
      resolvedAt: null,
      dedupeKey: { startsWith: userPrefix, notIn: [...activeDedupeKeys] },
    },
    data: { readAt: new Date(), resolvedAt: new Date() },
  });
}

export async function markNotificationRead(user: AuthUser, notificationId: string) {
  const notification = await prisma.notification.findFirst({
    where: { id: notificationId, userId: user.id, resolvedAt: null },
    select: { id: true, readAt: true },
  });
  if (!notification) throw new ApiError(404, "Notification not found", "not_found");
  if (notification.readAt) return notification;
  return prisma.notification.update({ where: { id: notification.id }, data: { readAt: new Date() }, select: { id: true, readAt: true } });
}

export async function markAllNotificationsRead(user: AuthUser) {
  await prisma.notification.updateMany({
    where: { userId: user.id, resolvedAt: null, readAt: null },
    data: { readAt: new Date() },
  });
  return { ok: true };
}

export async function resolvePaymentNotInBankNotifications(
  tx: Pick<typeof prisma, "notification">,
  companyId: string,
  paymentId: string,
) {
  await tx.notification.updateMany({
    where: {
      dedupeKey: { startsWith: `${PAYMENT_NOT_IN_BANK_PREFIX}:${companyId}:${paymentId}:` },
      resolvedAt: null,
    },
    data: { readAt: new Date(), resolvedAt: new Date() },
  });
}
