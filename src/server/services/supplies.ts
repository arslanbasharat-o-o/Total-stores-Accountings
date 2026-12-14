import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { accessibleStoreFilter, hasPermission, type AuthUser } from "@/lib/auth/access";
import { PERMISSIONS, ROLE_KEYS } from "@/lib/constants";
import { parseDateOnly, toDateInput } from "@/lib/dates";
import { writeAudit } from "@/lib/audit";
import { assertCompanyAccess, assertStoreAccess } from "@/server/access";

const dayMs = 86_400_000;
const orderDetails = {
  store: { select: { name: true } },
  lines: { include: { item: { select: { id: true, name: true, description: true } } } },
} as const;
const orderSelect = { id: true, storeId: true, status: true, createdAt: true, fulfilledAt: true, ...orderDetails } as const;

export function estimateSupplyDemand(requests: number, historyDays: number) {
  if (historyDays < 30) return { next30: null, next60: null };
  return { next30: Math.ceil(requests / historyDays * 30), next60: Math.ceil(requests / historyDays * 60) };
}

function authorize(user: AuthUser, companyId: string, permission: string) {
  if (!hasPermission(user, permission)) throw new ApiError(403, "You do not have permission for this supply action", "forbidden");
  assertCompanyAccess(user, companyId);
}

function requiredText(value: unknown, label: string, length = 120) {
  if (typeof value !== "string" || !value.trim() || value.length > length) {
    throw new ApiError(400, `Enter a valid ${label.toLowerCase()}`, "invalid_supply_field");
  }
  return value.trim();
}

