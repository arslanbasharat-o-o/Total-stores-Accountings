import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";

export const OPENAI_API_KEY_SETTING = "integration.openai.apiKey";
export const OPENAI_MODEL_SETTING = "integration.openai.model";
export const DEFAULT_OPENAI_MODEL = "gpt-6.2-sol";

const ALGORITHM = "aes-256-gcm";
const ASSOCIATED_DATA = Buffer.from("total-stores-management:openai-api-key:v1");
const ENCRYPTION_KEY_PATTERN = /^[a-f0-9]{64}$/i;

type EncryptedOpenAIApiKey = Prisma.InputJsonObject & {
  version: 1;
  iv: string;
  authTag: string;
  ciphertext: string;
};

export interface OpenAIConfigStatus {
  configured: boolean;
  source: "environment" | "settings" | "none";
  encryptionAvailable: boolean;
  needsReplacement: boolean;
}

type SettingsStore = Pick<Prisma.TransactionClient, "systemSetting">;

function getEncryptionKey(value = process.env.SETTINGS_ENCRYPTION_KEY): Buffer | null {
  const secret = value?.trim();
  return secret && ENCRYPTION_KEY_PATTERN.test(secret) ? Buffer.from(secret, "hex") : null;
}

function requireEncryptionKey(value?: string): Buffer {
  const key = getEncryptionKey(value);
  if (!key) {
    throw new ApiError(503, "Secure settings storage is not configured on this server.", "secret_storage_unavailable");
  }
  return key;
}

export function encryptOpenAIApiKey(apiKey: string, encryptionSecret?: string): EncryptedOpenAIApiKey {
  const key = requireEncryptionKey(encryptionSecret);
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  cipher.setAAD(ASSOCIATED_DATA);
  const ciphertext = Buffer.concat([cipher.update(apiKey, "utf8"), cipher.final()]);
  return {
    version: 1,
    iv: iv.toString("hex"),
    authTag: cipher.getAuthTag().toString("hex"),
    ciphertext: ciphertext.toString("hex"),
  };
}

export function decryptOpenAIApiKey(value: unknown, encryptionSecret?: string): string {
  const key = requireEncryptionKey(encryptionSecret);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ApiError(503, "The saved OpenAI key cannot be read. Replace it in Settings.", "openai_key_unreadable");
  }

  const encrypted = value as Partial<EncryptedOpenAIApiKey>;
  if (
    encrypted.version !== 1 ||
    typeof encrypted.iv !== "string" || !/^[a-f0-9]{24}$/i.test(encrypted.iv) ||
    typeof encrypted.authTag !== "string" || !/^[a-f0-9]{32}$/i.test(encrypted.authTag) ||
    typeof encrypted.ciphertext !== "string" || !/^(?:[a-f0-9]{2})+$/i.test(encrypted.ciphertext)
  ) {
    throw new ApiError(503, "The saved OpenAI key cannot be read. Replace it in Settings.", "openai_key_unreadable");
  }

  try {
    const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(encrypted.iv, "hex"));
    decipher.setAAD(ASSOCIATED_DATA);
    decipher.setAuthTag(Buffer.from(encrypted.authTag, "hex"));
    return Buffer.concat([
      decipher.update(Buffer.from(encrypted.ciphertext, "hex")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new ApiError(503, "The saved OpenAI key cannot be read. Replace it in Settings.", "openai_key_unreadable");
  }
}

export async function getConfiguredOpenAIApiKey(db: SettingsStore = prisma): Promise<string | null> {
  const environmentKey = process.env.OPENAI_API_KEY?.trim();
  if (environmentKey) return environmentKey;

  const row = await db.systemSetting.findUnique({
    where: { key: OPENAI_API_KEY_SETTING },
    select: { value: true },
  });
  return row ? decryptOpenAIApiKey(row.value) : null;
}

export async function getConfiguredOpenAIModel(db: SettingsStore = prisma): Promise<string> {
  const row = await db.systemSetting.findUnique({
    where: { key: OPENAI_MODEL_SETTING },
    select: { value: true },
  });
  if (typeof row?.value === "string" && row.value.trim()) return row.value.trim();
  return process.env.OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL;
}

export async function saveOpenAIModel(
  model: string,
  updatedById: string,
  db: SettingsStore = prisma,
): Promise<void> {
  await db.systemSetting.upsert({
    where: { key: OPENAI_MODEL_SETTING },
    create: { key: OPENAI_MODEL_SETTING, value: model, updatedById },
    update: { value: model, updatedById },
  });
}

export async function removeOpenAIModel(db: SettingsStore = prisma): Promise<void> {
  await db.systemSetting.deleteMany({ where: { key: OPENAI_MODEL_SETTING } });
}

export async function getOpenAIConfigStatus(db: SettingsStore = prisma): Promise<OpenAIConfigStatus> {
  const encryptionAvailable = Boolean(getEncryptionKey());
  if (process.env.OPENAI_API_KEY?.trim()) {
    return { configured: true, source: "environment", encryptionAvailable, needsReplacement: false };
  }

  const row = await db.systemSetting.findUnique({
    where: { key: OPENAI_API_KEY_SETTING },
    select: { value: true },
  });
  if (!row) return { configured: false, source: "none", encryptionAvailable, needsReplacement: false };

  try {
    decryptOpenAIApiKey(row.value);
    return { configured: true, source: "settings", encryptionAvailable, needsReplacement: false };
  } catch {
    return { configured: false, source: "settings", encryptionAvailable, needsReplacement: true };
  }
}

export async function saveOpenAIApiKey(
  apiKey: string,
  updatedById: string,
  db: SettingsStore = prisma,
): Promise<void> {
  const value = encryptOpenAIApiKey(apiKey);
  await db.systemSetting.upsert({
    where: { key: OPENAI_API_KEY_SETTING },
    create: { key: OPENAI_API_KEY_SETTING, value, updatedById },
    update: { value, updatedById },
  });
}

export async function removeOpenAIApiKey(db: SettingsStore = prisma): Promise<void> {
  await db.systemSetting.deleteMany({ where: { key: OPENAI_API_KEY_SETTING } });
}
