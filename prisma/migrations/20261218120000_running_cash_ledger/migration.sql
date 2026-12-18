-- AlterTable
ALTER TABLE "CashReport" ADD COLUMN     "entries" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "ledgerVersion" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "CashOpeningBalance" (
    "storeId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "notes" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CashOpeningBalance_pkey" PRIMARY KEY ("storeId")
);

-- CreateTable
CREATE TABLE "CashPosTransaction" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "transactionType" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CashPosTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CashPosTransaction_storeId_date_idx" ON "CashPosTransaction"("storeId", "date");

-- CreateIndex
CREATE INDEX "CashPosTransaction_storeId_transactionId_idx" ON "CashPosTransaction"("storeId", "transactionId");

-- CreateIndex
CREATE UNIQUE INDEX "CashPosTransaction_storeId_sourceKey_key" ON "CashPosTransaction"("storeId", "sourceKey");

-- AddForeignKey
ALTER TABLE "CashOpeningBalance" ADD CONSTRAINT "CashOpeningBalance_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashPosTransaction" ADD CONSTRAINT "CashPosTransaction_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

