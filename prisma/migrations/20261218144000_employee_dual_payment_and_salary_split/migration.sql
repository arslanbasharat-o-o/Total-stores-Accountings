-- AlterTable
ALTER TABLE "Employee" ADD COLUMN     "secondaryPaymentMethod" "PaymentMethod";

-- AlterTable
ALTER TABLE "Payable" ADD COLUMN     "preferredMethod" "PaymentMethod",
ADD COLUMN     "splitSalaryRecordId" TEXT;

-- AlterTable
ALTER TABLE "SalaryRecord" ADD COLUMN     "bankSplitCents" INTEGER,
ADD COLUMN     "bankSplitMethod" "PaymentMethod",
ADD COLUMN     "cashSplitCents" INTEGER;

-- CreateIndex
CREATE INDEX "Payable_splitSalaryRecordId_idx" ON "Payable"("splitSalaryRecordId");

-- AddForeignKey
ALTER TABLE "Payable" ADD CONSTRAINT "Payable_splitSalaryRecordId_fkey" FOREIGN KEY ("splitSalaryRecordId") REFERENCES "SalaryRecord"("id") ON DELETE SET NULL ON UPDATE CASCADE;