export async function getSupplies(user: AuthUser, { companyId, storeId, day }: { companyId: string; storeId?: string; day?: string }) {
  authorize(user, companyId, PERMISSIONS.SUPPLY_VIEW);
  if (storeId && user.roleKey !== ROLE_KEYS.SUPPLY_REQUESTER) assertStoreAccess(user, storeId);
  const canManageItems = hasPermission(user, PERMISSIONS.SUPPLY_MANAGE);
  const today = toDateInput(new Date());
  const selectedDay = day || today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedDay)) throw new ApiError(400, "Choose a valid report date", "invalid_date");
  parseDateOnly(selectedDay);

  const storeFilter = {
    companyId,
    ...(user.roleKey === ROLE_KEYS.SUPPLY_REQUESTER ? {} : accessibleStoreFilter(user)),
  };
  const stores = await prisma.store.findMany({
    where: storeFilter,
    select: { id: true, name: true, state: true, status: true },
    orderBy: { name: "asc" },
  });
  if (storeId && !stores.some((store) => store.id === storeId)) throw new ApiError(404, "Store not found", "not_found");
  const scopedIds = storeId ? [storeId] : stores.map((store) => store.id);
  const scope = { companyId, storeId: { in: scopedIds } };
  const forecastStart = new Date(Date.parse(today) - 59 * dayMs);
  const reportStart = new Date(`${selectedDay.slice(0, 7)}-01T00:00:00Z`);
  const reportEnd = new Date(Date.UTC(reportStart.getUTCFullYear(), reportStart.getUTCMonth() + 1, 2));
  const historyStart = reportStart < forecastStart ? reportStart : forecastStart;
  const historyEnd = reportEnd > new Date() ? new Date() : reportEnd;
  const [items, pending, completed, firstOrders, history, fulfilledThisMonthCount, openItemCounts, monthFulfilledItemCounts, totalItemCounts, itemHistory] = await Promise.all([
    prisma.supplyItem.findMany({
      where: { companyId, ...(canManageItems ? {} : { active: true }) },
      select: { id: true, name: true, description: true, active: true },
      orderBy: [{ active: "desc" }, { name: "asc" }],
    }),
    prisma.supplyOrder.findMany({ where: { ...scope, status: "SUBMITTED" }, select: orderSelect, orderBy: { createdAt: "desc" } }),
    prisma.supplyOrder.findMany({ where: { ...scope, status: { not: "SUBMITTED" } }, select: orderSelect, orderBy: { createdAt: "desc" }, take: 100 }),
    prisma.supplyOrder.groupBy({ by: ["storeId"], where: { ...scope, status: { not: "CANCELLED" } }, _min: { createdAt: true } }),
    prisma.supplyOrder.findMany({
      where: {
        ...scope, status: { not: "CANCELLED" },
        createdAt: { gte: historyStart, lte: historyEnd },
      },
      select: orderSelect,
    }),
    prisma.supplyOrder.count({ where: { ...scope, status: "FULFILLED", fulfilledAt: { gte: reportStart, lt: new Date(Date.UTC(reportStart.getUTCFullYear(), reportStart.getUTCMonth() + 1, 1)) } } }),
    prisma.supplyOrderLine.groupBy({
      by: ["itemId"],
      where: { order: { is: { ...scope, status: "SUBMITTED" } } },
      _count: { _all: true },
    }),
    prisma.supplyOrderLine.groupBy({
      by: ["itemId"],
      where: { order: { is: { ...scope, status: "FULFILLED", fulfilledAt: { gte: reportStart, lt: new Date(Date.UTC(reportStart.getUTCFullYear(), reportStart.getUTCMonth() + 1, 1)) } } } },
      _count: { _all: true },
    }),
    prisma.supplyOrderLine.groupBy({
      by: ["itemId"],
      where: { order: { is: { ...scope, status: { not: "CANCELLED" } } } },
      _count: { _all: true },
    }),
    prisma.supplyOrderLine.groupBy({
      by: ["itemId"],
      where: { item: { companyId } },
      _count: { _all: true },
    }),
  ]);

  const report = new Map<string, {
    storeId: string; storeName: string; itemId: string; itemName: string;
    itemDescription: string; dayRequested: number; monthRequested: number; monthFulfilled: number; trendRequests: number;
  }>();
  const oldestIncluded = forecastStart.toISOString().slice(0, 10);
  for (const order of history) {
    const orderDay = toDateInput(order.createdAt);
    const orderMonth = orderDay.slice(0, 7) === selectedDay.slice(0, 7);
    const inTrend = orderDay >= oldestIncluded && orderDay <= today;
    if (!orderMonth && !inTrend) continue;
    for (const line of order.lines) {
      const key = `${order.storeId}:${line.itemId}`;
      const total = report.get(key) ?? {
        storeId: order.storeId, storeName: order.store.name,
        itemId: line.itemId, itemName: line.item.name, itemDescription: line.item.description,
        dayRequested: 0, monthRequested: 0, monthFulfilled: 0, trendRequests: 0,
      };
      if (orderDay === selectedDay) total.dayRequested += 1;
      if (orderMonth) total.monthRequested += 1;
      if (orderMonth && order.status === "FULFILLED") total.monthFulfilled += 1;
      if (inTrend) total.trendRequests += 1;
      report.set(key, total);
    }
  }
  const firstByStore = new Map(firstOrders.map((row) => [row.storeId, row._min.createdAt]));
  const reportRows = [...report.values()].map(({ trendRequests, ...row }) => {
    const first = firstByStore.get(row.storeId);
    const historyDays = first
      ? Math.min(60, Math.max(0, 1 + Math.floor((Date.parse(today) - Date.parse(toDateInput(first))) / dayMs)))
      : 0;
    return { ...row, historyDays, ...estimateSupplyDemand(trendRequests, historyDays) };
  }).sort((a, b) => a.storeName.localeCompare(b.storeName) || a.itemName.localeCompare(b.itemName));
  const openCountByItem = new Map(openItemCounts.map((row) => [row.itemId, row._count._all]));
  const monthFulfilledByItem = new Map(monthFulfilledItemCounts.map((row) => [row.itemId, row._count._all]));
  const totalCountByItem = new Map(totalItemCounts.map((row) => [row.itemId, row._count._all]));
  const itemHistoryById = new Map(itemHistory.map((row) => [row.itemId, row._count._all]));
  return {
    stores,
    items,
    orders: [...pending, ...completed],
    fulfilledThisMonthCount,
    itemMetrics: items.map((item) => ({
      itemId: item.id,
      openOrders: openCountByItem.get(item.id) ?? 0,
      monthFulfilledOrders: monthFulfilledByItem.get(item.id) ?? 0,
      totalOrders: totalCountByItem.get(item.id) ?? 0,
      hasHistory: (itemHistoryById.get(item.id) ?? 0) > 0,
    })),
    report: reportRows,
    day: selectedDay,
  };
}

