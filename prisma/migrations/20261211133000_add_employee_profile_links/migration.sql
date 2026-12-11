CREATE TABLE "EmployeeProfileLink" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "EmployeeProfileLink_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EmployeeProfileLink_tokenHash_key" ON "EmployeeProfileLink"("tokenHash");
CREATE INDEX "EmployeeProfileLink_employeeId_expiresAt_idx" ON "EmployeeProfileLink"("employeeId", "expiresAt");
CREATE INDEX "EmployeeProfileLink_expiresAt_usedAt_idx" ON "EmployeeProfileLink"("expiresAt", "usedAt");

ALTER TABLE "EmployeeProfileLink"
  ADD CONSTRAINT "EmployeeProfileLink_employeeId_fkey"
  FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "EmployeeProfileLink"
  ADD CONSTRAINT "EmployeeProfileLink_createdById_fkey"
  FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
