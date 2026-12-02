import { createHash, createHmac, timingSafeEqual } from "crypto";
import { deflateRawSync, inflateRawSync } from "zlib";
import { ApiError } from "@/lib/errors";

const TOKEN_TTL_MS = 20 * 60 * 1000;
// Leave room for the original file and multipart fields within the upload
// route's additional 1 MB request allowance.
const MAX_TOKEN_LENGTH = 750_000;
const MAX_PREVIEW_ROWS = 3_000;

export interface StatementPreviewTable {
  headers: string[];
  rows: unknown[][];
}

interface PreviewTokenPayload extends StatementPreviewTable {
  version: 1;
  createdAt: number;
  userId: string;
  bankAccountId: string;
  fileHash: string;
}

export function uploadSha256(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

function secret(): string {
  const value = process.env.SESSION_SECRET?.trim();
  if (!value || value.length < 32) throw new ApiError(500, "Server session signing is not configured", "server_config");
  return value;
}

export function signStatementPreview(input: {
  userId: string;
  bankAccountId: string;
  fileHash: string;
  table: StatementPreviewTable;
}): string {
  if (input.table.rows.length > MAX_PREVIEW_ROWS) throw new ApiError(413, "This statement is too large for AI preview. Use a CSV or Excel export instead.", "ai_preview_too_large");
  const payload: PreviewTokenPayload = {
    version: 1,
    createdAt: Date.now(),
    userId: input.userId,
    bankAccountId: input.bankAccountId,
    fileHash: input.fileHash,
    headers: input.table.headers,
    rows: input.table.rows,
  };
  const packed = deflateRawSync(Buffer.from(JSON.stringify(payload))).toString("base64url");
  const signature = createHmac("sha256", secret()).update(packed).digest("base64url");
  const token = `${packed}.${signature}`;
  if (token.length > MAX_TOKEN_LENGTH) throw new ApiError(413, "This statement is too large for AI preview. Use a CSV or Excel export instead.", "ai_preview_too_large");
  return token;
}

export function verifyStatementPreview(input: {
  token: string;
  userId: string;
  bankAccountId: string;
  fileHash: string;
}): StatementPreviewTable {
  if (!input.token || input.token.length > MAX_TOKEN_LENGTH) throw new ApiError(400, "AI preview expired or is invalid. Preview the statement again.", "invalid_ai_preview");
  const [packed, receivedSignature, ...extra] = input.token.split(".");
  if (!packed || !receivedSignature || extra.length) throw new ApiError(400, "AI preview expired or is invalid. Preview the statement again.", "invalid_ai_preview");
  const expectedSignature = createHmac("sha256", secret()).update(packed).digest();
  let actualSignature: Buffer;
  try {
    actualSignature = Buffer.from(receivedSignature, "base64url");
  } catch {
    throw new ApiError(400, "AI preview expired or is invalid. Preview the statement again.", "invalid_ai_preview");
  }
  if (actualSignature.length !== expectedSignature.length || !timingSafeEqual(actualSignature, expectedSignature)) {
    throw new ApiError(400, "AI preview expired or is invalid. Preview the statement again.", "invalid_ai_preview");
  }

  let payload: PreviewTokenPayload;
  try {
    payload = JSON.parse(inflateRawSync(Buffer.from(packed, "base64url"), { maxOutputLength: 20_000_000 }).toString("utf8")) as PreviewTokenPayload;
  } catch {
    throw new ApiError(400, "AI preview expired or is invalid. Preview the statement again.", "invalid_ai_preview");
  }
  const now = Date.now();
  if (
    payload.version !== 1 ||
    !Number.isSafeInteger(payload.createdAt) ||
    payload.createdAt > now + 5_000 ||
    now - payload.createdAt > TOKEN_TTL_MS ||
    payload.userId !== input.userId ||
    payload.bankAccountId !== input.bankAccountId ||
    payload.fileHash !== input.fileHash ||
    !Array.isArray(payload.headers) || payload.headers.length < 1 || payload.headers.length > 200 ||
    !payload.headers.every((header) => typeof header === "string") ||
    !Array.isArray(payload.rows) || payload.rows.length > MAX_PREVIEW_ROWS ||
    !payload.rows.every((row) => Array.isArray(row) && row.length <= payload.headers.length)
  ) {
    throw new ApiError(400, "AI preview expired or no longer matches this file. Preview the statement again.", "invalid_ai_preview");
  }
  return { headers: payload.headers, rows: payload.rows };
}
