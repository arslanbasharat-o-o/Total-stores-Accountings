import { randomUUID } from "crypto";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { hasPermission, type AuthUser } from "@/lib/auth/access";
import { ACTIVE_ROLE_KEYS, PERMISSIONS, ROLE_KEYS } from "@/lib/constants";
import { listManagedUsers, updateManagedUser } from "@/server/services/users";
import { currentPeriod, parseDateOnly, toDateInput } from "@/lib/dates";
import { formatCents, parseAmountToCents } from "@/lib/money";
import { assertCompanyAccess, assertStoreAccess } from "@/server/access";
import {
  createBankAccount,
  createEmployee,
  createRecurring,
  createStore,
  listBankAccounts,
  listCategories,
  listEmployees,
  listRecurring,
  listStores,
  listVendors,
  updateBankAccount,
  updateEmployee,
  updateRecurring,
  updateStore,
} from "@/server/services/masterData";
import {
  applyAdjustment,
  cancelPayable,
  createPayable,
  generateRecurringPayables,
  setVariableAmount,
  updatePayable,
} from "@/server/services/payables";
import { getPayableDetail, listPayables } from "@/server/services/payablesQuery";
import {
  approvePayment,
  recordPayment,
  reversePayment,
  verifyCashPayment,
} from "@/server/services/payments";
import { listPayments } from "@/server/services/paymentsQuery";
import {
  confirmMatch,
  manualMatch,
  recordMissingBankPayment,
  reverseMatch,
  runReconciliation,
} from "@/server/services/reconciliation";
import {
  getAgingReport,
  getDashboardData,
  getExpenseMatrix,
  getMonthlyExpenseComparison,
  getReconciliationOverview,
  getStoreFinancialProfile,
} from "@/server/services/reports";
import { listSalaryRecords } from "@/server/services/salaryQuery";
import { listStatements, statementSummary } from "@/server/services/statementsQuery";
import { mergeStoreBusinessDetails } from "@/server/services/store-business-profile";
import { createSupplyItem, getSupplies, placeSupplyOrder, updateSupplyOrder } from "@/server/services/supplies";
import { listUserNotifications, markNotificationRead } from "@/server/services/notifications";
import { HELP_TOPICS } from "@/server/ai/assistant-help";

export interface AssistantToolContext {
  user: AuthUser;
  companyId: string;
}

export interface PendingAssistantAction {
  name: string;
  arguments: Record<string, unknown>;
  summary: string;
  permission: string;
}

export interface AssistantTool {
  name: string;
  description: string;
  permission: string;
  mutates: boolean;
  page?: string;
  parameters: Record<string, unknown>;
  summarize?: (args: Record<string, unknown>) => string;
  run: (context: AssistantToolContext, args: Record<string, unknown>) => Promise<unknown>;
}

type Args = Record<string, unknown>;

function argsRecord(value: unknown): Args {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Args : {};
}

function text(args: Args, key: string, label: string, max = 200): string {
  const value = args[key];
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
    throw new ApiError(400, `Enter a valid ${label.toLowerCase()}`, "invalid_assistant_input");
  }
  return value.trim();
}

function optionalText(args: Args, key: string, max = 500): string | undefined {
  const value = args[key];
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || value.length > max) {
    throw new ApiError(400, `${key} must be text up to ${max} characters`, "invalid_assistant_input");
  }
  return value.trim() || undefined;
}

function optionalInt(args: Args, key: string): number | undefined {
  const value = args[key];
  if (value === undefined || value === null || value === "") return undefined;
  if (!Number.isSafeInteger(value)) throw new ApiError(400, `${key} must be a whole number`, "invalid_assistant_input");
  return value as number;
}

function optionalBoolean(args: Args, key: string): boolean | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "boolean") throw new ApiError(400, `${key} must be true or false`, "invalid_assistant_input");
  return value;
}

function optionalEnum(args: Args, key: string, values: readonly string[], label: string): string | undefined {
  const value = args[key];
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || !values.includes(value)) {
    throw new ApiError(400, `Choose a valid ${label.toLowerCase()}`, "invalid_assistant_input");
  }
  return value;
}

const PAYMENT_METHODS = ["CHECK", "ACH", "ZELLE", "CREDIT_CARD", "DEBIT_CARD", "WIRE", "CASH", "ONLINE", "OTHER"] as const;

function optionalDate(args: Args, key: string): Date | undefined {
  const value = args[key];
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new ApiError(400, `${key} must be a date`, "invalid_assistant_input");
  try {
    return parseDateOnly(value.slice(0, 10));
  } catch {
    throw new ApiError(400, `${key} must be a valid date`, "invalid_assistant_input");
  }
}

function amountCents(args: Args, key = "amountCents", required = true): number | undefined {
  const direct = args[key];
  if (direct !== undefined && direct !== null && direct !== "") {
    if (!Number.isSafeInteger(direct)) throw new ApiError(400, "Amount must be a whole number of cents", "invalid_assistant_input");
    return direct as number;
  }
  const major = args.amount;
  if (major !== undefined && major !== null && major !== "") {
    try {
      return parseAmountToCents(major as string | number);
    } catch {
      throw new ApiError(400, "Enter a valid amount", "invalid_assistant_input");
    }
  }
  if (required) throw new ApiError(400, "Amount is required", "invalid_assistant_input");
  return undefined;
}

async function resolveStore(user: AuthUser, companyId: string, value: unknown) {
  const query = typeof value === "string" ? value.trim() : "";
  if (!query) throw new ApiError(400, "Choose a store", "invalid_assistant_input");
  const exact = await prisma.store.findFirst({
    where: {
      companyId,
      OR: [
        { id: query },
        { name: { equals: query, mode: "insensitive" } },
        { code: { equals: query, mode: "insensitive" } },
      ],
    },
    select: { id: true, name: true, status: true, city: true, state: true },
  });
  if (exact) {
    assertStoreAccess(user, exact.id);
    return exact;
  }
  const matches = await prisma.store.findMany({
    where: { companyId, name: { contains: query, mode: "insensitive" } },
    select: { id: true, name: true, status: true, city: true, state: true },
    take: 6,
  });
  if (matches.length === 1) {
    assertStoreAccess(user, matches[0].id);
    return matches[0];
  }
  if (matches.length > 1) {
    throw new ApiError(409, `Which store did you mean: ${matches.map((store) => store.name).join(", ")}?`, "ambiguous_store");
  }
  throw new ApiError(404, `No store found matching “${query}”.`, "not_found");
}

async function resolveSupplyStore(user: AuthUser, companyId: string, value: unknown) {
  if (user.roleKey !== ROLE_KEYS.SUPPLY_REQUESTER) return resolveStore(user, companyId, value);
  assertCompanyAccess(user, companyId);
  const query = typeof value === "string" ? value.trim() : "";
  if (!query) throw new ApiError(400, "Choose a store", "invalid_assistant_input");
  const exact = await prisma.store.findFirst({
    where: {
      companyId,
      status: "ACTIVE",
      OR: [
        { id: query },
        { name: { equals: query, mode: "insensitive" } },
        { code: { equals: query, mode: "insensitive" } },
      ],
    },
    select: { id: true, name: true, status: true, city: true, state: true },
  });
  if (exact) return exact;
  const matches = await prisma.store.findMany({
    where: { companyId, status: "ACTIVE", name: { contains: query, mode: "insensitive" } },
    select: { id: true, name: true, status: true, city: true, state: true },
    take: 6,
  });
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) throw new ApiError(409, `Which store did you mean: ${matches.map((store) => store.name).join(", ")}?`, "ambiguous_store");
  throw new ApiError(404, `No active store found matching “${query}”.`, "not_found");
}

async function resolveEmployee(user: AuthUser, companyId: string, value: unknown) {
  const query = typeof value === "string" ? value.trim() : "";
  if (!query) throw new ApiError(400, "Choose an employee", "invalid_assistant_input");
  const employee = await prisma.employee.findFirst({
    where: {
      OR: [
        { id: query },
        { employeeNumber: { equals: query, mode: "insensitive" } },
        { name: { equals: query, mode: "insensitive" } },
      ],
      store: { companyId },
    },
    select: { id: true, name: true, employeeNumber: true, storeId: true, status: true },
  });
  if (!employee) {
    const matches = await prisma.employee.findMany({
      where: { name: { contains: query, mode: "insensitive" }, store: { companyId } },
      select: { id: true, name: true, employeeNumber: true, storeId: true },
      take: 6,
    });
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      throw new ApiError(409, `Which employee did you mean: ${matches.map((row) => row.name).join(", ")}?`, "ambiguous_employee");
    }
    throw new ApiError(404, `No employee found matching “${query}”.`, "not_found");
  }
  assertStoreAccess(user, employee.storeId);
  return employee;
}