export async function createSupplyItem(user: AuthUser, companyId: string, name: unknown, description: unknown) {
  authorize(user, companyId, PERMISSIONS.SUPPLY_MANAGE);
  const itemName = requiredText(name, "Item name");
  const duplicate = await prisma.supplyItem.findFirst({
    where: { companyId, name: { equals: itemName, mode: "insensitive" } },
    select: { id: true, active: true },
  });
  if (duplicate) throw new ApiError(409, duplicate.active ? "This item is already in the catalog" : "This item is archived; restore it from the catalog", "duplicate_supply_item");
  return prisma.supplyItem.create({ data: {
    companyId, name: itemName, description: requiredText(description, "Description", 500),
  }, select: { id: true, name: true, description: true, active: true } });
}

export async function updateSupplyItem(user: AuthUser, companyId: string, id: unknown, name: unknown, description: unknown) {
  authorize(user, companyId, PERMISSIONS.SUPPLY_MANAGE);
  const itemId = requiredText(id, "Item ID");
  const existing = await prisma.supplyItem.findFirst({ where: { id: itemId, companyId }, select: { id: true } });
  if (!existing) throw new ApiError(404, "Supply item not found", "not_found");
  const itemName = requiredText(name, "Item name");
  const duplicate = await prisma.supplyItem.findFirst({
    where: { companyId, id: { not: itemId }, name: { equals: itemName, mode: "insensitive" } },
    select: { id: true },
  });
  if (duplicate) throw new ApiError(409, "Another catalog item already uses this name", "duplicate_supply_item");
  return prisma.supplyItem.update({
    where: { id: itemId },
    data: { name: itemName, description: requiredText(description, "Description", 500) },
    select: { id: true, name: true, description: true, active: true },
  });
}

export async function setSupplyItemActive(user: AuthUser, companyId: string, id: unknown, active: unknown) {
  authorize(user, companyId, PERMISSIONS.SUPPLY_MANAGE);
  if (typeof active !== "boolean") throw new ApiError(400, "Choose whether the supply is active", "invalid_supply_field");
  const itemId = requiredText(id, "Item ID");
  return prisma.$transaction(async (tx) => {
    const existing = await tx.supplyItem.findFirst({
      where: { id: itemId, companyId },
      select: { id: true, name: true, description: true, active: true },
    });
    if (!existing) throw new ApiError(404, "Supply item not found", "not_found");
    if (existing.active === active) return existing;

    const updated = await tx.supplyItem.update({
      where: { id: itemId },
      data: { active },
      select: { id: true, name: true, description: true, active: true },
    });
    await writeAudit({
      userId: user.id,
      userEmail: user.email,
      action: active ? "SUPPLY_ITEM_RESTORED" : "SUPPLY_ITEM_ARCHIVED",
      entityType: "SupplyItem",
      entityId: itemId,
      before: existing,
      after: updated,
    }, tx);
    return updated;
  });
}

export async function deleteSupplyItem(user: AuthUser, companyId: string, id: unknown) {
  authorize(user, companyId, PERMISSIONS.SUPPLY_MANAGE);
  const itemId = requiredText(id, "Item ID");
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.supplyItem.findFirst({
        where: { id: itemId, companyId },
        select: { id: true, name: true, description: true, active: true },
      });
      if (!existing) throw new ApiError(404, "Supply item not found", "not_found");
      const historyCount = await tx.supplyOrderLine.count({ where: { itemId } });
      if (historyCount) {
        throw new ApiError(409, "This supply has order history. Archive it to preserve those records.", "supply_has_history");
      }
      await tx.supplyItem.delete({ where: { id: itemId } });
      await writeAudit({
        userId: user.id,
        userEmail: user.email,
        action: "SUPPLY_ITEM_DELETED",
        entityType: "SupplyItem",
        entityId: itemId,
        before: existing,
      }, tx);
      return { id: itemId, deleted: true };
    });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2003") {
      throw new ApiError(409, "This supply has order history. Archive it to preserve those records.", "supply_has_history");
    }
    throw error;
  }
}

