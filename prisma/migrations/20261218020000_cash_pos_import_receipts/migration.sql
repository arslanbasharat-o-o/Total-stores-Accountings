-- CreateEnum
CREATE TYPE "CashReportStatus" AS ENUM ('PENDING', 'SUBMITTED', 'VERIFIED', 'PICKED_UP');

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'CASH_PENDING';

-- AlterTable
ALTER TABLE "CashReport" ADD COLUMN     "posExpectedCents" INTEGER,
ADD COLUMN     "posImportId" TEXT,
ADD COLUMN     "posTransactionCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "submittedAt" TIMESTAMP(3),
ADD COLUMN     "submittedBy" TEXT,
ADD COLUMN     "verificationStatus" "CashReportStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "verifiedAt" TIMESTAMP(3),
ADD COLUMN     "verifiedBy" TEXT;

-- CreateTable
CREATE TABLE "CashPosImport" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "periodFrom" TEXT NOT NULL,
    "periodTo" TEXT NOT NULL,
    "totalRows" INTEGER NOT NULL,
    "processedCashRows" INTEGER NOT NULL,
    "skippedRows" INTEGER NOT NULL,
    "storeDayCount" INTEGER NOT NULL,
    "totalCashCents" INTEGER NOT NULL,
    "notificationsSent" INTEGER NOT NULL DEFAULT 0,
    "uploadedById" TEXT,
    "uploadedByEmail" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CashPosImport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CashReceipt" (
    "id" TEXT NOT NULL,
    "cashReportId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "storedPath" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT,
    "label" TEXT NOT NULL DEFAULT '',
    "amountCents" INTEGER,
    "uploadedBy" TEXT NOT NULL,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CashReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CashPosImport_companyId_createdAt_idx" ON "CashPosImport"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "CashReceipt_cashReportId_idx" ON "CashReceipt"("cashReportId");

-- CreateIndex
CREATE INDEX "CashReport_posImportId_idx" ON "CashReport"("posImportId");

-- AddForeignKey
ALTER TABLE "CashPosImport" ADD CONSTRAINT "CashPosImport_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashPosImport" ADD CONSTRAINT "CashPosImport_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashReceipt" ADD CONSTRAINT "CashReceipt_cashReportId_fkey" FOREIGN KEY ("cashReportId") REFERENCES "CashReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashReceipt" ADD CONSTRAINT "CashReceipt_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashReport" ADD CONSTRAINT "CashReport_posImportId_fkey" FOREIGN KEY ("posImportId") REFERENCES "CashPosImport"("id") ON DELETE SET NULL ON UPDATE CASCADE;

