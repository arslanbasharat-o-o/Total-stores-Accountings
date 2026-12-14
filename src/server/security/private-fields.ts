import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { ApiError } from "@/lib/errors";

const ALGORITHM = "aes-256-gcm";
const KEY_PATTERN = /^[a-f0-9]{64}$/i;
const ENVELOPE_VERSION = 1;

interface EncryptedEnvelope {
  version: 1;
  iv: string;
  authTag: string;
  ciphertext: string;
}

function encryptionKey(secret = process.env.SETTINGS_ENCRYPTION_KEY): Buffer {
  const value = secret?.trim();
  if (!value || !KEY_PATTERN.test(value)) {
    throw new ApiError(503, "Secure employee and store detail storage is not configured on this server.", "secret_storage_unavailable");
  }
  return Buffer.from(value, "hex");
}

export function privateFieldEncryptionAvailable(): boolean {
  return Boolean(process.env.SETTINGS_ENCRYPTION_KEY?.trim().match(KEY_PATTERN));
}

export function encryptPrivateField(value: string | null | undefined, context: string): string | null {
  const normalized = value?.trim();
  if (!normalized) return null;

  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, encryptionKey(), iv);
  cipher.setAAD(Buffer.from("total-stores-management:private-field:v" + ENVELOPE_VERSION + ":" + context));
  const ciphertext = Buffer.concat([cipher.update(normalized, "utf8"), cipher.final()]);
  const envelope: EncryptedEnvelope = {
    version: ENVELOPE_VERSION,
    iv: iv.toString("hex"),
    authTag: cipher.getAuthTag().toString("hex"),
    ciphertext: ciphertext.toString("hex"),
  };
  return JSON.stringify(envelope);
}

export function decryptPrivateField(value: string | null | undefined, context: string): string | null {
  if (!value) return null;
  let envelope: Partial<EncryptedEnvelope>;
  try {
    envelope = JSON.parse(value) as Partial<EncryptedEnvelope>;
  } catch {
    throw new ApiError(503, "A saved private detail cannot be read. Check the server encryption key.", "private_data_unreadable");
  }
  if (
    envelope.version !== ENVELOPE_VERSION ||
    typeof envelope.iv !== "string" || !/^[a-f0-9]{24}$/i.test(envelope.iv) ||
    typeof envelope.authTag !== "string" || !/^[a-f0-9]{32}$/i.test(envelope.authTag) ||
    typeof envelope.ciphertext !== "string" || !/^(?:[a-f0-9]{2})+$/i.test(envelope.ciphertext)
  ) {
    throw new ApiError(503, "A saved private detail cannot be read. Check the server encryption key.", "private_data_unreadable");
  }
  try {
    const decipher = createDecipheriv(ALGORITHM, encryptionKey(), Buffer.from(envelope.iv, "hex"));
    decipher.setAAD(Buffer.from("total-stores-management:private-field:v" + ENVELOPE_VERSION + ":" + context));
    decipher.setAuthTag(Buffer.from(envelope.authTag, "hex"));
    return Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, "hex")),
      decipher.final(),
    ]).toString("utf8");
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(503, "A saved private detail cannot be read. Check the server encryption key.", "private_data_unreadable");
  }
}

export function encryptPrivateBuffer(value: Buffer, context: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, encryptionKey(), iv);
  cipher.setAAD(Buffer.from(`total-stores-management:private-document:v${ENVELOPE_VERSION}:${context}`));
  const ciphertext = Buffer.concat([cipher.update(value), cipher.final()]);
  return Buffer.concat([Buffer.from([ENVELOPE_VERSION]), iv, cipher.getAuthTag(), ciphertext]);
}

export function decryptPrivateBuffer(value: Buffer, context: string): Buffer {
  if (value.length < 30 || value[0] !== ENVELOPE_VERSION) {
    throw new ApiError(503, "A saved private document cannot be read. Check the server encryption key.", "private_data_unreadable");
  }
  try {
    const decipher = createDecipheriv(ALGORITHM, encryptionKey(), value.subarray(1, 13));
    decipher.setAAD(Buffer.from(`total-stores-management:private-document:v${ENVELOPE_VERSION}:${context}`));
    decipher.setAuthTag(value.subarray(13, 29));
    return Buffer.concat([decipher.update(value.subarray(29)), decipher.final()]);
  } catch {
    throw new ApiError(503, "A saved private document cannot be read. Check the server encryption key.", "private_data_unreadable");
  }
}

const SENSITIVE_HEADER = /\b(ssn|social security|date of birth|dob|ein|tax id|taxpayer|routing|bank account|bank acc|account number|account no|acc no|ll acc|ll bank|bank name|password|passcode|pin|landlord contact|landlord info|ll contact|ll info)\b/i;

export function isSensitiveColumnHeader(header: string): boolean {
  return SENSITIVE_HEADER.test(header.replace(/[_-]+/g, " "));
}

export function redactSensitiveRows(headers: string[], rows: unknown[][], replacement = "", sensitiveHeaders: string[] = []): unknown[][] {
  const normalize = (header: string) => header.toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  const sensitiveNames = new Set(sensitiveHeaders.map(normalize));
  const sensitiveIndexes = new Set(headers.flatMap((header, index) =>
    isSensitiveColumnHeader(header) || sensitiveNames.has(normalize(header)) ? [index] : [],
  ));
  return rows.map((row) => row.map((cell, index) => sensitiveIndexes.has(index) && String(cell ?? "").trim() ? replacement : cell));
}

/** Mask SSNs, DOBs, and long numeric account/routing strings before sending free text to AI. */
export function redactSensitiveText(text: string): string {
  return text
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, "[REDACTED-SSN]")
    .replace(/\b((?:ssn|social\s+security|dob|date\s+of\s+birth|routing|bank\s+acc(?:ount)?|account\s*(?:number|no|#)|ein|tax\s*id|pin)\s*[:=]\s*)([^\s,;|\t\n]+)/gi, "$1[REDACTED]")
    .replace(/\b\d{8,17}\b/g, "[REDACTED-NUM]");
}