export async function placeSupplyOrder(user: AuthUser, companyId: string, storeId: string, rawLines: unknown, requestId: string) {
  authorize(user, companyId, PERMISSIONS.SUPPLY_ORDER);
  if (user.roleKey !== ROLE_KEYS.SUPPLY_REQUESTER) assertStoreAccess(user, storeId);
  if (!/^[a-f0-9-]{36}$/i.test(requestId)) throw new ApiError(400, "Start a new supply request and try again", "invalid_request");
  if (!Array.isArray(rawLines) || rawLines.length < 1 || rawLines.length > 50) throw new ApiError(400, "Choose between 1 and 50 items", "invalid_order");
  const lines = rawLines.map((row) => {
    const itemId = requiredText(row?.itemId, "Item ID");
    return { itemId, quantity: 1 };
  });
  const ids = [...new Set(lines.map(({ itemId }) => itemId))];
  if (ids.length !== lines.length) throw new ApiError(400, "Each supply can only appear once", "duplicate_supply");
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`supply-request:${user.id}:${requestId}`})) IS NOT NULL AS locked`;
    const previous = await tx.supplyOrder.findUnique({ where: { requestedById_requestId: { requestedById: user.id, requestId } }, select: orderSelect });
    if (previous) {
      if (previous.storeId !== storeId || previous.lines.length !== lines.length || !lines.every((line) => previous.lines.some((existing) => existing.itemId === line.itemId))) {
        throw new ApiError(409, "This request was already used for a different order", "request_conflict");
      }
      return previous;
    }
    const store = await tx.store.findFirst({ where: { id: storeId, companyId, status: "ACTIVE" }, select: { id: true } });
    if (!store) throw new ApiError(404, "Choose an active store in this workspace", "not_found");
    if (await tx.supplyItem.count({ where: { id: { in: ids }, companyId, active: true } }) !== ids.length) {
      throw new ApiError(400, "One or more items are unavailable", "invalid_item");
    }
    const order = await tx.supplyOrder.create({
      data: { companyId, storeId, requestedById: user.id, requestId, lines: { create: lines } },
      select: orderSelect,
    });
    await writeAudit({ userId: user.id, userEmail: user.email, action: "SUPPLY_ORDER_SUBMITTED", entityType: "SupplyOrder", entityId: order.id, after: { storeId, lines } }, tx);
    return order;
  });
}

export async function updateSupplyOrder(user: AuthUser, companyId: string, id: string, status: unknown) {
  authorize(user, companyId, PERMISSIONS.SUPPLY_MANAGE);
  if (status !== "FULFILLED" && status !== "CANCELLED") throw new ApiError(400, "Choose Fulfilled or Cancelled", "invalid_status");
  return prisma.$transaction(async (tx) => {
    const order = await tx.supplyOrder.findFirst({ where: { id, companyId }, select: { storeId: true } });
    if (!order) throw new ApiError(404, "Supply order not found", "not_found");
    assertStoreAccess(user, order.storeId);
    const changed = await tx.supplyOrder.updateMany({
      where: { id, status: "SUBMITTED" },
      data: { status, fulfilledAt: status === "FULFILLED" ? new Date() : null },
    });
    if (!changed.count) throw new ApiError(409, "This order has already been completed or cancelled", "already_processed");
    await writeAudit({ userId: user.id, userEmail: user.email, action: `SUPPLY_ORDER_${status}`, entityType: "SupplyOrder", entityId: id }, tx);
    return { id, status };
  });
}
