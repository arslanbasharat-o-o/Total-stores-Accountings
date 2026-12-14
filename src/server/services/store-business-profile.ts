import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { MAX_AMOUNT_CENTS } from "@/lib/money";
import { PERMISSIONS } from "@/lib/constants";
import { hasPermission, type AuthUser } from "@/lib/auth/access";
import { assertCompanyAccess, assertStoreAccess } from "@/server/access";
import { decryptPrivateField, encryptPrivateField } from "@/server/security/private-fields";
import { writeAudit } from "@/lib/audit";
import { currentPeriod } from "@/lib/dates";
import { recalcPayable } from "@/server/services/payables";
import { normalizeFinancialInstitutionName } from "@/lib/financial-institution";

export interface StoreBusinessDetails {
  taxId: string;
  paymentProvider: string;
  paymentProviderAccount: string;
  operatingBankName: string;
  operatingBankAccount: string;
  operatingBankRouting: string;
  landlordContact: string;
  landlordInfo: string;
  landlordPayee: string;
  landlordBankName: string;
  landlordBankAccount: string;
  landlordBankRouting: string;
  rentAmount: string;
  securityProvider: string;
  securityAccount: string;
  electricityProvider: string;
  electricityAccount: string;
  electricityLogin: string;
  internetProvider: string;
  internetAccount: string;
  internetUsername: string;
  internetPassword: string;
  spectrumAccount: string;
  spectrumPassword: string;
  gasAccount: string;
  b2bAccountId: string;
  progressiveAccount: string;
  networkIp: string;
  networkDns: string;
  networkNetmask: string;
  networkGateway: string;
  intercomPin: string;
  notes: string;
}

type EncryptedDetails = Omit<StoreBusinessDetails, "rentAmount">;
type ProfileDb = Pick<Prisma.TransactionClient, "storeBusinessProfile">;

const DETAIL_FIELDS: (keyof EncryptedDetails)[] = [
  "taxId", "paymentProvider", "paymentProviderAccount", "operatingBankName", "operatingBankAccount",
  "operatingBankRouting", "landlordContact", "landlordInfo", "landlordPayee", "landlordBankName",
  "landlordBankAccount", "landlordBankRouting", "securityProvider", "securityAccount",
  "electricityProvider", "electricityAccount", "electricityLogin",
  "internetProvider", "internetAccount", "internetUsername", "internetPassword",
  "spectrumAccount", "spectrumPassword", "gasAccount", "b2bAccountId", "progressiveAccount",
  "networkIp", "networkDns", "networkNetmask", "networkGateway",
  "intercomPin", "notes",
];

const asRecord = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

function cleanText(value: unknown, label: string): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" && typeof value !== "number") throw new ApiError(400, label + " is invalid", "invalid");
  const text = String(value).trim();
  if (text.length > 5_000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) {
    throw new ApiError(400, label + " is too long or contains invalid characters", "invalid");
  }
  return text;
}

export function parseStoreRent(value: unknown): number | null {
  const text = cleanText(value, "Monthly rent");
  if (!text) return null;
  const normalized = text.replace(/[$,\s]/g, "");
  const amount = Number(normalized);
  const cents = Math.round(amount * 100);
  if (!Number.isFinite(amount) || !Number.isSafeInteger(cents) || cents <= 0 || cents > MAX_AMOUNT_CENTS) {
    throw new ApiError(400, "Monthly rent must be a supported positive amount", "invalid_amount");
  }
  return cents;
}

export function normalizeStoreBusinessDetails(value: unknown): StoreBusinessDetails {
  const record = asRecord(value);
  const details = Object.fromEntries(DETAIL_FIELDS.map((field) => [field, cleanText(record[field], field)])) as EncryptedDetails;
  details.landlordBankName = normalizeFinancialInstitutionName(details.landlordBankName);
  details.operatingBankName = normalizeFinancialInstitutionName(details.operatingBankName);
  return { ...details, rentAmount: cleanText(record.rentAmount, "Monthly rent") };
}

export function hasStoreBusinessDetails(details: StoreBusinessDetails): boolean {
  return DETAIL_FIELDS.some((field) => Boolean(details[field])) || Boolean(details.rentAmount);
}

export async function saveStoreBusinessDetails(db: ProfileDb, storeId: string, value: unknown) {
  const details = normalizeStoreBusinessDetails(value);
  const encryptedValues = Object.fromEntries(DETAIL_FIELDS.map((field) => [field, details[field]])) as EncryptedDetails;
  const dataEncrypted = DETAIL_FIELDS.some((field) => Boolean(encryptedValues[field]))
    ? encryptPrivateField(JSON.stringify(encryptedValues), "store:" + storeId + ":business-details")
    : null;
  return db.storeBusinessProfile.upsert({
    where: { storeId },
    create: { storeId, dataEncrypted, rentAmountCents: parseStoreRent(details.rentAmount) },
    update: { dataEncrypted, rentAmountCents: parseStoreRent(details.rentAmount) },
  });
}

