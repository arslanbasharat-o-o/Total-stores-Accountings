CREATE TYPE "EmployeeDocumentType" AS ENUM ('BANK_PROOF', 'IDENTITY', 'TAX_FORM', 'OTHER');
CREATE TYPE "EmployeeBankVerificationStatus" AS ENUM ('PENDING_DEPOSIT', 'PENDING_EMPLOYEE', 'VERIFIED');
CREATE TYPE "EmployeePrivateNoteType" AS ENUM ('CHAT_TRANSCRIPT', 'NOTE');

ALTER TYPE "PaymentMethod" ADD VALUE 'ZELLE';

ALTER TABLE "Employee"
ADD COLUMN "firstName" TEXT NOT NULL DEFAULT '',
ADD COLUMN "lastName" TEXT NOT NULL DEFAULT '',
ADD COLUMN "driverLicenseEncrypted" TEXT,
ADD COLUMN "zelleDetailsEncrypted" TEXT;

UPDATE "Employee"
SET
  "firstName" = split_part(trim("name"), ' ', 1),
  "lastName" = COALESCE(NULLIF(trim(substr(trim("name"), length(split_part(trim("name"), ' ', 1)) + 2)), ''), '');

CREATE TABLE "EmployeeBankVerification" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "status" "EmployeeBankVerificationStatus" NOT NULL DEFAULT 'PENDING_DEPOSIT',
  "sentAmountCents" INTEGER,
  "submittedAmountCents" INTEGER,
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "initiatedAt" TIMESTAMP(3),
  "verifiedAt" TIMESTAMP(3),
  "initiatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EmployeeBankVerification_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "EmployeeBankVerificationLink" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "verificationId" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "usedAt" TIMESTAMP(3),
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmployeeBankVerificationLink_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "EmployeePrivateNote" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "type" "EmployeePrivateNoteType" NOT NULL DEFAULT 'NOTE',
  "contentEncrypted" TEXT NOT NULL,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmployeePrivateNote_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "EmployeeDocument" (
  "id" TEXT NOT NULL,
  "employeeId" TEXT NOT NULL,
  "type" "EmployeeDocumentType" NOT NULL,
  "fileName" TEXT NOT NULL,
  "storedPath" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "sizeBytes" INTEGER NOT NULL,
  "sha256" TEXT NOT NULL,
  "uploadedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmployeeDocument_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EmployeeBankVerification_employeeId_key" ON "EmployeeBankVerification"("employeeId");
CREATE UNIQUE INDEX "EmployeeBankVerificationLink_tokenHash_key" ON "EmployeeBankVerificationLink"("tokenHash");
CREATE INDEX "EmployeeBankVerificationLink_employeeId_expiresAt_idx" ON "EmployeeBankVerificationLink"("employeeId", "expiresAt");
CREATE INDEX "EmployeeBankVerificationLink_expiresAt_usedAt_idx" ON "EmployeeBankVerificationLink"("expiresAt", "usedAt");
CREATE INDEX "EmployeePrivateNote_employeeId_createdAt_idx" ON "EmployeePrivateNote"("employeeId", "createdAt");
CREATE INDEX "EmployeeDocument_employeeId_type_createdAt_idx" ON "EmployeeDocument"("employeeId", "type", "createdAt");

ALTER TABLE "EmployeeBankVerification"
ADD CONSTRAINT "EmployeeBankVerification_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE,
ADD CONSTRAINT "EmployeeBankVerification_initiatedById_fkey" FOREIGN KEY ("initiatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "EmployeeBankVerificationLink"
ADD CONSTRAINT "EmployeeBankVerificationLink_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE,
ADD CONSTRAINT "EmployeeBankVerificationLink_verificationId_fkey" FOREIGN KEY ("verificationId") REFERENCES "EmployeeBankVerification"("id") ON DELETE CASCADE ON UPDATE CASCADE,
ADD CONSTRAINT "EmployeeBankVerificationLink_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "EmployeePrivateNote"
ADD CONSTRAINT "EmployeePrivateNote_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE,
ADD CONSTRAINT "EmployeePrivateNote_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "EmployeeDocument"
ADD CONSTRAINT "EmployeeDocument_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE,
ADD CONSTRAINT "EmployeeDocument_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
