import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { hasPermission, type AuthUser } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { assertCompanyAccess } from "@/server/access";
import { decryptPrivateField, encryptPrivateField } from "@/server/security/private-fields";

const DRAFT_PERMISSIONS = {
  stores: PERMISSIONS.STORE_MANAGE,
  storeDetails: PERMISSIONS.STORE_DETAILS_MANAGE,
  employees: PERMISSIONS.EMPLOYEE_MANAGE,
  recurring: PERMISSIONS.RECURRING_MANAGE,
  payables: PERMISSIONS.PAYABLE_CREATE,
  payments: PERMISSIONS.PAYMENT_CREATE,
  paymentDetails: PERMISSIONS.STORE_DETAILS_MANAGE,
  salaries: PERMISSIONS.SALARY_IMPORT,
  statements: PERMISSIONS.STATEMENT_UPLOAD,
};
export type ImportDraftKind = keyof typeof DRAFT_PERMISSIONS;

export function importDraftScope(user: AuthUser, companyId: string, kind: string) {
  if (!Object.hasOwn(DRAFT_PERMISSIONS, kind)) throw new ApiError(400, "Choose an import type", "invalid_import_type");
  assertCompanyAccess(user, companyId);
  if (!hasPermission(user, DRAFT_PERMISSIONS[kind as ImportDraftKind])) throw new ApiError(403, "You do not have access to these imports", "forbidden");
  return { ownerId: user.id, companyId, kind };
}

const context = (scope: { ownerId: string; companyId: string; kind: string }, hash: string) =>
  `import-draft:${scope.ownerId}:${scope.companyId}:${scope.kind}:${hash}`;

export async function saveImportDraft(user: AuthUser, companyId: string, kind: ImportDraftKind, fileName: string, buffer: Buffer) {
  const scope = importDraftScope(user, companyId, kind);
  const fileHash = createHash("sha256").update(buffer).digest("hex");
  const encrypted = encryptPrivateField(buffer.toString("base64"), context(scope, fileHash));
  if (!encrypted) throw new ApiError(400, "Choose a file with data", "empty_upload");
  const existing = await prisma.importDraft.findUnique({ where: { ownerId_companyId_kind_fileHash: { ...scope, fileHash } }, select: { id: true } });
  if (!existing && await prisma.importDraft.count({ where: scope }) >= 20) {
    throw new ApiError(409, "This import has 20 saved files. Finish or remove one before saving another.", "draft_limit");
  }
  return prisma.importDraft.upsert({
    where: { ownerId_companyId_kind_fileHash: { ...scope, fileHash } },
    update: {},
    create: { ...scope, fileHash, encrypted, fileName: fileName.split(String.fromCharCode(92)).join("/").split("/").pop()!.slice(0, 200) },
    select: { id: true },
  });
}

export async function saveImportRows(
  user: AuthUser, companyId: string, kind: ImportDraftKind, fileName: string, headers: string[], rows: unknown[][],
) {
  if (!rows.length) return null;
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Review");
  sheet.addRow(headers);
  for (const row of rows) {
    sheet.addRow(row.map((value) => value instanceof Date || typeof value === "number" || typeof value === "boolean" ? value : String(value ?? "")));
  }
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  const extension = fileName.lastIndexOf(".");
  const baseName = extension > 0 ? fileName.slice(0, extension) : fileName;
  return saveImportDraft(user, companyId, kind, `${baseName.slice(0, 160)} - review.xlsx`, buffer);
}

export async function readImportDraft(user: AuthUser, companyId: string, kind: string, id: string) {
  const scope = importDraftScope(user, companyId, kind);
  const draft = await prisma.importDraft.findFirst({ where: { ...scope, id } });
  if (!draft) throw new ApiError(404, "Saved import not found", "not_found");
  const plain = decryptPrivateField(draft.encrypted, context(scope, draft.fileHash));
  if (!plain) throw new ApiError(503, "The saved file could not be read", "draft_unreadable");
  return { fileName: draft.fileName, bytes: new Uint8Array(Buffer.from(plain, "base64")) };
}
