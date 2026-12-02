import type { AuthUser } from "@/lib/auth/access";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { PERMISSIONS } from "@/lib/constants";
import { formatCents } from "@/lib/money";

const PAYMENT_NOT_IN_BANK_PREFIX = "marked-paid-not-in-bank";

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
        {
          OR: [
            { role: { key: "SUPER_ADMIN" } },
            { role: { permissions: { some: { permission: { key: PERMISSIONS.NOTIFICATION_VIEW } } } } },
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
    await prisma.$transaction(async (tx) => {
      // Serialize repeated reconciliation runs for this user/payment without
      // requiring a destructive unique-index change during schema deployment.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${dedupeKey}, 0)) IS NOT NULL AS locked`;
      const existing = await tx.notification.findFirst({ where: { dedupeKey } });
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
}

export async function listUserNotifications(user: AuthUser) {
  const where = { userId: user.id, resolvedAt: null };
  const [items, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 25,
      select: {
        id: true,
        type: true,
        severity: true,
        title: true,
        message: true,
        link: true,
        readAt: true,
        createdAt: true,
      },
    }),
    prisma.notification.count({ where: { ...where, readAt: null } }),
  ]);
  return { items, unreadCount };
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
