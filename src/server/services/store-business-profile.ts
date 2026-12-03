import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { MAX_AMOUNT_CENTS } from "@/lib/money";
import { PERMISSIONS } from "@/lib/constants";
import { hasPermission, type AuthUser } from "@/lib/auth/access";
import { assertCompanyAccess, assertStoreAccess } from "@/server/access";
import { decryptPrivateField, encryptPrivateField } from "@/server/security/private-fields";
import { writeAudit } from "@/lib/audit";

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
  internetProvider: string;
  internetAccount: string;
  spectrumAccount: string;
  spectrumPassword: string;
  intercomPin: string;
  notes: string;
}

type EncryptedDetails = Omit<StoreBusinessDetails, "rentAmount">;
type ProfileDb = Pick<Prisma.TransactionClient, "storeBusinessProfile">;

const DETAIL_FIELDS: (keyof EncryptedDetails)[] = [
  "taxId", "paymentProvider", "paymentProviderAccount", "operatingBankName", "operatingBankAccount",
  "operatingBankRouting", "landlordContact", "landlordInfo", "landlordPayee", "landlordBankName",
  "landlordBankAccount", "landlordBankRouting", "securityProvider", "securityAccount", "electricityProvider",
  "electricityAccount", "internetProvider", "internetAccount", "spectrumAccount", "spectrumPassword",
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

export async function getStoreBusinessDetails(auth: AuthUser, storeId: string): Promise<StoreBusinessDetails> {
  if (!hasPermission(auth, PERMISSIONS.STORE_DETAILS_MANAGE)) {
    throw new ApiError(403, "You do not have permission to view private store details", "forbidden");
  }
  const store = await prisma.store.findUnique({ where: { id: storeId }, select: { id: true, companyId: true } });
  if (!store) throw new ApiError(404, "Store not found", "not_found");
  assertCompanyAccess(auth, store.companyId);
  assertStoreAccess(auth, storeId);
  const profile = await prisma.storeBusinessProfile.findUnique({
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
  return {
    ...Object.fromEntries(DETAIL_FIELDS.map((field) => [field, cleanText(data[field], field)])),
    rentAmount: profile?.rentAmountCents ? (profile.rentAmountCents / 100).toFixed(2) : "",
  } as StoreBusinessDetails;
}

export async function updateStoreBusinessDetails(auth: AuthUser, storeId: string, value: unknown): Promise<StoreBusinessDetails> {
  if (!hasPermission(auth, PERMISSIONS.STORE_DETAILS_MANAGE)) {
    throw new ApiError(403, "You do not have permission to edit private store details", "forbidden");
  }
  const store = await prisma.store.findUnique({ where: { id: storeId }, select: { id: true, companyId: true } });
  if (!store) throw new ApiError(404, "Store not found", "not_found");
  assertCompanyAccess(auth, store.companyId);
  assertStoreAccess(auth, storeId);
  const details = normalizeStoreBusinessDetails(value);
  await prisma.$transaction(async (tx) => {
    const saved = await saveStoreBusinessDetails(tx, storeId, details);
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
  });
  return details;
}

/** Blank spreadsheet cells mean "no update"; use the edit form to explicitly clear a saved value. */
export async function mergeStoreBusinessDetails(auth: AuthUser, storeId: string, value: unknown): Promise<StoreBusinessDetails> {
  const current = await getStoreBusinessDetails(auth, storeId);
  const incoming = normalizeStoreBusinessDetails(value);
  const merged = Object.fromEntries(
    [...DETAIL_FIELDS, "rentAmount" as const].map((field) => [field, incoming[field] || current[field]]),
  ) as unknown as StoreBusinessDetails;
  return updateStoreBusinessDetails(auth, storeId, merged);
}

export function canManageStoreBusinessDetails(auth: AuthUser): boolean {
  return hasPermission(auth, PERMISSIONS.STORE_DETAILS_MANAGE);
}