async function resolveCategory(value: unknown) {
  const query = typeof value === "string" ? value.trim() : "";
  if (!query) throw new ApiError(400, "Choose an expense category", "invalid_assistant_input");
  const category = await prisma.expenseCategory.findFirst({
    where: {
      active: true,
      OR: [
        { id: query },
        { code: { equals: query, mode: "insensitive" } },
        { name: { equals: query, mode: "insensitive" } },
      ],
    },
    select: { id: true, name: true, code: true },
  });
  if (!category) {
    const matches = await prisma.expenseCategory.findMany({
      where: { active: true, name: { contains: query, mode: "insensitive" } },
      select: { id: true, name: true, code: true },
      take: 6,
    });
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      throw new ApiError(409, `Which category did you mean: ${matches.map((row) => row.name).join(", ")}?`, "ambiguous_category");
    }
    throw new ApiError(404, `No expense category found matching “${query}”.`, "not_found");
  }
  return category;
}

async function resolveVendor(companyId: string, value: unknown) {
  const query = typeof value === "string" ? value.trim() : "";
  if (!query) return null;
  const vendor = await prisma.vendor.findFirst({
    where: {
      companyId,
      active: true,
      OR: [
        { id: query },
        { name: { equals: query, mode: "insensitive" } },
      ],
    },
    select: { id: true, name: true },
  });
  if (vendor) return vendor;
  const matches = await prisma.vendor.findMany({
    where: { companyId, active: true, name: { contains: query, mode: "insensitive" } },
    select: { id: true, name: true },
    take: 6,
  });
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new ApiError(409, `Which vendor did you mean: ${matches.map((row) => row.name).join(", ")}?`, "ambiguous_vendor");
  }
  throw new ApiError(404, `No vendor found matching “${query}”.`, "not_found");
}

async function resolveSupplyItem(companyId: string, value: unknown) {
  const query = typeof value === "string" ? value.trim() : "";
  if (!query) throw new ApiError(400, "Choose a supply item", "invalid_assistant_input");
  const item = await prisma.supplyItem.findFirst({
    where: {
      companyId,
      active: true,
      OR: [
        { id: query },
        { name: { equals: query, mode: "insensitive" } },
      ],
    },
    select: { id: true, name: true, description: true },
  });
  if (item) return item;
  const matches = await prisma.supplyItem.findMany({
    where: { companyId, active: true, name: { contains: query, mode: "insensitive" } },
    select: { id: true, name: true, description: true },
    take: 6,
  });
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new ApiError(409, `Which supply did you mean: ${matches.map((row) => row.name).join(", ")}?`, "ambiguous_supply");
  }
  throw new ApiError(404, `No supply found matching “${query}”.`, "not_found");
}

async function resolveBill(user: AuthUser, companyId: string, value: unknown) {
  const query = typeof value === "string" ? value.trim() : "";
  if (!query) throw new ApiError(400, "Choose a bill", "invalid_assistant_input");
  const bill = await prisma.payable.findFirst({
    where: {
      companyId,
      cancelledAt: null,
      OR: [
        { id: query },
        { invoiceNumber: { equals: query, mode: "insensitive" } },
        { description: { equals: query, mode: "insensitive" } },
      ],
    },
    include: { store: { select: { name: true } } },
  });
  if (bill) {
    assertStoreAccess(user, bill.storeId);
    return bill;
  }
  const matches = await prisma.payable.findMany({
    where: {
      companyId,
      cancelledAt: null,
      description: { contains: query, mode: "insensitive" },
    },
    include: { store: { select: { name: true } } },
    take: 6,
  });
  if (matches.length === 1) {
    assertStoreAccess(user, matches[0].storeId);
    return matches[0];
  }
  if (matches.length > 1) {
    throw new ApiError(409, `Which bill did you mean: ${matches.map((row) => `${row.description} (${formatCents(row.totalAmountCents)}, ${row.store.name})`).join("; ")}?`, "ambiguous_bill");
  }
  throw new ApiError(404, `No bill found matching “${query}”.`, "not_found");
}

async function resolvePayment(user: AuthUser, companyId: string, value: unknown) {
  const query = typeof value === "string" ? value.trim() : "";
  if (!query) throw new ApiError(400, "Choose a payment", "invalid_assistant_input");
  const payment = await prisma.payment.findFirst({
    where: {
      companyId,
      OR: [
        { id: query },
        { reference: { equals: query, mode: "insensitive" } },
      ],
    },
    include: { allocations: { include: { payable: { select: { storeId: true } } } } },
  });
  if (!payment) throw new ApiError(404, `No payment found matching “${query}”.`, "not_found");
  assertCompanyAccess(user, payment.companyId);
  payment.allocations.forEach((allocation) => assertStoreAccess(user, allocation.payable.storeId));
  return payment;
}

async function resolveManagedUser(user: AuthUser, companyId: string, value: unknown) {
  const query = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!query) throw new ApiError(400, "Choose a user", "invalid_assistant_input");
  const { users } = await listManagedUsers(user, companyId);
  const exact = users.find((row) =>
    row.id.toLowerCase() === query ||
    row.email.toLowerCase() === query ||
    (row.username ?? "").toLowerCase() === query ||
    row.name.toLowerCase() === query,
  );
  if (exact) return exact;
  const matches = users.filter((row) =>
    row.name.toLowerCase().includes(query) || row.email.toLowerCase().includes(query),
  );
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new ApiError(409, `Which user did you mean: ${matches.map((row) => row.name).join(", ")}?`, "ambiguous_user");
  }
  throw new ApiError(404, `No user found matching “${value}”.`, "not_found");
}

async function resolveBankAccount(user: AuthUser, companyId: string, value: unknown) {
  const query = typeof value === "string" ? value.trim() : "";
  if (!query) return null;
  const account = await prisma.bankAccount.findFirst({
    where: {
      companyId,
      OR: [
        { id: query },
        { nickname: { equals: query, mode: "insensitive" } },
        { last4: query },
      ],
    },
    select: { id: true, nickname: true, last4: true, institution: true, active: true },
  });
  if (account) {
    if (!account.active) throw new ApiError(409, "Choose an active bank account", "inactive_account");
    return account;
  }
  const matches = await prisma.bankAccount.findMany({
    where: { companyId, nickname: { contains: query, mode: "insensitive" } },
    select: { id: true, nickname: true, last4: true, institution: true, active: true },
    take: 6,
  });
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new ApiError(409, `Which bank account did you mean: ${matches.map((row) => `${row.nickname} ••••${row.last4}`).join(", ")}?`, "ambiguous_account");
  }
  throw new ApiError(404, `No bank account found matching “${query}”.`, "not_found");
}

function stringArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 100) {
    throw new ApiError(400, `Choose at least one ${label.toLowerCase()}`, "invalid_assistant_input");
  }
  return value.map((row) => {
    if (typeof row !== "string" || !row.trim()) throw new ApiError(400, `Choose a valid ${label.toLowerCase()}`, "invalid_assistant_input");
    return row.trim();
  });
}

function patchFrom(args: Args, keys: string[]) {
  const patch: Args = {};
  for (const key of keys) if (args[key] !== undefined) patch[key] = args[key];
  return patch;
}

