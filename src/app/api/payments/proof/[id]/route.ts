import { NextResponse } from "next/server";
import { ApiError, requireApiUser, withApi } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { hasPermission } from "@/lib/auth/access";
import { prisma } from "@/lib/db";
import { assertBankAccountAccess, assertCompanyAccess, assertStoreAccess } from "@/server/access";
import { readUpload } from "@/server/storage";

export const GET = withApi<{ params: Promise<{ id: string }> }>(async (_req, context) => {
  const user = await requireApiUser(PERMISSIONS.PAYMENT_VIEW);
  if (!hasPermission(user, PERMISSIONS.ATTACHMENT_DOWNLOAD)) throw new ApiError(403, "You do not have permission to download payment proof", "forbidden");
  const { id } = await context.params;
  const attachment = await prisma.attachment.findFirst({ where: { id, entityType: "Payment" }, include: {
    payment: { include: { bankAccount: true, allocations: { include: { payable: { select: { storeId: true } } } } } },
  } });
  if (!attachment?.payment || !attachment.payment.allocations.length) throw new ApiError(404, "Payment proof not found", "not_found");
  assertCompanyAccess(user, attachment.payment.companyId);
  for (const allocation of attachment.payment.allocations) assertStoreAccess(user, allocation.payable.storeId);
  if (attachment.payment.bankAccount) assertBankAccountAccess(user, attachment.payment.bankAccount);
  const bytes = await readUpload(attachment.storedPath).catch(() => null);
  if (!bytes) throw new ApiError(404, "Payment proof file not found", "not_found");
  const encodedName = encodeURIComponent(attachment.fileName).replace(/['()*]/g, (letter) => `%${letter.charCodeAt(0).toString(16)}`);
  return new NextResponse(new Uint8Array(bytes), { headers: {
    "Content-Type": "application/octet-stream",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodedName}`,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
  } });
});
