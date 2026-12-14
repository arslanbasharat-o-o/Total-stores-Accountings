import { randomUUID } from "node:crypto";
import path from "node:path";
import { ApiError } from "@/lib/errors";
import { prisma } from "@/lib/db";
import { hasPermission, type AuthUser } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { writeAudit } from "@/lib/audit";
import { assertCompanyAccess, assertStoreAccess } from "@/server/access";
import { decryptPrivateBuffer, encryptPrivateBuffer } from "@/server/security/private-fields";
import { deleteUpload, readUpload, saveUpload } from "@/server/storage";
import { getEmployeeProfileLinkId } from "@/server/services/employee-profile-links";

const DOCUMENT_TYPES = ["BANK_PROOF", "IDENTITY", "TAX_FORM", "OTHER"] as const;
const DOCUMENT_MIME_BY_EXTENSION: Record<string, string> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
};

function safeFileName(fileName: string) {
  const base = path.basename(fileName).replace(/[\r\n\\/]/g, "_").trim().slice(-120);
  return base || "employee-document";
}

function matchesDocumentSignature(buffer: Buffer, mimeType: string) {
  if (mimeType === "application/pdf") return buffer.subarray(0, 5).toString("ascii") === "%PDF-";
  if (mimeType === "image/png") return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mimeType === "image/jpeg") return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  return false;
}

export async function uploadEmployeeProfileDocument(
  token: string,
  input: { fileName: string; mimeType: string; buffer: Buffer; type: unknown },
) {
  const employeeId = await getEmployeeProfileLinkId(token);
  if (!DOCUMENT_TYPES.includes(input.type as (typeof DOCUMENT_TYPES)[number])) {
    throw new ApiError(400, "Choose a supported document type", "invalid_document_type");
  }
  if (!input.buffer.length || input.buffer.length > 10 * 1024 * 1024) {
    throw new ApiError(413, "Each employee document must be smaller than 10 MB", "upload_too_large");
  }
  const fileName = safeFileName(input.fileName);
  const extension = path.extname(fileName).toLowerCase();
  const expectedMimeType = DOCUMENT_MIME_BY_EXTENSION[extension];
  if (!expectedMimeType || expectedMimeType !== input.mimeType || !matchesDocumentSignature(input.buffer, input.mimeType)) {
    throw new ApiError(400, "Upload a PDF, PNG, or JPEG document", "invalid_document_type");
  }
  const count = await prisma.employeeDocument.count({ where: { employeeId } });
  if (count >= 10) throw new ApiError(400, "This employee link has reached its document limit", "document_limit");

  const id = randomUUID();
  const encrypted = encryptPrivateBuffer(input.buffer, `employee:${employeeId}:document:${id}`);
  const stored = await saveUpload(encrypted, `${id}.enc`, "employee-private");
  try {
    return await prisma.$transaction(async (tx) => {
      const document = await tx.employeeDocument.create({
        data: {
          id,
          employeeId,
          type: input.type as (typeof DOCUMENT_TYPES)[number],
          fileName,
          storedPath: stored.storedPath,
          mimeType: expectedMimeType,
          sizeBytes: input.buffer.length,
          sha256: stored.hash,
        },
        select: { id: true, type: true, fileName: true, sizeBytes: true, createdAt: true },
      });
      await writeAudit({
        userId: null,
        userEmail: "employee-onboarding-link",
        action: "EMPLOYEE_DOCUMENT_UPLOADED",
        entityType: "EmployeeDocument",
        entityId: id,
        after: { employeeId, type: document.type, sizeBytes: document.sizeBytes },
      }, tx);
      return document;
    });
  } catch (error) {
    await deleteUpload(stored.storedPath).catch(() => undefined);
    throw error;
  }
}

export async function readEmployeeDocument(user: AuthUser, employeeId: string, documentId: string) {
  if (!hasPermission(user, PERMISSIONS.EMPLOYEE_SENSITIVE_MANAGE)) {
    throw new ApiError(403, "You do not have permission to view employee documents", "forbidden");
  }
  const document = await prisma.employeeDocument.findFirst({
    where: { id: documentId, employeeId },
    include: {
      employee: {
        select: {
          id: true,
          companyId: true,
          storeId: true,
          storeAssignments: { select: { storeId: true } },
        },
      },
    },
  });
  if (!document) throw new ApiError(404, "Employee document not found", "not_found");
  const companyId = document.employee.companyId;
  if (companyId) assertCompanyAccess(user, companyId);
  const storeIds = [...new Set([document.employee.storeId, ...document.employee.storeAssignments.map((assignment) => assignment.storeId)].filter((id): id is string => Boolean(id)))];
  for (const storeId of storeIds) assertStoreAccess(user, storeId);
  if (!companyId && storeIds.length === 0 && user.roleKey !== "SUPER_ADMIN") {
    throw new ApiError(403, "This employee is outside your workspace", "company_forbidden");
  }

  const encrypted = await readUpload(document.storedPath).catch(() => null);
  if (!encrypted) throw new ApiError(404, "Employee document file not found", "not_found");
  return {
    fileName: document.fileName,
    mimeType: document.mimeType,
    buffer: decryptPrivateBuffer(encrypted, `employee:${employeeId}:document:${documentId}`),
  };
}