export const ASSISTANT_TOOLS: AssistantTool[] = [
  {
    name: "get_help",
    description: "Return the approved help topics and page links available to this user.",
    permission: "",
    mutates: false,
    parameters: { type: "object", properties: {}, additionalProperties: false },
    run: async ({ user }) => HELP_TOPICS
      .filter((topic) => hasPermission(user, topic.permission))
      .map(({ title, href, answer, tags }) => ({ title, href, answer, tags })),
  },
  {
    name: "get_dashboard",
    description: "Read the dashboard totals, payment progress, and items needing attention for a period.",
    permission: PERMISSIONS.REPORT_VIEW,
    mutates: false,
    page: "/dashboard",
    parameters: {
      type: "object",
      properties: {
        year: { type: "number", description: "Billing year. Defaults to the current year." },
        month: { type: "number", description: "Billing month from 1 to 12. Defaults to the current month." },
        store: { type: "string", description: "Store name or ID." },
        state: { type: "string", description: "Two-letter state code or state name." },
      },
      additionalProperties: false,
    },
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const period = currentPeriod();
      const store = optionalText(args, "store") ? await resolveStore(user, companyId, args.store) : undefined;
      const data = await getDashboardData(user, {
        companyId,
        year: optionalInt(args, "year") ?? period.year,
        month: optionalInt(args, "month") ?? period.month,
        storeId: store?.id,
        state: optionalText(args, "state"),
      });
      return {
        period: data.period,
        metrics: data.metrics,
        stageCounts: data.stageCounts,
        charts: {
          monthly: data.charts.monthly,
          categorySeries: data.charts.categorySeries,
          storeSeries: data.charts.storeSeries,
          agingSeries: data.charts.agingSeries,
        },
        overdue: data.overdue,
      };
    },
  },
  {
    name: "list_stores",
    description: "List stores in the workspace with status and location.",
    permission: PERMISSIONS.STORE_VIEW,
    mutates: false,
    page: "/stores",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    run: async ({ user, companyId }) => {
      const stores = await listStores(user, companyId);
      return stores.map((store) => ({
        id: store.id,
        name: store.name,
        status: store.status,
        city: store.city,
        state: store.state,
        phone: store.phone,
      }));
    },
  },
  {
    name: "list_employees",
    description: "List employees, optionally filtered by store, status, or search text.",
    permission: PERMISSIONS.EMPLOYEE_VIEW,
    mutates: false,
    page: "/employees",
    parameters: {
      type: "object",
      properties: {
        store: { type: "string", description: "Store name or ID." },
        status: { type: "string", enum: ["ACTIVE", "ON_LEAVE", "TERMINATED"] },
        search: { type: "string", description: "Name or employee number." },
      },
      additionalProperties: false,
    },
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const store = optionalText(args, "store") ? await resolveStore(user, companyId, args.store) : undefined;
      const rows = await listEmployees(user, {
        companyId,
        storeId: store?.id,
        status: optionalEnum(args, "status", ["ACTIVE", "ON_LEAVE", "TERMINATED"], "employee status"),
        search: optionalText(args, "search"),
      });
      return rows.slice(0, 100).map((row) => ({
        id: row.id,
        name: row.name,
        store: row.store?.name ?? null,
        status: row.status,
        salaryType: row.salaryType,
        fixedSalaryCents: row.fixedSalaryCents,
        hourlyRateCents: row.hourlyRateCents,
      }));
    },
  },
  {
    name: "list_supplies",
    description: "Read the supply catalog, store orders, and usage estimates.",
    permission: PERMISSIONS.SUPPLY_VIEW,
    mutates: false,
    page: "/supplies",
    parameters: {
      type: "object",
      properties: {
        store: { type: "string", description: "Store name or ID." },
        day: { type: "string", description: "Report date in YYYY-MM-DD format." },
      },
      additionalProperties: false,
    },
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const store = optionalText(args, "store") ? await resolveStore(user, companyId, args.store) : undefined;
      const data = await getSupplies(user, { companyId, storeId: store?.id, day: optionalText(args, "day") });
      return {
        items: data.items,
        stores: data.stores.map((row) => ({ id: row.id, name: row.name, status: row.status })),
        orders: data.orders.slice(0, 40).map((order) => ({
          id: order.id,
          store: order.store.name,
          status: order.status,
          requestedAt: order.createdAt,
          fulfilledAt: order.fulfilledAt,
          items: order.lines.map((line) => ({ name: line.item.name, description: line.item.description })),
        })),
        usage: data.report.slice(0, 40),
      };
    },
  },
  {
    name: "list_bills",
    description: "List bills with status, amounts, and due dates. Use this before updating, cancelling, or paying a bill.",
    permission: PERMISSIONS.PAYABLE_VIEW,
    mutates: false,
    page: "/bills",
    parameters: {
      type: "object",
      properties: {
        store: { type: "string", description: "Store name or ID." },
        status: { type: "string", description: "Lifecycle status such as OVERDUE, DUE, MARKED_PAID, or UNPAID." },
        search: { type: "string", description: "Description, invoice number, vendor, or store code." },
        year: { type: "number" },
        month: { type: "number" },
        limit: { type: "number", description: "Maximum rows from 1 to 50. Defaults to 20." },
      },
      additionalProperties: false,
    },
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const store = optionalText(args, "store") ? await resolveStore(user, companyId, args.store) : undefined;
      const result = await listPayables(user, {
        companyId,
        storeId: store?.id,
        status: optionalText(args, "status"),
        search: optionalText(args, "search"),
        year: optionalInt(args, "year"),
        month: optionalInt(args, "month"),
        pageSize: Math.min(50, Math.max(1, optionalInt(args, "limit") ?? 20)),
      });
      return {
        total: result.total,
        totals: result.totals,
        rows: result.rows.map((row) => ({
          id: row.id,
          store: row.storeName,
          description: row.description,
          category: row.category,
          vendor: row.vendor,
          period: row.billingPeriod,
          dueDate: row.dueDate,
          totalCents: row.totalAmountCents,
          paidCents: row.paidCents,
          outstandingCents: row.outstandingCents,
          status: row.status,
          invoiceNumber: row.invoiceNumber,
        })),
      };
    },
  },
  {
    name: "get_bill",
    description: "Read one bill with its payments and adjustments.",
    permission: PERMISSIONS.PAYABLE_VIEW,
    mutates: false,
    page: "/bills",
    parameters: {
      type: "object",
      properties: { bill: { type: "string", description: "Bill ID, invoice number, or description." } },
      required: ["bill"],
      additionalProperties: false,
    },
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const bill = await resolveBill(user, companyId, args.bill);
      const detail = await getPayableDetail(user, bill.id);
      return {
        id: detail.id,
        store: detail.store.name,
        category: detail.category.name,
        description: detail.description,
        vendor: detail.vendor?.name ?? null,
        employee: detail.employee?.name ?? null,
        period: `${detail.billingYear}-${String(detail.billingMonth).padStart(2, "0")}`,
        dueDate: detail.dueDate,
        totalCents: detail.totalAmountCents,
        paidCents: detail.paidCents,
        verifiedCents: detail.verifiedCents,
        outstandingCents: detail.outstandingCents,
        status: detail.status,
        notes: detail.notes,
        payments: detail.allocations.map((allocation) => ({
          reference: allocation.payment.reference,
          amountCents: allocation.amountCents,
          date: allocation.payment.paymentDate,
          method: allocation.payment.method,
          state: allocation.payment.state,
        })),
        adjustments: detail.adjustments.map((adjustment) => ({
          amountCents: adjustment.amountCents,
          reason: adjustment.reason,
          date: adjustment.createdAt,
        })),
      };
    },
  },
  {
    name: "list_payments",
    description: "List recorded payments with state, method, bank account, and bill allocations.",
    permission: PERMISSIONS.PAYMENT_VIEW,
    mutates: false,
    page: "/payments",
    parameters: {
      type: "object",
      properties: {
        store: { type: "string", description: "Store name or ID." },
        search: { type: "string", description: "Reference, memo, check number, vendor, or employee." },
        method: { type: "string" },
        state: { type: "string", enum: ["RECORDED", "APPROVED", "REVERSED", "FAILED"] },
        year: { type: "number" },
        month: { type: "number" },
        limit: { type: "number" },
      },
      additionalProperties: false,
    },
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const store = optionalText(args, "store") ? await resolveStore(user, companyId, args.store) : undefined;
      const result = await listPayments(user, {
        companyId,
        storeId: store?.id,
        search: optionalText(args, "search"),
        method: optionalEnum(args, "method", PAYMENT_METHODS, "payment method"),
        state: optionalEnum(args, "state", ["RECORDED", "APPROVED", "REVERSED", "FAILED"], "payment state"),
        year: optionalInt(args, "year"),
        month: optionalInt(args, "month"),
        pageSize: Math.min(50, Math.max(1, optionalInt(args, "limit") ?? 20)),
      });
      return {
        total: result.total,
        rows: result.rows.map((row) => ({
          id: row.id,
          reference: row.reference,
          date: row.paymentDate,
          payee: row.vendor ?? row.employee ?? "Other",
          method: row.method,
          state: row.state,
          approvalStatus: row.approvalStatus,
          amountCents: row.amountCents,
          verifiedCents: row.verifiedCents,
          bankAccount: row.bankAccount,
          memo: row.memo,
          allocations: row.allocations.map((allocation) => ({
            bill: allocation.description,
            store: allocation.storeName,
            amountCents: allocation.amountCents,
          })),
        })),
      };
    },
  },
  {
    name: "list_recurring",
    description: "List regular bills and their schedule.",
    permission: PERMISSIONS.RECURRING_VIEW,
    mutates: false,
    page: "/recurring",
    parameters: {
      type: "object",
      properties: { store: { type: "string", description: "Store name or ID." } },
      additionalProperties: false,
    },
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const store = optionalText(args, "store") ? await resolveStore(user, companyId, args.store) : undefined;
      const rows = await listRecurring(user, companyId, store?.id);
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        store: row.store?.name ?? "Unassigned",
        category: row.category.name,
        vendor: row.vendor?.name ?? null,
        amountCents: row.defaultAmountCents,
        frequency: row.frequency,
        dueDay: row.dueDay,
        active: row.active,
        lastGenerated: row.lastGeneratedYear
          ? `${row.lastGeneratedYear}-${String(row.lastGeneratedMonth ?? 1).padStart(2, "0")}`
          : null,
      }));
    },
  },
  {
    name: "list_salaries",
    description: "List salary records with employee, store, net salary, and status.",
    permission: PERMISSIONS.SALARY_VIEW,
    mutates: false,
    page: "/salaries",
    parameters: {
      type: "object",
      properties: {
        store: { type: "string" },
        year: { type: "number" },
        month: { type: "number" },
        status: { type: "string", enum: ["PENDING", "PAID", "CANCELLED"] },
        search: { type: "string" },
      },
      additionalProperties: false,
    },
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const store = optionalText(args, "store") ? await resolveStore(user, companyId, args.store) : undefined;
      const rows = await listSalaryRecords(user, {
        companyId,
        storeId: store?.id,
        year: optionalInt(args, "year"),
        month: optionalInt(args, "month"),
        status: optionalEnum(args, "status", ["PENDING", "PAID", "CANCELLED"], "salary status"),
        search: optionalText(args, "search"),
      });
      return rows.slice(0, 100).map((row) => ({
        id: row.id,
        employee: row.employee.name,
        store: row.store?.name ?? "Unassigned",
        period: `${row.periodYear}-${String(row.periodMonth).padStart(2, "0")}`,
        netSalaryCents: row.netSalaryCents,
        status: row.status,
        paymentStatus: row.payable?.paymentStatus ?? null,
        bankStatus: row.payable?.bankStatus ?? null,
      }));
    },
  },
  {
    name: "list_bank_accounts",
    description: "List bank accounts available to this user.",
    permission: PERMISSIONS.BANKACCOUNT_VIEW,
    mutates: false,
    page: "/bank-statements",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    run: async ({ user, companyId }) => {
      const rows = await listBankAccounts(user, companyId);
      return rows.map((row) => ({
        id: row.id,
        nickname: row.nickname,
        institution: row.institution,
        last4: row.last4,
        type: row.type,
        store: row.store?.name ?? null,
        active: row.active,
      }));
    },
  },
  {
    name: "get_reconciliation",
    description: "Read suggested and confirmed bank matches, unmatched bank entries, exceptions, and statement coverage.",
    permission: PERMISSIONS.RECONCILIATION_VIEW,
    mutates: false,
    page: "/reconciliation",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    run: async ({ user, companyId }) => {
      const data = await getReconciliationOverview(user, companyId);
      return {
        matches: data.matches.slice(0, 40).map((match) => ({
          id: match.id,
          status: match.status,
          confidence: match.confidence,
          confidenceBand: match.confidenceBand,
          amountCents: match.amountCents,
          payment: match.payment?.reference ?? null,
          bankDescription: match.bankTransaction.description,
          bankDate: match.bankTransaction.transactionDate,
          bankAccount: match.bankTransaction.bankAccount.nickname,
        })),
        unmatched: data.unmatched.slice(0, 30).map((row) => ({
          id: row.id,
          date: row.transactionDate,
          description: row.description,
          amountCents: row.debitCents,
          remainingCents: row.debitCents - row.reconciledCents,
          bankAccount: row.bankAccount.nickname,
        })),
        exceptions: data.exceptions.slice(0, 30).map((row) => ({
          id: row.id,
          severity: row.severity,
          title: row.title,
          type: row.type,
          status: row.status,
          amountCents: row.amountCents,
          store: row.store?.name ?? null,
        })),
        statements: data.statements.slice(0, 20).map((row) => ({
          id: row.id,
          bankAccount: row.bankAccount.nickname,
          period: `${toDateInput(row.periodStart)} to ${toDateInput(row.periodEnd)}`,
          status: row.status,
        })),
      };
    },
  },
  {
    name: "list_categories",
    description: "List active expense categories.",
    permission: PERMISSIONS.CATEGORY_VIEW,
    mutates: false,
    page: "/bills",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    run: async () => listCategories(true),
  },
  {
    name: "list_vendors",
    description: "List active vendors.",
    permission: PERMISSIONS.VENDOR_VIEW,
    mutates: false,
    page: "/bills",
    parameters: {
      type: "object",
      properties: { search: { type: "string" } },
      additionalProperties: false,
    },
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      return listVendors(user, { companyId, search: optionalText(args, "search"), activeOnly: true });
    },
  },
  {
    name: "list_users",
    description: "List app users with their role, assigned stores, and account status.",
    permission: PERMISSIONS.USER_VIEW,
    mutates: false,
    page: "/settings",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    run: async ({ user, companyId }) => {
      const data = await listManagedUsers(user, companyId);
      return {
        users: data.users.map((row) => ({
          id: row.id,
          name: row.name,
          email: row.email,
          username: row.username,
          role: row.role.key,
          isActive: row.isActive,
          stores: row.stores.map((store) => store.name),
        })),
        roles: data.roles.map((role) => ({ key: role.key, name: role.name })),
      };
    },
  },
  {
    name: "update_user_access",
    description: "Change a user's role, assigned stores, or active status. Ask which user and what should change.",
    permission: PERMISSIONS.USER_MANAGE,
    mutates: true,
    page: "/settings",
    parameters: {
      type: "object",
      properties: {
        user: { type: "string", description: "User name, email, username, or ID." },
        roleKey: {
          type: "string",
          enum: [...ACTIVE_ROLE_KEYS],
          description: "ACCOUNTANT (Accountant), FINANCE_MANAGER (Admin), SUPER_ADMIN (Developer), or SUPPLY_REQUESTER (Store supply user).",
        },
        storeNames: { type: "array", items: { type: "string" }, description: "Replacement list of store names. Omit to keep current stores." },
        active: { type: "boolean", description: "Whether the account can sign in." },
      },
      required: ["user"],
      additionalProperties: false,
    },
    summarize: (raw) => `Update access for “${String(raw.user ?? "")}”.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const target = await resolveManagedUser(user, companyId, args.user);
      const input: Args = {};
      if (args.roleKey !== undefined) input.roleKey = optionalEnum(args, "roleKey", ACTIVE_ROLE_KEYS, "role");
      if (args.active !== undefined) input.isActive = optionalBoolean(args, "active");
      if (args.storeNames !== undefined) {
        if (!Array.isArray(args.storeNames)) throw new ApiError(400, "Choose the stores for this user", "invalid_assistant_input");
        const storeIds: string[] = [];
        for (const name of args.storeNames) storeIds.push((await resolveStore(user, companyId, name)).id);
        input.storeIds = storeIds;
      }
      if (Object.keys(input).length === 0) throw new ApiError(400, "Choose at least one access detail to change", "invalid_assistant_input");
      return updateManagedUser(user, companyId, target.id, input);
    },
  },
  {
    name: "create_store",
    description: "Create a store. Ask for the store name and state if they are missing.",
    permission: PERMISSIONS.STORE_MANAGE,
    mutates: true,
    page: "/stores",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        code: { type: "string", description: "Short store code. Generated when omitted." },
        state: { type: "string", description: "Two-letter U.S. state code." },
        city: { type: "string" },
        addressLine1: { type: "string" },
        postalCode: { type: "string" },
        phone: { type: "string" },
        email: { type: "string" },
        status: { type: "string", enum: ["ACTIVE", "INACTIVE", "CLOSED"] },
      },
      required: ["name"],
      additionalProperties: false,
    },
    summarize: (raw) => `Add store “${String(raw.name ?? "")}”${raw.state ? ` in ${String(raw.state)}` : ""}.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      return createStore(user, {
        companyId,
        name: text(args, "name", "store name", 120),
        code: optionalText(args, "code", 40),
        state: optionalText(args, "state", 40),
        city: optionalText(args, "city", 120),
        addressLine1: optionalText(args, "addressLine1", 200),
        postalCode: optionalText(args, "postalCode", 20),
        phone: optionalText(args, "phone", 40),
        email: optionalText(args, "email", 200),
        status: optionalText(args, "status", 20),
      });
    },
  },
  {
    name: "update_store",
    description: "Update a store's name, location, contact details, or status.",
    permission: PERMISSIONS.STORE_MANAGE,
    mutates: true,
    page: "/stores",
    parameters: {
      type: "object",
      properties: {
        store: { type: "string", description: "Store name or ID." },
        name: { type: "string" },
        state: { type: "string" },
        city: { type: "string" },
        addressLine1: { type: "string" },
        postalCode: { type: "string" },
        phone: { type: "string" },
        email: { type: "string" },
        status: { type: "string", enum: ["ACTIVE", "INACTIVE", "CLOSED"] },
      },
      required: ["store"],
      additionalProperties: false,
    },
    summarize: (raw) => `Update store “${String(raw.store ?? "")}”.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const store = await resolveStore(user, companyId, args.store);
      const patch = patchFrom(args, ["name", "state", "city", "addressLine1", "postalCode", "phone", "email", "status"]);
      if (Object.keys(patch).length === 0) throw new ApiError(400, "Choose at least one store detail to change", "invalid_assistant_input");
      return updateStore(user, store.id, patch);
    },
  },
  {
    name: "create_employee",
    description: "Create an employee at a store. Ask for the store, name, and pay details when missing.",
    permission: PERMISSIONS.EMPLOYEE_MANAGE,
    mutates: true,
    page: "/employees",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        store: { type: "string", description: "Store name or ID." },
        employeeNumber: { type: "string" },
        email: { type: "string" },
        phone: { type: "string" },
        employmentStartDate: { type: "string", description: "YYYY-MM-DD. Defaults to today." },
        salaryType: { type: "string", enum: ["FIXED", "HOURLY"] },
        fixedSalaryCents: { type: "number" },
        hourlyRateCents: { type: "number" },
        paymentMethod: { type: "string", enum: ["CHECK", "ACH", "ZELLE", "CREDIT_CARD", "DEBIT_CARD", "WIRE", "CASH", "ONLINE", "OTHER"] },
        status: { type: "string", enum: ["ACTIVE", "ON_LEAVE", "TERMINATED"] },
      },
      required: ["name", "store"],
      additionalProperties: false,
    },
    summarize: (raw) => `Add employee “${String(raw.name ?? "")}” at ${String(raw.store ?? "")}.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const store = await resolveStore(user, companyId, args.store);
      return createEmployee(user, {
        name: text(args, "name", "employee name", 120),
        storeId: store.id,
        employeeNumber: optionalText(args, "employeeNumber", 40),
        email: optionalText(args, "email", 200),
        phone: optionalText(args, "phone", 40),
        employmentStartDate: optionalText(args, "employmentStartDate", 20),
        salaryType: optionalText(args, "salaryType", 20),
        fixedSalaryCents: optionalInt(args, "fixedSalaryCents"),
        hourlyRateCents: optionalInt(args, "hourlyRateCents"),
        paymentMethod: optionalText(args, "paymentMethod", 30),
        status: optionalText(args, "status", 20),
      });
    },
  },
  {
    name: "update_employee",
    description: "Update an employee's store, contact details, pay, or status.",
    permission: PERMISSIONS.EMPLOYEE_MANAGE,
    mutates: true,
    page: "/employees",
    parameters: {
      type: "object",
      properties: {
        employee: { type: "string", description: "Employee name, number, or ID." },
        name: { type: "string" },
        store: { type: "string" },
        email: { type: "string" },
        phone: { type: "string" },
        employmentStartDate: { type: "string" },
        salaryType: { type: "string", enum: ["FIXED", "HOURLY"] },
        fixedSalaryCents: { type: "number" },
        hourlyRateCents: { type: "number" },
        paymentMethod: { type: "string", enum: ["CHECK", "ACH", "ZELLE", "CREDIT_CARD", "DEBIT_CARD", "WIRE", "CASH", "ONLINE", "OTHER"] },
        status: { type: "string", enum: ["ACTIVE", "ON_LEAVE", "TERMINATED"] },
      },
      required: ["employee"],
      additionalProperties: false,
    },
    summarize: (raw) => `Update employee “${String(raw.employee ?? "")}”.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const employee = await resolveEmployee(user, companyId, args.employee);
      const patch = patchFrom(args, ["name", "email", "phone", "employmentStartDate", "salaryType", "fixedSalaryCents", "hourlyRateCents", "paymentMethod", "status"]);
      if (args.store !== undefined) {
        const store = await resolveStore(user, companyId, args.store);
        patch.storeId = store.id;
      }
      if (Object.keys(patch).length === 0) throw new ApiError(400, "Choose at least one employee detail to change", "invalid_assistant_input");
      return updateEmployee(user, employee.id, patch);
    },
  },
  {
    name: "create_supply_item",
    description: "Add an item to the store supply catalog.",
    permission: PERMISSIONS.SUPPLY_MANAGE,
    mutates: true,
    page: "/supplies",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        description: { type: "string", description: "A clear description that helps store employees choose the correct item." },
      },
      required: ["name", "description"],
      additionalProperties: false,
    },
    summarize: (raw) => `Add supply “${String(raw.name ?? "")}" with a description.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      return createSupplyItem(user, companyId, text(args, "name", "supply name", 120), text(args, "description", "description", 500));
    },
  },
  {
    name: "place_supply_order",
    description: "Place a supply order for a store. Use list_supplies first when item names are unclear.",
    permission: PERMISSIONS.SUPPLY_ORDER,
    mutates: true,
    page: "/supplies",
    parameters: {
      type: "object",
      properties: {
        store: { type: "string", description: "Store name or ID." },
        items: {
          type: "array",
          description: "One entry per supply item.",
          items: {
            type: "object",
            properties: { name: { type: "string", description: "Supply name or ID." } },
            required: ["name"],
            additionalProperties: false,
          },
        },
      },
      required: ["store", "items"],
      additionalProperties: false,
    },
    summarize: (raw) => `Place a supply order for ${String(raw.store ?? "the store")} with ${Array.isArray(raw.items) ? raw.items.length : 0} item${Array.isArray(raw.items) && raw.items.length === 1 ? "" : "s"}.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const store = await resolveSupplyStore(user, companyId, args.store);
      if (!Array.isArray(args.items) || args.items.length === 0 || args.items.length > 50) {
        throw new ApiError(400, "Choose between 1 and 50 supply items", "invalid_assistant_input");
      }
      const lines = [];
      for (const row of args.items) {
        const itemArgs = argsRecord(row);
        const item = await resolveSupplyItem(companyId, itemArgs.name);
        lines.push({ itemId: item.id });
      }
      return placeSupplyOrder(user, companyId, store.id, lines, randomUUID());
    },
  },
  {
    name: "update_supply_order",
    description: "Mark a supply order fulfilled or cancelled.",
    permission: PERMISSIONS.SUPPLY_MANAGE,
    mutates: true,
    page: "/supplies",
    parameters: {
      type: "object",
      properties: {
        orderId: { type: "string", description: "Supply order ID from list_supplies." },
        status: { type: "string", enum: ["FULFILLED", "CANCELLED"] },
      },
      required: ["orderId", "status"],
      additionalProperties: false,
    },
    summarize: (raw) => `Mark supply order ${String(raw.orderId ?? "")} as ${String(raw.status ?? "").toLowerCase()}.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      return updateSupplyOrder(user, companyId, text(args, "orderId", "order ID", 100), text(args, "status", "order status", 20));
    },
  },
  {
    name: "create_bill",
    description: "Create a bill for a store. Ask for the store, category, description, amount, and due date when missing.",
    permission: PERMISSIONS.PAYABLE_CREATE,
    mutates: true,
    page: "/bills",
    parameters: {
      type: "object",
      properties: {
        store: { type: "string", description: "Store name or ID." },
        category: { type: "string", description: "Category name, code, or ID." },
        description: { type: "string" },
        amountCents: { type: "number", description: "Whole cents. Prefer this over amount." },
        amount: { type: "string", description: "Major-unit amount such as 1250.00. Used only when amountCents is absent." },
        dueDate: { type: "string", description: "YYYY-MM-DD." },
        billingYear: { type: "number" },
        billingMonth: { type: "number" },
        vendor: { type: "string", description: "Vendor name or ID." },
        employee: { type: "string", description: "Employee name, number, or ID." },
        invoiceNumber: { type: "string" },
        notes: { type: "string" },
      },
      required: ["store", "category", "description", "dueDate"],
      additionalProperties: false,
    },
    summarize: (raw) => `Add a bill for ${String(raw.store ?? "the store")}: “${String(raw.description ?? "")}”${raw.amount || raw.amountCents ? ` for ${formatCents(Number(raw.amountCents ?? 0) || parseAmountToCents(raw.amount as string | number))}` : ""}.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const store = await resolveStore(user, companyId, args.store);
      const category = await resolveCategory(args.category);
      const vendor = await resolveVendor(companyId, args.vendor);
      const employee = optionalText(args, "employee") ? await resolveEmployee(user, companyId, args.employee) : undefined;
      const dueDate = optionalDate(args, "dueDate");
      if (!dueDate) throw new ApiError(400, "Choose a due date", "invalid_assistant_input");
      const amount = amountCents(args, "amountCents", false);
      return createPayable(user, {
        companyId,
        storeId: store.id,
        categoryId: category.id,
        vendorId: vendor?.id ?? null,
        employeeId: employee?.id ?? null,
        billingYear: optionalInt(args, "billingYear") ?? dueDate.getFullYear(),
        billingMonth: optionalInt(args, "billingMonth") ?? dueDate.getMonth() + 1,
        invoiceNumber: optionalText(args, "invoiceNumber", 120),
        dueDate,
        description: text(args, "description", "description", 500),
        amountCents: amount,
        source: "MANUAL",
        notes: optionalText(args, "notes", 2_000),
      });
    },
  },
  {
    name: "update_bill",
    description: "Update a bill's description, amount, due date, vendor, invoice number, or notes.",
    permission: PERMISSIONS.PAYABLE_EDIT,
    mutates: true,
    page: "/bills",
    parameters: {
      type: "object",
      properties: {
        bill: { type: "string", description: "Bill ID, invoice number, or description." },
        description: { type: "string" },
        amountCents: { type: "number" },
        amount: { type: "string" },
        dueDate: { type: "string" },
        vendor: { type: "string" },
        invoiceNumber: { type: "string" },
        notes: { type: "string" },
      },
      required: ["bill"],
      additionalProperties: false,
    },
    summarize: (raw) => `Update bill “${String(raw.bill ?? "")}”.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const bill = await resolveBill(user, companyId, args.bill);
      const patch: {
        description?: string;
        dueDate?: Date;
        invoiceNumber?: string | null;
        amountCents?: number;
        vendorId?: string | null;
        notes?: string | null;
      } = {};
      if (args.description !== undefined) patch.description = text(args, "description", "description", 500);
      if (args.dueDate !== undefined) {
        const dueDate = optionalDate(args, "dueDate");
        if (!dueDate) throw new ApiError(400, "Choose a valid due date", "invalid_assistant_input");
        patch.dueDate = dueDate;
      }
      if (args.amountCents !== undefined || args.amount !== undefined) patch.amountCents = amountCents(args, "amountCents", true);
      if (args.vendor !== undefined) {
        const vendor = await resolveVendor(companyId, args.vendor);
        patch.vendorId = vendor?.id ?? null;
      }
      if (args.invoiceNumber !== undefined) patch.invoiceNumber = optionalText(args, "invoiceNumber", 120) ?? null;
      if (args.notes !== undefined) patch.notes = optionalText(args, "notes", 2_000) ?? null;
      if (Object.keys(patch).length === 0) throw new ApiError(400, "Choose at least one bill detail to change", "invalid_assistant_input");
      return updatePayable(user, bill.id, patch, "Updated by the in-app assistant");
    },
  },
  {
    name: "cancel_bill",
    description: "Cancel a bill with a reason. Only bills with no recorded or bank-verified payments can be cancelled.",
    permission: PERMISSIONS.PAYABLE_CANCEL,
    mutates: true,
    page: "/bills",
    parameters: {
      type: "object",
      properties: {
        bill: { type: "string", description: "Bill ID, invoice number, or description." },
        reason: { type: "string" },
      },
      required: ["bill", "reason"],
      additionalProperties: false,
    },
    summarize: (raw) => `Cancel bill “${String(raw.bill ?? "")}”. Reason: ${String(raw.reason ?? "")}.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const bill = await resolveBill(user, companyId, args.bill);
      return cancelPayable(user, bill.id, text(args, "reason", "cancellation reason", 500));
    },
  },
  {
    name: "record_payment",
    description: "Record a payment for one or more bills. Ask for the bill, amount, date, and method when missing.",
    permission: PERMISSIONS.PAYMENT_CREATE,
    mutates: true,
    page: "/payments",
    parameters: {
      type: "object",
      properties: {
        bills: { type: "array", items: { type: "string" }, description: "Bill IDs, invoice numbers, or descriptions." },
        amountCents: { type: "number" },
        amount: { type: "string" },
        paymentDate: { type: "string", description: "YYYY-MM-DD. Defaults to today." },
        method: { type: "string", enum: ["CHECK", "ACH", "ZELLE", "CREDIT_CARD", "DEBIT_CARD", "WIRE", "CASH", "ONLINE", "OTHER"] },
        bankAccount: { type: "string", description: "Bank account nickname, last four digits, or ID." },
        checkNumber: { type: "string" },
        memo: { type: "string" },
      },
      required: ["bills", "method"],
      additionalProperties: false,
    },
    summarize: (raw) => `Record a ${String(raw.method ?? "").toLowerCase()} payment for ${Array.isArray(raw.bills) ? raw.bills.length : 0} bill${Array.isArray(raw.bills) && raw.bills.length === 1 ? "" : "s"}${raw.amount || raw.amountCents ? ` totalling ${formatCents(Number(raw.amountCents ?? 0) || parseAmountToCents(raw.amount as string | number))}` : ""}.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const references = stringArray(args.bills, "bill");
      const bills = [];
      for (const reference of references) bills.push(await resolveBill(user, companyId, reference));
      const bankAccount = optionalText(args, "bankAccount") ? await resolveBankAccount(user, companyId, args.bankAccount) : null;
      const amount = amountCents(args, "amountCents", false);
      const paymentDate = optionalDate(args, "paymentDate") ?? new Date();
      const method = optionalEnum(args, "method", PAYMENT_METHODS, "payment method");
      if (!method) throw new ApiError(400, "Choose a payment method", "invalid_assistant_input");
      return recordPayment(user, {
        payableIds: bills.map((bill) => bill.id),
        amountCents: amount,
        paymentDate,
        method: method as never,
        bankAccountId: bankAccount?.id ?? null,
        checkNumber: optionalText(args, "checkNumber", 100) ?? null,
        memo: optionalText(args, "memo", 2_000) ?? null,
      });
    },
  },
  {
    name: "approve_payment",
    description: "Approve a recorded payment.",
    permission: PERMISSIONS.PAYMENT_APPROVE,
    mutates: true,
    page: "/payments",
    parameters: {
      type: "object",
      properties: {
        payment: { type: "string", description: "Payment reference or ID." },
        note: { type: "string" },
      },
      required: ["payment"],
      additionalProperties: false,
    },
    summarize: (raw) => `Approve payment ${String(raw.payment ?? "")}.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const payment = await resolvePayment(user, companyId, args.payment);
      return approvePayment(user, payment.id, optionalText(args, "note", 500));
    },
  },
  {
    name: "reverse_payment",
    description: "Reverse a recorded payment with a reason.",
    permission: PERMISSIONS.PAYMENT_REVERSE,
    mutates: true,
    page: "/payments",
    parameters: {
      type: "object",
      properties: {
        payment: { type: "string", description: "Payment reference or ID." },
        reason: { type: "string" },
      },
      required: ["payment", "reason"],
      additionalProperties: false,
    },
    summarize: (raw) => `Reverse payment ${String(raw.payment ?? "")}. Reason: ${String(raw.reason ?? "")}.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const payment = await resolvePayment(user, companyId, args.payment);
      return reversePayment(user, payment.id, text(args, "reason", "reversal reason", 500));
    },
  },
  {
    name: "verify_cash_payment",
    description: "Verify cash evidence for a cash payment.",
    permission: PERMISSIONS.PAYMENT_APPROVE,
    mutates: true,
    page: "/payments",
    parameters: {
      type: "object",
      properties: {
        payment: { type: "string", description: "Payment reference or ID." },
        evidenceNote: { type: "string" },
      },
      required: ["payment", "evidenceNote"],
      additionalProperties: false,
    },
    summarize: (raw) => `Verify cash evidence for payment ${String(raw.payment ?? "")}.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const payment = await resolvePayment(user, companyId, args.payment);
      return verifyCashPayment(user, payment.id, text(args, "evidenceNote", "evidence note", 500));
    },
  },
  {
    name: "run_reconciliation",
    description: "Find bank matches for a bank account or period.",
    permission: PERMISSIONS.RECONCILIATION_RUN,
    mutates: true,
    page: "/reconciliation",
    parameters: {
      type: "object",
      properties: {
        bankAccount: { type: "string", description: "Bank account nickname, last four digits, or ID." },
        year: { type: "number" },
        month: { type: "number" },
        autoConfirm: { type: "boolean", description: "Confirm high-confidence matches automatically." },
      },
      additionalProperties: false,
    },
    summarize: (raw) => `Find bank matches${raw.bankAccount ? ` for ${String(raw.bankAccount)}` : ""}${raw.month && raw.year ? ` in ${String(raw.month)}/${String(raw.year)}` : ""}.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const bankAccount = optionalText(args, "bankAccount") ? await resolveBankAccount(user, companyId, args.bankAccount) : undefined;
      return runReconciliation(user, {
        companyId,
        bankAccountId: bankAccount?.id,
        year: optionalInt(args, "year"),
        month: optionalInt(args, "month"),
        autoConfirm: optionalBoolean(args, "autoConfirm"),
      });
    },
  },
  {
    name: "confirm_match",
    description: "Confirm a suggested reconciliation match.",
    permission: PERMISSIONS.RECONCILIATION_APPROVE,
    mutates: true,
    page: "/reconciliation",
    parameters: {
      type: "object",
      properties: { matchId: { type: "string", description: "Match ID from get_reconciliation." } },
      required: ["matchId"],
      additionalProperties: false,
    },
    summarize: (raw) => `Confirm match ${String(raw.matchId ?? "")}.`,
    run: async ({ user }, raw) => {
      const args = argsRecord(raw);
      return confirmMatch(user, text(args, "matchId", "match ID", 100));
    },
  },
  {
    name: "reverse_match",
    description: "Reverse a confirmed reconciliation match with a reason.",
    permission: PERMISSIONS.RECONCILIATION_REVERSE,
    mutates: true,
    page: "/reconciliation",
    parameters: {
      type: "object",
      properties: {
        matchId: { type: "string" },
        reason: { type: "string" },
      },
      required: ["matchId", "reason"],
      additionalProperties: false,
    },
    summarize: (raw) => `Reverse match ${String(raw.matchId ?? "")}. Reason: ${String(raw.reason ?? "")}.`,
    run: async ({ user }, raw) => {
      const args = argsRecord(raw);
      return reverseMatch(user, text(args, "matchId", "match ID", 100), text(args, "reason", "reversal reason", 500));
    },
  },
  {
    name: "create_recurring",
    description: "Create a regular bill template. Fixed templates need a default amount.",
    permission: PERMISSIONS.RECURRING_MANAGE,
    mutates: true,
    page: "/recurring",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        store: { type: "string" },
        category: { type: "string" },
        expenseType: { type: "string", enum: ["FIXED", "VARIABLE", "ONE_TIME"] },
        amountCents: { type: "number" },
        amount: { type: "string" },
        frequency: { type: "string", enum: ["MONTHLY", "QUARTERLY", "SEMI_ANNUAL", "ANNUAL", "WEEKLY"] },
        dueDay: { type: "number" },
        vendor: { type: "string" },
        paymentMethod: { type: "string", enum: ["CHECK", "ACH", "ZELLE", "CREDIT_CARD", "DEBIT_CARD", "WIRE", "CASH", "ONLINE", "OTHER"] },
        bankAccount: { type: "string" },
        startDate: { type: "string" },
        endDate: { type: "string" },
      },
      required: ["name", "store", "category"],
      additionalProperties: false,
    },
    summarize: (raw) => `Add regular bill “${String(raw.name ?? "")}” for ${String(raw.store ?? "the store")}.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const store = await resolveStore(user, companyId, args.store);
      const category = await resolveCategory(args.category);
      const vendor = await resolveVendor(companyId, args.vendor);
      const bankAccount = optionalText(args, "bankAccount") ? await resolveBankAccount(user, companyId, args.bankAccount) : undefined;
      return createRecurring(user, {
        companyId,
        storeId: store.id,
        categoryId: category.id,
        vendorId: vendor?.id,
        bankAccountId: bankAccount?.id,
        name: text(args, "name", "regular bill name", 120),
        expenseType: optionalText(args, "expenseType", 20),
        defaultAmountCents: amountCents(args, "amountCents", false),
        frequency: optionalText(args, "frequency", 20),
        dueDay: optionalInt(args, "dueDay"),
        paymentMethod: optionalText(args, "paymentMethod", 30),
        startDate: optionalText(args, "startDate", 20),
        endDate: optionalText(args, "endDate", 20),
      });
    },
  },
  {
    name: "update_recurring",
    description: "Update a regular bill template.",
    permission: PERMISSIONS.RECURRING_MANAGE,
    mutates: true,
    page: "/recurring",
    parameters: {
      type: "object",
      properties: {
        recurringId: { type: "string", description: "Regular bill ID from list_recurring." },
        name: { type: "string" },
        amountCents: { type: "number" },
        amount: { type: "string" },
        frequency: { type: "string", enum: ["MONTHLY", "QUARTERLY", "SEMI_ANNUAL", "ANNUAL", "WEEKLY"] },
        dueDay: { type: "number" },
        active: { type: "boolean" },
      },
      required: ["recurringId"],
      additionalProperties: false,
    },
    summarize: (raw) => `Update regular bill ${String(raw.recurringId ?? "")}.`,
    run: async ({ user }, raw) => {
      const args = argsRecord(raw);
      const patch = patchFrom(args, ["name", "frequency", "dueDay", "active"]);
      if (args.amountCents !== undefined || args.amount !== undefined) patch.defaultAmountCents = amountCents(args, "amountCents", true);
      if (Object.keys(patch).length === 0) throw new ApiError(400, "Choose at least one regular bill detail to change", "invalid_assistant_input");
      return updateRecurring(user, text(args, "recurringId", "regular bill ID", 100), patch);
    },
  },
  {
    name: "generate_recurring_bills",
    description: "Generate bills from active regular bill templates for a month.",
    permission: PERMISSIONS.RECURRING_MANAGE,
    mutates: true,
    page: "/recurring",
    parameters: {
      type: "object",
      properties: {
        year: { type: "number" },
        month: { type: "number" },
        store: { type: "string" },
        dryRun: { type: "boolean" },
      },
      required: ["year", "month"],
      additionalProperties: false,
    },
    summarize: (raw) => `Generate regular bills for ${String(raw.month ?? "")}/${String(raw.year ?? "")}${raw.store ? ` at ${String(raw.store)}` : ""}.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const store = optionalText(args, "store") ? await resolveStore(user, companyId, args.store) : undefined;
      return generateRecurringPayables(user, {
        companyId,
        year: optionalInt(args, "year") ?? currentPeriod().year,
        month: optionalInt(args, "month") ?? currentPeriod().month,
        storeId: store?.id,
        dryRun: optionalBoolean(args, "dryRun"),
      });
    },
  },
  {
    name: "create_bank_account",
    description: "Add a bank account. Only the last four digits are stored.",
    permission: PERMISSIONS.BANKACCOUNT_MANAGE,
    mutates: true,
    page: "/bank-statements",
    parameters: {
      type: "object",
      properties: {
        institution: { type: "string" },
        nickname: { type: "string" },
        last4: { type: "string", description: "Exactly four digits." },
        type: { type: "string", enum: ["CHECKING", "SAVINGS", "CREDIT_CARD", "DEBIT_CARD", "OTHER"] },
        store: { type: "string" },
        openingBalanceCents: { type: "number" },
        notes: { type: "string" },
      },
      required: ["institution", "nickname", "last4"],
      additionalProperties: false,
    },
    summarize: (raw) => `Add bank account “${String(raw.nickname ?? "")}” ending ${String(raw.last4 ?? "")}.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const store = optionalText(args, "store") ? await resolveStore(user, companyId, args.store) : undefined;
      return createBankAccount(user, {
        companyId,
        institution: text(args, "institution", "institution", 120),
        nickname: text(args, "nickname", "account nickname", 120),
        last4: text(args, "last4", "last four digits", 4),
        type: optionalText(args, "type", 30),
        storeId: store?.id,
        openingBalanceCents: optionalInt(args, "openingBalanceCents"),
        notes: optionalText(args, "notes", 500),
      });
    },
  },
  {
    name: "update_bank_account",
    description: "Update a bank account's nickname, institution, last four digits, store, or active state.",
    permission: PERMISSIONS.BANKACCOUNT_MANAGE,
    mutates: true,
    page: "/bank-statements",
    parameters: {
      type: "object",
      properties: {
        account: { type: "string", description: "Bank account nickname, last four digits, or ID." },
        nickname: { type: "string" },
        institution: { type: "string" },
        last4: { type: "string" },
        type: { type: "string", enum: ["CHECKING", "SAVINGS", "CREDIT_CARD", "DEBIT_CARD", "OTHER"] },
        store: { type: "string" },
        active: { type: "boolean" },
      },
      required: ["account"],
      additionalProperties: false,
    },
    summarize: (raw) => `Update bank account ${String(raw.account ?? "")}.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const account = await resolveBankAccount(user, companyId, args.account);
      if (!account) throw new ApiError(404, "Bank account not found", "not_found");
      const patch = patchFrom(args, ["nickname", "institution", "last4", "type", "active"]);
      if (args.store !== undefined) {
        const store = await resolveStore(user, companyId, args.store);
        patch.storeId = store.id;
      }
      if (Object.keys(patch).length === 0) throw new ApiError(400, "Choose at least one bank account detail to change", "invalid_assistant_input");
      return updateBankAccount(user, account.id, patch);
    },
  },
  {
    name: "get_aging_report",
    description: "Read unpaid bill aging buckets across stores (not due, 1-30, 31-60, 61-90, over 90 days).",
    permission: PERMISSIONS.REPORT_VIEW,
    mutates: false,
    page: "/reports",
    parameters: {
      type: "object",
      properties: {
        store: { type: "string" },
        state: { type: "string" },
        category: { type: "string" },
      },
      additionalProperties: false,
    },
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const store = optionalText(args, "store") ? await resolveStore(user, companyId, args.store) : undefined;
      const category = optionalText(args, "category") ? await resolveCategory(args.category) : undefined;
      return getAgingReport(user, {
        companyId,
        storeId: store?.id,
        state: optionalText(args, "state"),
        categoryId: category?.id,
      });
    },
  },
  {
    name: "get_expense_matrix",
    description: "Read expenses grouped by store and category for a billing month.",
    permission: PERMISSIONS.REPORT_VIEW,
    mutates: false,
    page: "/reports",
    parameters: {
      type: "object",
      properties: {
        year: { type: "number" },
        month: { type: "number" },
        store: { type: "string" },
        state: { type: "string" },
      },
      additionalProperties: false,
    },
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const period = currentPeriod();
      const store = optionalText(args, "store") ? await resolveStore(user, companyId, args.store) : undefined;
      return getExpenseMatrix(user, {
        companyId,
        year: optionalInt(args, "year") ?? period.year,
        month: optionalInt(args, "month") ?? period.month,
        storeId: store?.id,
        state: optionalText(args, "state"),
      });
    },
  },
  {
    name: "get_monthly_comparison",
    description: "Read month-by-month total, paid, confirmed, and remaining bill amounts.",
    permission: PERMISSIONS.REPORT_VIEW,
    mutates: false,
    page: "/reports",
    parameters: {
      type: "object",
      properties: {
        year: { type: "number" },
        month: { type: "number" },
        store: { type: "string" },
        state: { type: "string" },
      },
      additionalProperties: false,
    },
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const period = currentPeriod();
      const store = optionalText(args, "store") ? await resolveStore(user, companyId, args.store) : undefined;
      return getMonthlyExpenseComparison(
        user,
        companyId,
        optionalInt(args, "year") ?? period.year,
        optionalInt(args, "month") ?? period.month,
        { storeId: store?.id, state: optionalText(args, "state") },
      );
    },
  },
  {
    name: "get_store_profile",
    description: "Read a store's financial profile, overdue totals, active employees, and regular bills.",
    permission: PERMISSIONS.REPORT_VIEW,
    mutates: false,
    page: "/reports",
    parameters: {
      type: "object",
      properties: {
        store: { type: "string", description: "Store name, store ID, or record ID." },
      },
      required: ["store"],
      additionalProperties: false,
    },
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const store = await resolveStore(user, companyId, args.store);
      return getStoreFinancialProfile(user, store.id);
    },
  },
  {
    name: "list_statements",
    description: "List uploaded bank statements and transaction match counts.",
    permission: PERMISSIONS.STATEMENT_VIEW,
    mutates: false,
    page: "/bank-statements",
    parameters: {
      type: "object",
      properties: {
        from: { type: "string", description: "Optional start date YYYY-MM-DD." },
        to: { type: "string", description: "Optional end date YYYY-MM-DD." },
      },
      additionalProperties: false,
    },
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const [rows, summary] = await Promise.all([
        listStatements(user, companyId, optionalDate(args, "from"), optionalDate(args, "to")),
        statementSummary(user, companyId),
      ]);
      return {
        summary,
        statements: rows.slice(0, 60).map((row) => ({
          id: row.id,
          account: row.bankAccount.nickname,
          last4: row.bankAccount.last4,
          fileName: row.fileName,
          periodStart: toDateInput(row.periodStart),
          periodEnd: toDateInput(row.periodEnd),
          status: row.status,
          transactions: row._count.transactions,
        })),
      };
    },
  },
  {
    name: "list_notifications",
    description: "List open or recent notifications for the signed-in user.",
    permission: PERMISSIONS.NOTIFICATION_VIEW,
    mutates: false,
    page: "/reconciliation",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    run: async ({ user }) => listUserNotifications(user),
  },
  {
    name: "mark_notification_read",
    description: "Mark a notification as read.",
    permission: PERMISSIONS.NOTIFICATION_VIEW,
    mutates: true,
    page: "/reconciliation",
    parameters: {
      type: "object",
      properties: {
        notificationId: { type: "string", description: "Notification ID." },
      },
      required: ["notificationId"],
      additionalProperties: false,
    },
    summarize: () => "Mark notification as read.",
    run: async ({ user }, raw) => {
      const args = argsRecord(raw);
      return markNotificationRead(user, text(args, "notificationId", "notification ID", 80));
    },
  },
  {
    name: "set_bill_amount",
    description: "Set the dollar amount (in whole cents) on an awaiting-amount or variable bill.",
    permission: PERMISSIONS.PAYABLE_EDIT,
    mutates: true,
    page: "/payables",
    parameters: {
      type: "object",
      properties: {
        bill: { type: "string", description: "Bill ID, invoice number, or description." },
        amountCents: { type: "number", description: "Total amount in whole cents, for example 12500 for $125.00." },
        dueDate: { type: "string", description: "Optional due date YYYY-MM-DD." },
        invoiceNumber: { type: "string" },
        notes: { type: "string" },
      },
      required: ["bill", "amountCents"],
      additionalProperties: false,
    },
    summarize: (raw) => `Set bill amount on ${String(raw.bill ?? "bill")} to ${formatCents(Number(raw.amountCents ?? 0))}.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const bill = await resolveBill(user, companyId, args.bill);
      const amount = amountCents(args, "amountCents", true)!;
      return setVariableAmount(user, bill.id, amount, {
        dueDate: optionalDate(args, "dueDate"),
        invoiceNumber: optionalText(args, "invoiceNumber", 100),
        notes: optionalText(args, "notes", 1000),
      });
    },
  },
  {
    name: "adjust_bill",
    description: "Add or subtract an adjustment (in whole cents) on an existing bill with a reason.",
    permission: PERMISSIONS.PAYABLE_EDIT,
    mutates: true,
    page: "/payables",
    parameters: {
      type: "object",
      properties: {
        bill: { type: "string", description: "Bill ID, invoice number, or description." },
        amountCents: { type: "number", description: "Signed adjustment in whole cents, positive to increase or negative to reduce." },
        reason: { type: "string", description: "Short reason for the adjustment." },
      },
      required: ["bill", "amountCents", "reason"],
      additionalProperties: false,
    },
    summarize: (raw) => `Adjust bill ${String(raw.bill ?? "")} by ${formatCents(Number(raw.amountCents ?? 0))}: ${String(raw.reason ?? "")}.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const bill = await resolveBill(user, companyId, args.bill);
      const adjustment = args.amountCents;
      if (typeof adjustment !== "number" || !Number.isSafeInteger(adjustment) || adjustment === 0) {
        throw new ApiError(400, "Adjustment amount must be a non-zero whole number of cents", "invalid_assistant_input");
      }
      return applyAdjustment(user, bill.id, adjustment, text(args, "reason", "reason", 300));
    },
  },
  {
    name: "manual_match",
    description: "Manually match a recorded payment to an unmatched bank transaction.",
    permission: PERMISSIONS.RECONCILIATION_APPROVE,
    mutates: true,
    page: "/reconciliation",
    parameters: {
      type: "object",
      properties: {
        payment: { type: "string", description: "Payment ID or reference." },
        bankTransactionId: { type: "string", description: "Bank transaction ID from get_reconciliation." },
        amountCents: { type: "number", description: "Optional matched amount in whole cents." },
        notes: { type: "string" },
      },
      required: ["payment", "bankTransactionId"],
      additionalProperties: false,
    },
    summarize: (raw) => `Match payment ${String(raw.payment ?? "")} to bank transaction ${String(raw.bankTransactionId ?? "")}.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const payment = await resolvePayment(user, companyId, args.payment);
      return manualMatch(user, {
        paymentId: payment.id,
        bankTransactionId: text(args, "bankTransactionId", "bank transaction ID", 80),
        amountCents: amountCents(args, "amountCents", false),
        notes: optionalText(args, "notes", 500),
      });
    },
  },
  {
    name: "record_missing_bank_payment",
    description: "Create a missing payment directly from an unmatched bank transaction and link it to a bill.",
    permission: PERMISSIONS.RECONCILIATION_APPROVE,
    mutates: true,
    page: "/reconciliation",
    parameters: {
      type: "object",
      properties: {
        bill: { type: "string", description: "Bill ID, invoice number, or description." },
        bankTransactionId: { type: "string", description: "Bank transaction ID from get_reconciliation." },
        amountCents: { type: "number", description: "Optional amount in whole cents." },
        method: { type: "string", enum: [...PAYMENT_METHODS] },
        notes: { type: "string", description: "Review notes explaining the recorded payment." },
      },
      required: ["bill", "bankTransactionId", "notes"],
      additionalProperties: false,
    },
    summarize: (raw) => `Record missing bank payment for ${String(raw.bill ?? "bill")} from bank entry ${String(raw.bankTransactionId ?? "")}.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const bill = await resolveBill(user, companyId, args.bill);
      const method = optionalEnum(args, "method", PAYMENT_METHODS, "payment method") as
        | (typeof PAYMENT_METHODS)[number]
        | undefined;
      return recordMissingBankPayment(user, {
        payableId: bill.id,
        bankTransactionId: text(args, "bankTransactionId", "bank transaction ID", 80),
        amountCents: amountCents(args, "amountCents", false),
        method,
        notes: text(args, "notes", "review notes", 500),
      });
    },
  },
  {
    name: "update_store_details",
    description: "Update private store details such as landlord payee, rent amount, tax ID, or utility accounts.",
    permission: PERMISSIONS.STORE_DETAILS_MANAGE,
    mutates: true,
    page: "/stores",
    parameters: {
      type: "object",
      properties: {
        store: { type: "string", description: "Store name, store ID, or record ID." },
        taxId: { type: "string" },
        landlordPayee: { type: "string" },
        landlordContact: { type: "string" },
        rentAmount: { type: "string", description: "Monthly rent, for example 3200.00." },
        electricityProvider: { type: "string" },
        electricityAccount: { type: "string" },
        internetProvider: { type: "string" },
        internetAccount: { type: "string" },
        securityProvider: { type: "string" },
        securityAccount: { type: "string" },
        notes: { type: "string" },
      },
      required: ["store"],
      additionalProperties: false,
    },
    summarize: (raw) => `Update private store details for ${String(raw.store ?? "store")}.`,
    run: async ({ user, companyId }, raw) => {
      const args = argsRecord(raw);
      const store = await resolveStore(user, companyId, args.store);
      const details = patchFrom(args, [
        "taxId",
        "landlordPayee",
        "landlordContact",
        "rentAmount",
        "electricityProvider",
        "electricityAccount",
        "internetProvider",
        "internetAccount",
        "securityProvider",
        "securityAccount",
        "notes",
      ]);
      if (Object.keys(details).length === 0) {
        throw new ApiError(400, "Choose at least one store detail to update", "invalid_assistant_input");
      }
      return mergeStoreBusinessDetails(user, store.id, details);
    },
  },
];

export function getAssistantTool(name: string): AssistantTool | undefined {
  return ASSISTANT_TOOLS.find((tool) => tool.name === name);
}

export function toolsForUser(user: AuthUser): AssistantTool[] {
  return ASSISTANT_TOOLS.filter((tool) => !tool.permission || hasPermission(user, tool.permission));
}

export function summarizeAction(tool: AssistantTool, rawArguments: unknown): string {
  const args = argsRecord(rawArguments);
  if (tool.summarize) return tool.summarize(args);
  return `Run ${tool.name.replaceAll("_", " ")}.`;
}

export { toDateInput };
