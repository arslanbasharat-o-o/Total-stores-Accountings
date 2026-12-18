import { createHash } from "node:crypto";
import type { AuthUser } from "@/lib/auth/access";
import { accessibleStoreFilter, hasCashPermission } from "@/lib/auth/access";
import { ROLE_KEYS } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { parseDateOnly } from "@/lib/dates";
import { ApiError } from "@/lib/errors";
import { MAX_AMOUNT_CENTS } from "@/lib/money";
import { writeAudit } from "@/lib/audit";
import { assertCompanyAccess, assertStoreAccess } from "@/server/access";
import { parseSpreadsheet } from "@/server/import/tabular";
import { notifyCashPendingForStore } from "@/server/services/notifications";
import { effectiveCashStatus } from "@/server/services/cash";

interface StoreCandidate {
  id: string;
  name: string;
  code: string;
  storeNumber: string | null;
  addressLine1: string | null;
  status: string;
}

export interface ParsedPosRow {
  rowNumber: number;
  rawStore: string;
  date: string;
  transId: string;
  transType: string;
  tenderType: string;
  amountCents: number;
  status: string;
  createdBy: string;
}

export interface CashPosPreviewStore {
  rawStore: string;
  matchedStoreId: string | null;
  matchedStoreName: string | null;
  matchMethod: "manual" | "exact" | "normalized" | "unmatched";
  transactionCount: number;
  grossSalesCents: number;
  returnsCents: number;
  netCashCents: number;
  dayCount: number;
  assignedEmployeesCount: number;
  cashiers: string[];
}

export interface CashPosPreviewStoreDay {
  key: string;
  rawStore: string;
  storeId: string | null;
  storeName: string | null;
  date: string;
  transactionCount: number;
  grossSalesCents: number;
  returnsCents: number;
  netCashCents: number;
  existingStatus: "NONE" | "PENDING" | "SUBMITTED" | "VERIFIED" | "PICKED_UP";
  existingCashCents: number | null;
  assignedEmployeesCount: number;
  locked: boolean;
}

export interface CashPosPreviewResult {
  fileName: string;
  periodFrom: string;
  periodTo: string;
  totalRows: number;
  processedCashRows: number;
  nonCashRows: number;
  failedOrVoidedCashRows: number;
  totalGrossSalesCents: number;
  totalReturnsCents: number;
  totalNetCashCents: number;
  unmatchedStoreCount: number;
  stores: CashPosPreviewStore[];
  storeDays: CashPosPreviewStoreDay[];
  availableStores: { id: string; name: string; status: string }[];
}

