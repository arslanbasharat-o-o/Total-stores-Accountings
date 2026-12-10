-- CreateEnum
CREATE TYPE "ChargebackStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'REVERSED');

-- AlterTable
ALTER TABLE "Employee" ADD COLUMN "companyId" TEXT,
ADD COLUMN "state" TEXT;

-- CreateTable
CREATE TABLE "EmployeeChargeback" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "chargebackDate" TIMESTAMP(3) NOT NULL,
    "deductionYear" INTEGER NOT NULL,
    "deductionMonth" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "reference" TEXT,
    "status" "ChargebackStatus" NOT NULL DEFAULT 'PENDING',
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "reversedAt" TIMESTAMP(3),
    "reversalReason" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeChargeback_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Employee_companyId_state_status_idx" ON "Employee"("companyId", "state", "status");

-- CreateIndex
CREATE INDEX "EmployeeChargeback_companyId_employeeId_deductionYear_deductionMonth_idx" ON "EmployeeChargeback"("companyId", "employeeId", "deductionYear", "deductionMonth");

-- CreateIndex
CREATE INDEX "EmployeeChargeback_status_idx" ON "EmployeeChargeback"("status");

-- AddForeignKey
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeChargeback" ADD CONSTRAINT "EmployeeChargeback_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeChargeback" ADD CONSTRAINT "EmployeeChargeback_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeChargeback" ADD CONSTRAINT "EmployeeChargeback_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;