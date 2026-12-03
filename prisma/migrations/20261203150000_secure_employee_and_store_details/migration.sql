ALTER TABLE "Employee"
    ADD COLUMN "ssnEncrypted" TEXT,
    ADD COLUMN "dateOfBirthEncrypted" TEXT,
    ADD COLUMN "bankAccountEncrypted" TEXT,
    ADD COLUMN "bankRoutingEncrypted" TEXT;

ALTER TABLE "SalaryRecord"
    ADD COLUMN "commissionCents" INTEGER,
    ADD COLUMN "chargebackCents" INTEGER;

CREATE TABLE "StoreBusinessProfile" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "dataEncrypted" TEXT,
    "rentAmountCents" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StoreBusinessProfile_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StoreBusinessProfile_storeId_key" ON "StoreBusinessProfile"("storeId");
CREATE INDEX "StoreBusinessProfile_updatedAt_idx" ON "StoreBusinessProfile"("updatedAt");

ALTER TABLE "StoreBusinessProfile"
    ADD CONSTRAINT "StoreBusinessProfile_storeId_fkey"
    FOREIGN KEY ("storeId") REFERENCES "Store"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "Permission" ("id", "key", "group", "description")
VALUES
    ('perm_store_details_manage', 'store.details.manage', 'Administration', 'View and edit encrypted landlord, bank, tax, and provider details.'),
    ('perm_employee_sensitive_manage', 'employee.sensitive.manage', 'Administration', 'View and edit encrypted employee identity and bank details.')
ON CONFLICT ("key") DO UPDATE
SET "group" = EXCLUDED."group",
    "description" = EXCLUDED."description";

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT role."id", permission."id"
FROM "Role" AS role
CROSS JOIN "Permission" AS permission
WHERE role."key" IN ('SUPER_ADMIN', 'FINANCE_MANAGER')
  AND permission."key" IN ('store.details.manage', 'employee.sensitive.manage')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