function cleanText(value: unknown): string {
  return String(value ?? "")
    .replace(/[\u00a0\t\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeHeaderKey(header: string): string {
  return cleanText(header)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function findColumnIndex(headers: string[], aliases: string[]): number {
  const normalized = headers.map(normalizeHeaderKey);
  for (const alias of aliases) {
    const exact = normalized.indexOf(alias);
    if (exact >= 0) return exact;
  }
  for (const alias of aliases) {
    const partial = normalized.findIndex((h) => h.includes(alias));
    if (partial >= 0) return partial;
  }
  return -1;
}

const STREET_ABBREVIATIONS: Record<string, string> = {
  west: "w",
  east: "e",
  north: "n",
  south: "s",
  saint: "st",
  st: "st",
  road: "rd",
  rd: "rd",
  avenue: "ave",
  ave: "ave",
  street: "st",
  boulevard: "blvd",
  blvd: "blvd",
  highway: "hwy",
  hwy: "hwy",
  parkway: "pkwy",
  pkwy: "pkwy",
  drive: "dr",
  dr: "dr",
  lane: "ln",
  ln: "ln",
  court: "ct",
  ct: "ct",
};

export function normalizeStoreMatchKey(value: string): string {
  let s = cleanText(value).toLowerCase();
  if (!s) return "";
  // Strip explicit suite / unit suffixes (e.g. ", Suite 100", "Ste C101", ", 1").
  s = s.replace(
    /,\s*(?:(?:suite|ste|unit|bldg|apt|#)\s*[a-z0-9-]*|[a-z0-9-]+)\s*$/i,
    "",
  );
  s = s.replace(/\s+(?:suite|ste|unit|bldg|apt|#)\s*[a-z0-9-]+\s*$/i, "");
  // Strip trailing bare unit token right after street suffix / quadrant (e.g. "Blvd SE 110", "Rd 110").
  s = s.replace(
    /(\b(?:rd|road|ave|avenue|st|street|blvd|boulevard|pkwy|parkway|dr|drive|hwy|highway|ln|lane|ct|court|se|sw|ne|nw))\s+(?:\d{1,4}|[a-z])\s*$/i,
    "$1",
  );
  const tokens = s
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) => STREET_ABBREVIATIONS[tok] ?? tok);
  return tokens.join(" ");
}

export function matchPosStore(
  rawStore: string,
  candidates: StoreCandidate[],
  manualMappings: Record<string, string> = {},
): {
  store: StoreCandidate | null;
  method: "manual" | "exact" | "normalized" | "unmatched";
} {
  const cleaned = cleanText(rawStore);
  const manualId = manualMappings[rawStore] ?? manualMappings[cleaned];
  if (manualId) {
    const manualStore = candidates.find((s) => s.id === manualId) ?? null;
    if (manualStore) return { store: manualStore, method: "manual" };
  }

  const lower = cleaned.toLowerCase();
  const exact = candidates.find((s) =>
    [s.name, s.code, s.storeNumber ?? "", s.addressLine1 ?? ""]
      .map((v) => cleanText(v).toLowerCase())
      .filter(Boolean)
      .includes(lower),
  );
  if (exact) return { store: exact, method: "exact" };

  const targetKey = normalizeStoreMatchKey(cleaned);
  if (!targetKey) return { store: null, method: "unmatched" };

  const normalizedMatches = candidates.filter((s) => {
    const keys = [s.name, s.addressLine1 ?? ""]
      .map(normalizeStoreMatchKey)
      .filter(Boolean);
    return keys.includes(targetKey);
  });
  if (normalizedMatches.length === 1)
    return { store: normalizedMatches[0], method: "normalized" };

  // Fallback unique street-number + first-street-word prefix match (e.g. "4016 N 1st Ave" vs "4016 N 1st Ave Suite 140").
  const prefixMatches = candidates.filter((s) => {
    const nameKey = normalizeStoreMatchKey(s.name);
    const addrKey = normalizeStoreMatchKey(s.addressLine1 ?? "");
    return [nameKey, addrKey].some(
      (k) =>
        k.length >= 6 &&
        (k.startsWith(`${targetKey} `) || targetKey.startsWith(`${k} `)),
    );
  });
  if (prefixMatches.length === 1)
    return { store: prefixMatches[0], method: "normalized" };

  return { store: null, method: "unmatched" };
}

export function parsePosDate(raw: unknown): string {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const iso = raw.toISOString().slice(0, 10);
    parseDateOnly(iso);
    return iso;
  }
  if (
    typeof raw === "number" &&
    Number.isFinite(raw) &&
    raw > 20000 &&
    raw < 90000
  ) {
    const utcMs = Math.round((raw - 25569) * 86400 * 1000);
    const iso = new Date(utcMs).toISOString().slice(0, 10);
    parseDateOnly(iso);
    return iso;
  }
  const text = cleanText(raw);
  const isoMatch = text.match(/^(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    parseDateOnly(isoMatch[1]);
    return isoMatch[1];
  }
  const usMatch = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
  if (usMatch) {
    const month = usMatch[1].padStart(2, "0");
    const day = usMatch[2].padStart(2, "0");
    const year = usMatch[3];
    const iso = `${year}-${month}-${day}`;
    parseDateOnly(iso);
    return iso;
  }
  throw new ApiError(
    400,
    `Unrecognized POS transaction date: "${text || "blank"}"`,
    "invalid_pos_date",
  );
}

export function parseSignedPosCents(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const cents = Math.round(raw * 100);
    if (Math.abs(cents) > MAX_AMOUNT_CENTS)
      throw new ApiError(
        400,
        "POS amount is out of range",
        "invalid_pos_amount",
      );
    return cents;
  }
  const text = cleanText(raw);
  if (!text)
    throw new ApiError(
      400,
      "Missing POS transaction amount",
      "invalid_pos_amount",
    );
  const parenNegative = text.startsWith("(") && text.endsWith(")");
  const numeric = text.replace(/[$,()\s]/g, "");
  if (!/^[+-]?\d+(?:\.\d{1,4})?$/.test(numeric)) {
    throw new ApiError(
      400,
      `Invalid POS amount "${text}"`,
      "invalid_pos_amount",
    );
  }
  const value = Number(numeric);
  if (!Number.isFinite(value))
    throw new ApiError(
      400,
      `Invalid POS amount "${text}"`,
      "invalid_pos_amount",
    );
  const signed = parenNegative ? -Math.abs(value) : value;
  const cents = Math.round(signed * 100);
  if (Math.abs(cents) > MAX_AMOUNT_CENTS)
    throw new ApiError(400, "POS amount is out of range", "invalid_pos_amount");
  return cents;
}

export function extractCashTransactionsFromRows(
  headers: string[],
  rows: unknown[][],
) {
  const storeIdx = findColumnIndex(headers, [
    "store",
    "store name",
    "location",
    "location name",
  ]);
  const dateIdx = findColumnIndex(headers, [
    "trans date time",
    "transaction date time",
    "trans date",
    "transaction date",
    "date",
  ]);
  const transIdIdx = findColumnIndex(headers, [
    "trans id",
    "transaction id",
    "receipt id",
  ]);
  const transTypeIdx = findColumnIndex(headers, [
    "trans type",
    "transaction type",
    "type",
  ]);
  const tenderIdx = findColumnIndex(headers, [
    "tender type",
    "tender",
    "payment type",
    "payment method",
  ]);
  const amountIdx = findColumnIndex(headers, [
    "amount",
    "tender amount",
    "cash amount",
    "total",
  ]);
  const statusIdx = findColumnIndex(headers, [
    "status",
    "trans status",
    "transaction status",
  ]);
  const createdByIdx = findColumnIndex(headers, [
    "created by",
    "cashier",
    "employee",
    "user",
  ]);

  if (storeIdx < 0 || dateIdx < 0 || tenderIdx < 0 || amountIdx < 0) {
    throw new ApiError(
      400,
      "This spreadsheet is missing required POS columns (Store, Trans Date Time, Tender Type, Amount).",
      "invalid_pos_columns",
    );
  }

  let totalRows = 0;
  let nonCashRows = 0;
  let failedOrVoidedCashRows = 0;
  const cashRows: ParsedPosRow[] = [];

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const rawStore = cleanText(row[storeIdx]);
    const rawTender = cleanText(row[tenderIdx]);
    const rawDate = row[dateIdx];
    const rawAmount = row[amountIdx];
    // Ignore blank trailing total / footer rows.
    if (
      !rawStore &&
      !rawTender &&
      (rawAmount === undefined ||
        rawAmount === null ||
        cleanText(rawAmount) === "")
    ) {
      continue;
    }
    if (!rawStore || !rawTender) continue;

    totalRows += 1;
    const tenderLower = rawTender.toLowerCase();
    if (tenderLower !== "cash") {
      nonCashRows += 1;
      continue;
    }

    const status = statusIdx >= 0 ? cleanText(row[statusIdx]) : "Processed";
    const statusLower = status.toLowerCase();
    const transType =
      transTypeIdx >= 0 ? cleanText(row[transTypeIdx]).toUpperCase() : "SALE";
    // Only include Processed cash tenders (excludes Failed/Voided, Failed/not Voided, VOID, Cancelled).
    const isProcessed = statusLower === "processed";
    if (!isProcessed || transType === "VOID") {
      failedOrVoidedCashRows += 1;
      continue;
    }

    const date = parsePosDate(rawDate);
    const amountCents = parseSignedPosCents(rawAmount);
    cashRows.push({
      rowNumber: i + 2,
      rawStore,
      date,
      transId: transIdIdx >= 0 ? cleanText(row[transIdIdx]) : "",
      transType: transType || "SALE",
      tenderType: rawTender,
      amountCents,
      status: status || "Processed",
      createdBy: createdByIdx >= 0 ? cleanText(row[createdByIdx]) : "",
    });
  }

  if (!totalRows) {
    throw new ApiError(
      400,
      "No POS transaction rows were found in the uploaded sheet.",
      "empty_pos_sheet",
    );
  }
  if (!cashRows.length) {
    throw new ApiError(
      400,
      "No processed Cash tender rows were found in this sheet (all rows were non-cash or failed/voided).",
      "no_cash_tenders",
    );
  }

  return {
    totalRows,
    nonCashRows,
    failedOrVoidedCashRows,
    cashRows,
  };
}

function assertPosImportAllowed(user: AuthUser) {
  if (user.roleKey === ROLE_KEYS.EMPLOYEE) {
    throw new ApiError(
      403,
      "Employees cannot import POS cash register sheets",
      "forbidden",
    );
  }
  if (
    !hasCashPermission(user, "pickup") &&
    !hasCashPermission(user, "create")
  ) {
    throw new ApiError(
      403,
      "You do not have permission to import POS cash sheets",
      "forbidden",
    );
  }
}

async function analyzePosImport(
  user: AuthUser,
  companyId: string,
  buffer: Buffer,
  fileName: string,
  manualMappings: Record<string, string> = {},
): Promise<CashPosPreviewResult> {
  assertPosImportAllowed(user);
  assertCompanyAccess(user, companyId);

  const table = await parseSpreadsheet(buffer, fileName, [
    "Store",
    "Tender Type",
    "Trans Date Time",
    "Amount",
    "Status",
  ]);
  const extracted = extractCashTransactionsFromRows(table.headers, table.rows);

  const stores = await prisma.store.findMany({
    where: { companyId, ...accessibleStoreFilter(user) },
    select: {
      id: true,
      name: true,
      code: true,
      storeNumber: true,
      addressLine1: true,
      status: true,
    },
    orderBy: { name: "asc" },
  });

  // Count distinct active assignable employees/users per store so admins know who gets notified.
  const storeIds = stores.map((s) => s.id);
  const [employeeLinks, storeUserAssignments] = await Promise.all([
    prisma.employee.findMany({
      where: {
        status: "ACTIVE",
        userId: { not: null },
        OR: [
          { storeId: { in: storeIds } },
          {
            storeAssignments: {
              some: { storeId: { in: storeIds }, effectiveTo: null },
            },
          },
        ],
      },
      select: {
        userId: true,
        storeId: true,
        storeAssignments: {
          where: { effectiveTo: null },
          select: { storeId: true },
        },
      },
    }),
    prisma.userStoreAssignment.findMany({
      where: { storeId: { in: storeIds }, user: { isActive: true } },
      select: { userId: true, storeId: true },
    }),
  ]);
  const usersByStore = new Map<string, Set<string>>();
  for (const emp of employeeLinks) {
    if (!emp.userId) continue;
    const empStores = new Set(
      [emp.storeId, ...emp.storeAssignments.map((a) => a.storeId)].filter(
        (id): id is string => Boolean(id),
      ),
    );
    for (const sId of empStores) {
      if (!usersByStore.has(sId)) usersByStore.set(sId, new Set());
      usersByStore.get(sId)!.add(emp.userId);
    }
  }
  for (const ua of storeUserAssignments) {
    if (ua.userId === user.id) continue;
    if (!usersByStore.has(ua.storeId)) usersByStore.set(ua.storeId, new Set());
    usersByStore.get(ua.storeId)!.add(ua.userId);
  }

  // Group rows by rawStore + date
  const storeResolution = new Map<
    string,
    {
      store: StoreCandidate | null;
      method: "manual" | "exact" | "normalized" | "unmatched";
    }
  >();
  const dayBuckets = new Map<
    string,
    {
      rawStore: string;
      store: StoreCandidate | null;
      date: string;
      transactionCount: number;
      grossSalesCents: number;
      returnsCents: number;
      netCashCents: number;
    }
  >();
  const storeRollup = new Map<
    string,
    {
      rawStore: string;
      store: StoreCandidate | null;
      method: "manual" | "exact" | "normalized" | "unmatched";
      transactionCount: number;
      grossSalesCents: number;
      returnsCents: number;
      netCashCents: number;
      dates: Set<string>;
      cashiers: Set<string>;
    }
  >();

  let periodFrom = extracted.cashRows[0].date;
  let periodTo = extracted.cashRows[0].date;
  let totalGrossSalesCents = 0;
  let totalReturnsCents = 0;
  let totalNetCashCents = 0;

  for (const row of extracted.cashRows) {
    if (row.date < periodFrom) periodFrom = row.date;
    if (row.date > periodTo) periodTo = row.date;

    let resolved = storeResolution.get(row.rawStore);
    if (!resolved) {
      resolved = matchPosStore(row.rawStore, stores, manualMappings);
      storeResolution.set(row.rawStore, resolved);
    }

    if (row.amountCents >= 0) totalGrossSalesCents += row.amountCents;
    else totalReturnsCents += row.amountCents;
    totalNetCashCents += row.amountCents;

    const sEntry = storeRollup.get(row.rawStore) ?? {
      rawStore: row.rawStore,
      store: resolved.store,
      method: resolved.method,
      transactionCount: 0,
      grossSalesCents: 0,
      returnsCents: 0,
      netCashCents: 0,
      dates: new Set<string>(),
      cashiers: new Set<string>(),
    };
    sEntry.transactionCount += 1;
    if (row.amountCents >= 0) sEntry.grossSalesCents += row.amountCents;
    else sEntry.returnsCents += row.amountCents;
    sEntry.netCashCents += row.amountCents;
    sEntry.dates.add(row.date);
    if (row.createdBy) sEntry.cashiers.add(row.createdBy);
    storeRollup.set(row.rawStore, sEntry);

    const dayKey = `${resolved.store?.id ?? `unmatched:${row.rawStore}`}::${row.date}`;
    const dEntry = dayBuckets.get(dayKey) ?? {
      rawStore: row.rawStore,
      store: resolved.store,
      date: row.date,
      transactionCount: 0,
      grossSalesCents: 0,
      returnsCents: 0,
      netCashCents: 0,
    };
    dEntry.transactionCount += 1;
    if (row.amountCents >= 0) dEntry.grossSalesCents += row.amountCents;
    else dEntry.returnsCents += row.amountCents;
    dEntry.netCashCents += row.amountCents;
    dayBuckets.set(dayKey, dEntry);
  }

  const matchedStoreIds = [
    ...new Set(
      [...dayBuckets.values()]
        .map((b) => b.store?.id)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const existingReports = matchedStoreIds.length
    ? await prisma.cashReport.findMany({
        where: {
          storeId: { in: matchedStoreIds },
          date: { gte: periodFrom, lte: periodTo },
        },
        select: {
          storeId: true,
          date: true,
          cashCents: true,
          pickedUpAt: true,
          verificationStatus: true,
        },
      })
    : [];
  const existingMap = new Map(
    existingReports.map((r) => [`${r.storeId}::${r.date}`, r]),
  );

  const previewStores: CashPosPreviewStore[] = [...storeRollup.values()]
    .map((s) => ({
      rawStore: s.rawStore,
      matchedStoreId: s.store?.id ?? null,
      matchedStoreName: s.store?.name ?? null,
      matchMethod: s.method,
      transactionCount: s.transactionCount,
      grossSalesCents: s.grossSalesCents,
      returnsCents: s.returnsCents,
      netCashCents: s.netCashCents,
      dayCount: s.dates.size,
      assignedEmployeesCount: s.store
        ? (usersByStore.get(s.store.id)?.size ?? 0)
        : 0,
      cashiers: [...s.cashiers].slice(0, 6),
    }))
    .sort(
      (a, b) =>
        Number(a.matchedStoreId !== null) - Number(b.matchedStoreId !== null) ||
        b.netCashCents - a.netCashCents,
    );

  const previewDays: CashPosPreviewStoreDay[] = [...dayBuckets.entries()]
    .map(([key, b]) => {
      const existing = b.store
        ? existingMap.get(`${b.store.id}::${b.date}`)
        : undefined;
      const status: CashPosPreviewStoreDay["existingStatus"] = existing
        ? effectiveCashStatus(existing)
        : "NONE";
      return {
        key,
        rawStore: b.rawStore,
        storeId: b.store?.id ?? null,
        storeName: b.store?.name ?? null,
        date: b.date,
        transactionCount: b.transactionCount,
        grossSalesCents: b.grossSalesCents,
        returnsCents: b.returnsCents,
        netCashCents: b.netCashCents,
        existingStatus: status,
        existingCashCents: existing?.cashCents ?? null,
        assignedEmployeesCount: b.store
          ? (usersByStore.get(b.store.id)?.size ?? 0)
          : 0,
        locked: status === "VERIFIED" || status === "PICKED_UP",
      };
    })
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        (a.storeName ?? a.rawStore).localeCompare(b.storeName ?? b.rawStore),
    );

  return {
    fileName,
    periodFrom,
    periodTo,
    totalRows: extracted.totalRows,
    processedCashRows: extracted.cashRows.length,
    nonCashRows: extracted.nonCashRows,
    failedOrVoidedCashRows: extracted.failedOrVoidedCashRows,
    totalGrossSalesCents,
    totalReturnsCents,
    totalNetCashCents,
    unmatchedStoreCount: previewStores.filter((s) => !s.matchedStoreId).length,
    stores: previewStores,
    storeDays: previewDays,
    availableStores: stores.map((s) => ({
      id: s.id,
      name: s.name,
      status: s.status,
    })),
  };
}

export async function previewCashPosImport(
  user: AuthUser,
  companyId: string,
  buffer: Buffer,
  fileName: string,
  manualMappings: Record<string, string> = {},
) {
  return analyzePosImport(user, companyId, buffer, fileName, manualMappings);
}

export async function commitCashPosImport(
  user: AuthUser,
  companyId: string,
  buffer: Buffer,
  fileName: string,
  manualMappings: Record<string, string> = {},
) {
  const preview = await analyzePosImport(
    user,
    companyId,
    buffer,
    fileName,
    manualMappings,
  );
  const unmatched = preview.stores.filter((s) => !s.matchedStoreId);
  if (unmatched.length) {
    throw new ApiError(
      400,
      `Map ${unmatched.length} unmatched POS store${unmatched.length === 1 ? "" : "s"} before importing: ${unmatched
        .slice(0, 3)
        .map((u) => u.rawStore)
        .join(", ")}${unmatched.length > 3 ? "..." : ""}`,
      "unmatched_stores",
    );
  }

  for (const day of preview.storeDays) {
    if (day.storeId) assertStoreAccess(user, day.storeId);
  }

  const sourceTable = await parseSpreadsheet(buffer, fileName, [
    "Store",
    "Tender Type",
    "Trans Date Time",
    "Amount",
    "Status",
  ]);
  const sourceRows = extractCashTransactionsFromRows(
    sourceTable.headers,
    sourceTable.rows,
  ).cashRows;
  const createdOrUpdated: {
    id: string;
    storeId: string;
    storeName: string;
    date: string;
    expectedCashCents: number;
    transactionCount: number;
    notify: boolean;
  }[] = [];

  const batch = await prisma.$transaction(
    async (tx) => {
      const posBatch = await tx.cashPosImport.create({
        data: {
          companyId,
          fileName,
          periodFrom: preview.periodFrom,
          periodTo: preview.periodTo,
          totalRows: preview.totalRows,
          processedCashRows: preview.processedCashRows,
          skippedRows: preview.nonCashRows + preview.failedOrVoidedCashRows,
          storeDayCount: preview.storeDays.length,
          totalCashCents: preview.totalNetCashCents,
          uploadedById: user.id,
          uploadedByEmail: user.email,
        },
      });

      for (const storeId of [
        ...new Set(
          preview.storeDays
            .map((d) => d.storeId)
            .filter((id): id is string => Boolean(id)),
        ),
      ].sort()) {
        await tx.$queryRaw`SELECT "id" FROM "Store" WHERE "id" = ${storeId} FOR UPDATE`;
      }
      const occurrences = new Map<string, number>();
      const sourceData = sourceRows.map((row) => {
        if (!row.transId)
          throw new ApiError(
            400,
            "POS imports require transaction numbers to prevent duplicate cash",
            "invalid_pos_columns",
          );
        const storeId = preview.stores.find(
          (s) => s.rawStore === row.rawStore,
        )?.matchedStoreId;
        if (!storeId)
          throw new ApiError(
            400,
            "Map the source store before importing",
            "unmatched_stores",
          );
        const fingerprint = JSON.stringify([
          storeId,
          row.date,
          row.transId,
          row.transType,
          row.amountCents,
        ]);
        const occurrence = occurrences.get(fingerprint) ?? 0;
        occurrences.set(fingerprint, occurrence + 1);
        const sourceKey = createHash("sha256")
          .update(`${fingerprint}:${occurrence}`)
          .digest("hex");
        return {
          storeId,
          sourceKey,
          date: row.date,
          transactionId: row.transId,
          amountCents: row.amountCents,
          transactionType: row.transType,
          fileName,
        };
      });
      const previousSource = await tx.cashPosTransaction.findMany({
        where: {
          storeId: { in: [...new Set(sourceData.map((r) => r.storeId))] },
          date: { gte: preview.periodFrom, lte: preview.periodTo },
        },
      });
      const previousAmounts = new Map<string, Set<number>>();
      for (const row of previousSource) {
        const key = JSON.stringify([
          row.storeId,
          row.date,
          row.transactionId,
          row.transactionType,
        ]);
        const amounts = previousAmounts.get(key) ?? new Set<number>();
        amounts.add(row.amountCents);
        previousAmounts.set(key, amounts);
      }
      for (const row of sourceData) {
        const prior = previousAmounts.get(
          JSON.stringify([
            row.storeId,
            row.date,
            row.transactionId,
            row.transactionType,
          ]),
        );
        if (prior && !prior.has(row.amountCents))
          throw new ApiError(
            409,
            `Transaction ${row.transactionId} has a different imported amount. Review the source correction instead of adding it twice.`,
            "source_conflict",
          );
      }
      await tx.cashPosTransaction.createMany({
        data: sourceData,
        skipDuplicates: true,
      });
      for (const day of preview.storeDays) {
        if (!day.storeId || !day.storeName) continue;
        await tx.$queryRaw`SELECT "id" FROM "Store" WHERE "id" = ${day.storeId} FOR UPDATE`;
        const existing = await tx.cashReport.findUnique({
          where: { storeId_date: { storeId: day.storeId, date: day.date } },
        });

        const sourceTotal = await tx.cashPosTransaction.aggregate({
          where: { storeId: day.storeId, date: day.date },
          _sum: { amountCents: true },
          _count: true,
        });
        const expectedCents = sourceTotal._sum.amountCents ?? 0;
        if (Math.abs(expectedCents) > MAX_AMOUNT_CENTS)
          throw new ApiError(
            400,
            "The daily POS total is out of range",
            "invalid_pos_amount",
          );
        const netCashCents = Math.max(0, expectedCents);
        if (
          (existing?.posExpectedCents ?? existing?.cashCents ?? 0) !==
          expectedCents
        ) {
          const lockedLater = await tx.cashReport.count({
            where: {
              storeId: day.storeId,
              date: { gt: day.date },
              OR: [
                { verificationStatus: { in: ["VERIFIED", "PICKED_UP"] } },
                { pickedUpAt: { not: null } },
              ],
            },
          });
          if (lockedLater)
            throw new ApiError(
              409,
              "Reopen later verified reports before changing historical POS expectations",
              "locked",
            );
        }
        if (existing) {
          const status = effectiveCashStatus(existing);
          const locked = status === "VERIFIED" || status === "PICKED_UP";
          if (
            locked &&
            existing.posExpectedCents !== null &&
            existing.posExpectedCents !== expectedCents
          )
            throw new ApiError(
              409,
              "Reopen the verified or picked-up report before changing its POS expectation",
              "locked",
            );
          // Imports update source expectations only; employee declarations remain unchanged.
          const updated = await tx.cashReport.update({
            where: { id: existing.id },
            data: {
              posExpectedCents: expectedCents,
              posTransactionCount: sourceTotal._count,
              posImportId: posBatch.id,
              ...(locked
                ? {}
                : {
                    updatedBy: user.email,
                    version: { increment: 1 },
                  }),
            },
          });
          createdOrUpdated.push({
            id: updated.id,
            storeId: day.storeId,
            storeName: day.storeName,
            date: day.date,
            expectedCashCents: expectedCents,
            transactionCount: sourceTotal._count,
            notify:
              !locked &&
              expectedCents > 0 &&
              (existing.posExpectedCents !== expectedCents ||
                existing.verificationStatus === "PENDING"),
          });
        } else {
          const created = await tx.cashReport.create({
            data: {
              storeId: day.storeId,
              date: day.date,
              cashCents: netCashCents,
              posExpectedCents: expectedCents,
              posTransactionCount: sourceTotal._count,
              posImportId: posBatch.id,
              verificationStatus: "PENDING",
              ledgerVersion: 1,
              notes:
                day.netCashCents < 0
                  ? `POS net cash refund ${day.netCashCents / 100}`
                  : "",
              updatedBy: user.email,
            },
          });
          createdOrUpdated.push({
            id: created.id,
            storeId: day.storeId,
            storeName: day.storeName,
            date: day.date,
            expectedCashCents: expectedCents,
            transactionCount: sourceTotal._count,
            notify: created.cashCents > 0,
          });
        }
      }

      await writeAudit(
        {
          userId: user.id,
          userEmail: user.email,
          action: "CASH_POS_IMPORTED",
          entityType: "CashPosImport",
          entityId: posBatch.id,
          after: {
            fileName,
            periodFrom: preview.periodFrom,
            periodTo: preview.periodTo,
            processedCashRows: preview.processedCashRows,
            storeDayCount: preview.storeDays.length,
            totalNetCashCents: preview.totalNetCashCents,
          },
        },
        tx,
      );

      return posBatch;
    },
    { maxWait: 10000, timeout: 60000 },
  );

  let notificationsSent = 0;
  for (const report of createdOrUpdated) {
    if (!report.notify) continue;
    notificationsSent += await notifyCashPendingForStore({
      cashReportId: report.id,
      storeId: report.storeId,
      storeName: report.storeName,
      date: report.date,
      expectedCashCents: report.expectedCashCents,
      transactionCount: report.transactionCount,
      excludeUserId: user.id,
    });
  }

  if (notificationsSent > 0) {
    await prisma.cashPosImport.update({
      where: { id: batch.id },
      data: { notificationsSent },
    });
  }

  return {
    importBatch: { ...batch, notificationsSent },
    summary: {
      ...preview,
      importedDays: createdOrUpdated.length,
      notificationsSent,
    },
  };
}
