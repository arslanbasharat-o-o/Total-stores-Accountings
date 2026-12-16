import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { accessibleStoreFilter, hasPermission, type AuthUser } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { assertCompanyAccess, assertStoreAccess } from "@/server/access";
import { findValidLink } from "./employee-profile-links";
import { writeAudit } from "@/lib/audit";
import { parseAmountToCents } from "@/lib/money";
import { parseDateOnly, toDateInput } from "@/lib/dates";

type Actor = { user: AuthUser } | { token: string };
async function scope(actor: Actor, companyId?: string, permission: string = PERMISSIONS.PAYMENT_VIEW) {
  if ("user" in actor) {
    if (!hasPermission(actor.user, permission)) throw new ApiError(403, "You do not have access to this cash action", "forbidden");
    if (!companyId) throw new ApiError(400, "Choose a workspace", "invalid");
    assertCompanyAccess(actor.user, companyId);
    return { stores: await prisma.store.findMany({ where: { companyId, ...accessibleStoreFilter(actor.user) }, select: { id: true, name: true, status: true } }), email: actor.user.email, userId: actor.user.id, employee: false };
  }
  const link = await findValidLink(prisma, actor.token);
  const assignments = await prisma.employeeStoreAssignment.findMany({ where: { employeeId: link.employeeId, effectiveFrom: { lte: new Date() }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: new Date() } }] }, select: { storeId: true } });
  const ids = [link.employee.storeId, ...assignments.map(a => a.storeId)].filter((id): id is string => !!id);
  return { stores: await prisma.store.findMany({ where: { id: { in: ids }, companyId: link.employee.companyId ?? link.employee.store?.companyId ?? "__none__" }, select: { id: true, name: true, status: true } }), email: `employee:${link.employee.employeeNumber}`, userId: null, employee: true };
}
export function cashBalance(row: { cashCents: number; adnanCents: number; employeeCents: number; expenseCents: number }) {
  return row.cashCents - row.adnanCents - row.employeeCents - row.expenseCents;
}
export async function getCash(actor: Actor, companyId?: string, month = toDateInput(new Date()).slice(0, 7)) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new ApiError(400, "Choose a valid month", "invalid");
  const access = await scope(actor, companyId);
  const reports = await prisma.cashReport.findMany({ where: { storeId: { in: access.stores.map(s => s.id) }, date: { startsWith: month } }, include: { store: { select: { name: true } } }, orderBy: [{ store: { name: "asc" } }, { date: "asc" }] });
  return { stores: access.stores, reports, month };
}
export async function saveCash(actor: Actor, input: Record<string, unknown>) {
  const pickup = input.action === "pickup" || input.action === "reopen";
  if (pickup && "token" in actor) throw new ApiError(403, "Only administrators can change pickup status", "forbidden");
  const access = await scope(actor, typeof input.companyId === "string" ? input.companyId : undefined, pickup ? PERMISSIONS.PAYMENT_APPROVE : PERMISSIONS.PAYMENT_CREATE);
  if (typeof input.storeId !== "string" || !access.stores.some(s => s.id === input.storeId && s.status === "ACTIVE")) throw new ApiError(403, "Choose an assigned active store", "forbidden");
  if ("user" in actor) assertStoreAccess(actor.user, input.storeId);
  if (typeof input.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new ApiError(400, "Choose a valid date", "invalid");
  parseDateOnly(input.date);
  const today = toDateInput(new Date());
  if (input.date > today || (access.employee && !input.date.startsWith(today.slice(0, 7)))) throw new ApiError(400, "Employees can report dates in the current month through today", "invalid_date");
  const storeId = input.storeId, date = input.date;
  const notes = typeof input.notes === "string" ? input.notes.trim() : "";
  if (notes.length > 2000) throw new ApiError(400, "Notes must be at most 2,000 characters", "invalid");
  return prisma.$transaction(async tx => {
    if ("token" in actor) await findValidLink(tx, actor.token, true);
    // Serialize reports for this store, including first creation and pickup.
    await tx.$queryRaw`SELECT "id" FROM "Store" WHERE "id" = ${storeId} FOR UPDATE`;
    const before = await tx.cashReport.findUnique({ where: { storeId_date: { storeId, date } } });
    if ((before?.version ?? 0) !== input.version) throw new ApiError(409, "This report changed. Refresh and try again", "conflict");
    let after;
    if (pickup) {
      if (!before) throw new ApiError(404, "Save a report before pickup", "not_found");
      if (input.action === "reopen" && !notes) throw new ApiError(400, "Enter a reason to reopen this report", "invalid");
      if ((input.action === "pickup") === Boolean(before.pickedUpAt)) throw new ApiError(409, "Pickup status already changed", "conflict");
      after = await tx.cashReport.update({ where: { id: before.id }, data: { pickedUpAt: input.action === "pickup" ? new Date() : null, pickedUpBy: input.action === "pickup" ? access.email : null, version: { increment: 1 }, updatedBy: access.email } });
    } else {
      if (before?.pickedUpAt) throw new ApiError(409, "This cash was picked up. Ask an administrator to reopen the report", "locked");
      const amount = (key: string) => {
        if (typeof input[key] !== "string") throw new ApiError(400, "Enter valid cash amounts", "invalid");
        try { return parseAmountToCents(input[key] as string); } catch { throw new ApiError(400, "Enter nonnegative amounts with at most two decimal places", "invalid"); }
      };
      const values = { cashCents: amount("cash"), adnanCents: amount("adnan"), employeeCents: amount("employee"), expenseCents: amount("expense"), countedCents: input.counted === "" || input.counted == null ? null : amount("counted"), notes, updatedBy: access.email };
      if (cashBalance(values) < 0) throw new ApiError(400, "Withdrawals cannot exceed cash received", "invalid");
      if ((values.adnanCents + values.employeeCents + values.expenseCents > 0 || (values.countedCents !== null && values.countedCents !== cashBalance(values))) && !notes) throw new ApiError(400, "Explain withdrawals, loans, or count differences in the notes", "invalid");
      after = before ? await tx.cashReport.update({ where: { id: before.id }, data: { ...values, version: { increment: 1 } } }) : await tx.cashReport.create({ data: { ...values, storeId, date } });
    }
    await writeAudit({ userId: access.userId, userEmail: access.email, action: pickup ? `CASH_${String(input.action).toUpperCase()}` : "CASH_REPORT_SAVED", entityType: "CashReport", entityId: after.id, before, after, reason: pickup ? notes : undefined }, tx);
    return after;
  });
}