export async function getStoreBusinessDetails(auth: AuthUser, storeId: string, transaction?: Prisma.TransactionClient): Promise<StoreBusinessDetails> {
  if (!hasPermission(auth, PERMISSIONS.STORE_DETAILS_MANAGE)) {
    throw new ApiError(403, "You do not have permission to view private store details", "forbidden");
  }
  const db = transaction ?? prisma;
  const store = await db.store.findUnique({ where: { id: storeId }, select: { id: true, companyId: true } });
  if (!store) throw new ApiError(404, "Store not found", "not_found");
  assertCompanyAccess(auth, store.companyId);
  assertStoreAccess(auth, storeId);
  const profile = await db.storeBusinessProfile.findUnique({
    where: { storeId },
    select: { dataEncrypted: true, rentAmountCents: true },
  });
  const json = decryptPrivateField(profile?.dataEncrypted, "store:" + storeId + ":business-details");
  let data: Record<string, unknown> = {};
  if (json) {
    try {
      data = asRecord(JSON.parse(json));
    } catch {
      throw new ApiError(503, "Saved store details are unreadable. Check the server encryption key.", "private_data_unreadable");
    }
  }
  return normalizeStoreBusinessDetails({
    ...Object.fromEntries(DETAIL_FIELDS.map((field) => [field, cleanText(data[field], field)])),
    rentAmount: profile?.rentAmountCents ? (profile.rentAmountCents / 100).toFixed(2) : "",
  });
}

export async function registerStoreOperatingAccount(
  tx: Prisma.TransactionClient,
  auth: AuthUser,
  store: { id: string; companyId: string; name: string; currency: string },
  details: ReturnType<typeof normalizeStoreBusinessDetails>,
) {
  if (!hasPermission(auth, PERMISSIONS.BANKACCOUNT_MANAGE)) return;
  const account = details.operatingBankAccount.trim();
  if (!/^\d[\d -]*$/.test(account)) return;
  const digits = account.replace(/\D/g, "");
  if (digits.length < 4 || digits.length > 34) return;
  const last4 = digits.slice(-4);
  const existing = await tx.bankAccount.findFirst({ where: { companyId: store.companyId, storeId: store.id, last4 } });
  if (existing) return;
  const created = await tx.bankAccount.create({
    data: {
      companyId: store.companyId, storeId: store.id, currency: store.currency,
      nickname: `${store.name} operating account`, institution: details.operatingBankName || "Operating Bank",
      type: "OTHER", last4, maskedNumber: `••••${last4}`,
    },
  });
  await writeAudit({
    userId: auth.id, userEmail: auth.email, action: "BANK_ACCOUNT_CREATED",
    entityType: "BankAccount", entityId: created.id, after: created,
  }, tx);
}

export async function syncOpenRentWithStoreRent(
  tx: Prisma.TransactionClient,
  auth: AuthUser,
  storeId: string,
  rentAmountCents: number | null,
) {
  if (!rentAmountCents || rentAmountCents <= 0) return;
  const rentCategory = await tx.expenseCategory.findUnique({
    where: { code: "RENT" },
    select: { id: true },
  });
  if (!rentCategory) return;

  await tx.recurringExpenseTemplate.updateMany({
    where: {
      storeId,
      categoryId: rentCategory.id,
      expenseType: "FIXED",
      active: true,
      defaultAmountCents: { not: rentAmountCents },
    },
    data: { defaultAmountCents: rentAmountCents },
  });

  const { year: cy, month: cm } = currentPeriod();
  const candidates = await tx.payable.findMany({
    where: {
      storeId,
      categoryId: rentCategory.id,
      cancelledAt: null,
      paidCents: 0,
      verifiedCents: 0,
      cashVerifiedCents: 0,
      adjustmentCents: 0,
      OR: [
        { billingYear: { gt: cy } },
        { billingYear: cy, billingMonth: { gte: cm } },
      ],
    },
    select: {
      id: true,
      originalAmountCents: true,
      totalAmountCents: true,
      hasAmount: true,
    },
  });

  for (const candidate of candidates) {
    if (candidate.hasAmount && candidate.originalAmountCents === rentAmountCents) continue;
    await tx.payable.update({
      where: { id: candidate.id },
      data: {
        originalAmountCents: rentAmountCents,
        totalAmountCents: rentAmountCents,
        hasAmount: true,
        version: { increment: 1 },
      },
    });
    const updated = await recalcPayable(tx, candidate.id);
    await writeAudit(
      {
        userId: auth.id,
        userEmail: auth.email,
        action: "PAYABLE_UPDATED",
        entityType: "Payable",
        entityId: candidate.id,
        before: candidate,
        after: {
          originalAmountCents: updated.originalAmountCents,
          totalAmountCents: updated.totalAmountCents,
          hasAmount: updated.hasAmount,
        },
        reason: "Synced from updated store monthly rent",
      },
      tx,
    );
  }
}

