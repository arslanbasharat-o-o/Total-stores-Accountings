-- AlterTable
ALTER TABLE "EmployeeProfileLink" ADD COLUMN     "persistent" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "CashReport" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "cashCents" INTEGER NOT NULL,
    "adnanCents" INTEGER NOT NULL DEFAULT 0,
    "employeeCents" INTEGER NOT NULL DEFAULT 0,
    "expenseCents" INTEGER NOT NULL DEFAULT 0,
    "countedCents" INTEGER,
    "notes" TEXT NOT NULL DEFAULT '',
    "updatedBy" TEXT NOT NULL,
    "pickedUpAt" TIMESTAMP(3),
    "pickedUpBy" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CashReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CashReport_date_idx" ON "CashReport"("date");

-- CreateIndex
CREATE UNIQUE INDEX "CashReport_storeId_date_key" ON "CashReport"("storeId", "date");

-- AddForeignKey
ALTER TABLE "CashReport" ADD CONSTRAINT "CashReport_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Preserve still-active invitations; never revive consumed or expired links.
UPDATE "EmployeeProfileLink"
SET "persistent" = true
WHERE "usedAt" IS NULL AND "expiresAt" > CURRENT_TIMESTAMP;
