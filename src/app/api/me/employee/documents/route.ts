import { randomUUID } from "node:crypto";
import path from "node:path";
import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, ApiError } from "@/lib/api";
import { hasPermission } from "@/lib/auth/access";
import { PERMISSIONS, ROLE_KEYS } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { encryptPrivateBuffer } from "@/server/security/private-fields";
import { deleteUpload, saveUpload } from "@/server/storage";

export const runtime = "nodejs";
const DOCUMENT_TYPES = ["BANK_PROOF", "IDENTITY", "TAX_FORM", "OTHER"] as const;
const DOCUMENT_MIME_BY_EXTENSION: Record<string, string> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
};

function matchesDocumentSignature(buffer: Buffer, mimeType: string) {
  if (mimeType === "application/pdf") return buffer.subarray(0, 5).toString("ascii") === "%PDF-";
  if (mimeType === "image/png") return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mimeType === "image/jpeg") return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  return false;
}

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser();
  if (!hasPermission(user, PERMISSIONS.EMPLOYEE_SELF) && user.roleKey !== ROLE_KEYS.EMPLOYEE && !user.employeeId) {
    throw new ApiError(403, "No employee profile is linked to this login", "forbidden");
  }
  const employee = user.employeeId
    ? await prisma.employee.findUnique({ where: { id: user.employeeId }, select: { id: true, status: true } })
    : await prisma.employee.findFirst({ where: { email: { equals: user.email, mode: "insensitive" }, status: "ACTIVE" }, select: { id: true, status: true } });
  if (!employee) throw new ApiError(404, "No employee profile found", "not_found");
  if (employee.status !== "ACTIVE") throw new ApiError(409, "Employee profile is not active", "inactive_employee");

  const formData = await req.formData();
  const file = formData.get("file");
  const type = formData.get("type");
  if (!(file instanceof File)) throw new ApiError(400, "Upload a document file", "missing_file");
  if (!DOCUMENT_TYPES.includes(type as (typeof DOCUMENT_TYPES)[number])) {
    throw new ApiError(400, "Choose a supported document type", "invalid_document_type");
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  if (!buffer.length || buffer.length > 10 * 1024 * 1024) {
    throw new ApiError(413, "Documents must be smaller than 10 MB", "upload_too_large");
  }
  const safeName = path.basename(file.name).replace(/[\r\n\\/]/g, "_").trim().slice(-120) || "employee-document";
  const expectedMime = DOCUMENT_MIME_BY_EXTENSION[path.extname(safeName).toLowerCase()];
  if (!expectedMime || expectedMime !== file.type || !matchesDocumentSignature(buffer, file.type)) {
    throw new ApiError(400, "Upload a PDF, PNG, or JPEG document", "invalid_document_type");
  }
  const existingCount = await prisma.employeeDocument.count({ where: { employeeId: employee.id } });
  if (existingCount >= 10) throw new ApiError(400, "Document limit reached (10)", "document_limit");

  const id = randomUUID();
  const encrypted = encryptPrivateBuffer(buffer, `employee:${employee.id}:document:${id}`);
  const stored = await saveUpload(encrypted, `${id}.enc`, "employee-private");
  try {
    const document = await prisma.$transaction(async (tx) => {
      const created = await tx.employeeDocument.create({
        data: {
          id,
          employeeId: employee.id,
          type: type as (typeof DOCUMENT_TYPES)[number],
          fileName: safeName,
          storedPath: stored.storedPath,
          mimeType: expectedMime,
          sizeBytes: buffer.length,
          sha256: stored.hash,
          uploadedById: user.id,
        },
        select: { id: true, type: true, fileName: true, sizeBytes: true, createdAt: true },
      });
      await writeAudit({
        userId: user.id,
        userEmail: user.email,
        action: "EMPLOYEE_SELF_DOCUMENT_UPLOADED",
        entityType: "EmployeeDocument",
        entityId: id,
        after: { employeeId: employee.id, type: created.type, sizeBytes: created.sizeBytes },
      }, tx);
      return created;
    });
    return NextResponse.json({ data: document }, { status: 201 });
  } catch (err) {
    await deleteUpload(stored.storedPath).catch(() => undefined);
    throw err;
  }
});