/** Update only the monthly rent source used by the rent workbench. */
export async function updateStoreRent(auth: AuthUser, storeId: string, value: unknown) {
  if (!hasPermission(auth, PERMISSIONS.PAYABLE_EDIT)) {
    throw new ApiError(403, "You do not have permission to edit store rent", "forbidden");
  }
  const store = await prisma.store.findUnique({
    where: { id: storeId },
    select: { id: true, companyId: true },
  });
  if (!store) throw new ApiError(404, "Store not found", "not_found");
  assertCompanyAccess(auth, store.companyId);
  assertStoreAccess(auth, store.id);

  const rentAmountCents = parseStoreRent(value);
  if (rentAmountCents === null) {
    throw new ApiError(400, "Monthly rent must be a supported positive amount", "invalid_amount");
  }

  return prisma.$transaction(async (tx) => {
    const before = await tx.storeBusinessProfile.findUnique({
      where: { storeId },
      select: { rentAmountCents: true },
    });
    const saved = await tx.storeBusinessProfile.upsert({
      where: { storeId },
      create: { storeId, rentAmountCents },
      update: { rentAmountCents },
      select: { rentAmountCents: true },
    });
    await syncOpenRentWithStoreRent(tx, auth, storeId, saved.rentAmountCents);
    await writeAudit({
      userId: auth.id,
      userEmail: auth.email,
      action: "STORE_RENT_UPDATED",
      entityType: "StoreBusinessProfile",
      entityId: storeId,
      before: { rentAmountCents: before?.rentAmountCents ?? null },
      after: { rentAmountCents: saved.rentAmountCents },
      reason: "Updated from the rent workbench",
    }, tx);
    return saved;
  });
}

export async function updateStoreBusinessDetails(auth: AuthUser, storeId: string, value: unknown, options?: { registerOperatingAccount?: boolean; transaction?: Prisma.TransactionClient }): Promise<StoreBusinessDetails> {
  if (!hasPermission(auth, PERMISSIONS.STORE_DETAILS_MANAGE)) {
    throw new ApiError(403, "You do not have permission to edit private store details", "forbidden");
  }
  const store = await (options?.transaction ?? prisma).store.findUnique({ where: { id: storeId }, select: { id: true, companyId: true, name: true, currency: true } });
  if (!store) throw new ApiError(404, "Store not found", "not_found");
  assertCompanyAccess(auth, store.companyId);
  assertStoreAccess(auth, storeId);
  const details = normalizeStoreBusinessDetails(value);
  const save = async (tx: Prisma.TransactionClient) => {
    const saved = await saveStoreBusinessDetails(tx, storeId, details);
    if (options?.registerOperatingAccount) await registerStoreOperatingAccount(tx, auth, store, details);
    await syncOpenRentWithStoreRent(tx, auth, storeId, saved.rentAmountCents);
    await writeAudit({
      userId: auth.id,
      userEmail: auth.email,
      action: "STORE_PRIVATE_DETAILS_UPDATED",
      entityType: "StoreBusinessProfile",
      entityId: storeId,
      after: {
        hasPrivateDetails: Boolean(saved.dataEncrypted),
        hasMonthlyRent: saved.rentAmountCents !== null,
      },
    }, tx);
  };
  if (options?.transaction) await save(options.transaction);
  else await prisma.$transaction(save);
  return details;
}

/** Blank spreadsheet cells mean "no update"; use the edit form to explicitly clear a saved value. */
export async function mergeStoreBusinessDetails(auth: AuthUser, storeId: string, value: unknown, options?: { registerOperatingAccount?: boolean; transaction?: Prisma.TransactionClient }): Promise<StoreBusinessDetails> {
  const current = await getStoreBusinessDetails(auth, storeId, options?.transaction);
  const incoming = normalizeStoreBusinessDetails(value);
  const merged = Object.fromEntries(
    [...DETAIL_FIELDS, "rentAmount" as const].map((field) => [field, incoming[field] || current[field]]),
  ) as unknown as StoreBusinessDetails;
  return updateStoreBusinessDetails(auth, storeId, merged, options);
}
