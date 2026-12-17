-- AlterTable
ALTER TABLE "Employee" ADD COLUMN "userId" TEXT;

-- AlterTable
ALTER TABLE "Role" ADD COLUMN "allowedColumns" JSONB;

-- AlterTable
ALTER TABLE "User" ADD COLUMN "columnOverrides" JSONB,
ADD COLUMN "permissionOverrides" JSONB;

-- CreateIndex
CREATE UNIQUE INDEX "Employee_userId_key" ON "Employee"("userId");

-- AddForeignKey
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Seed Employee system role
INSERT INTO "Role" ("id", "key", "name", "description", "isSystem")
VALUES (
  'role_employee',
  'EMPLOYEE',
  'Employee',
  'Store employee login: manages cash reports for assigned stores and views or updates own details and documents.',
  true
)
ON CONFLICT ("key") DO NOTHING;

-- Seed new granular permissions
INSERT INTO "Permission" ("id", "key", "group", "description")
VALUES
  ('perm_dashboard_view', 'dashboard.view', 'Overview', 'View the Dashboard overview and summary cards.'),
  ('perm_cash_view', 'cash.view', 'Store operations', 'View Cash management reports for assigned stores.'),
  ('perm_cash_create', 'cash.create', 'Store operations', 'Submit and edit pending cash reports for assigned stores.'),
  ('perm_cash_pickup', 'cash.pickup', 'Store operations', 'Record cash pickups and reopen locked cash reports.'),
  ('perm_payable_rent_view', 'payable.rent.view', 'Payables & expenses', 'View Rent expenses and rent tabs.'),
  ('perm_payable_rent_create', 'payable.rent.create', 'Payables & expenses', 'Create new Rent expenses.'),
  ('perm_payable_rent_edit', 'payable.rent.edit', 'Payables & expenses', 'Edit Rent expense records and amounts.'),
  ('perm_payable_electricity_view', 'payable.electricity.view', 'Payables & expenses', 'View Electricity expenses.'),
  ('perm_payable_electricity_create', 'payable.electricity.create', 'Payables & expenses', 'Create new Electricity expenses.'),
  ('perm_payable_electricity_edit', 'payable.electricity.edit', 'Payables & expenses', 'Edit Electricity expense records and amounts.'),
  ('perm_payable_internet_view', 'payable.internet.view', 'Payables & expenses', 'View Internet expenses.'),
  ('perm_payable_internet_create', 'payable.internet.create', 'Payables & expenses', 'Create new Internet expenses.'),
  ('perm_payable_internet_edit', 'payable.internet.edit', 'Payables & expenses', 'Edit Internet expense records and amounts.'),
  ('perm_payable_other_view', 'payable.other.view', 'Payables & expenses', 'View other expense categories.'),
  ('perm_payable_other_create', 'payable.other.create', 'Payables & expenses', 'Create expenses in other categories.'),
  ('perm_payable_other_edit', 'payable.other.edit', 'Payables & expenses', 'Edit expenses in other categories.'),
  ('perm_salary_create', 'salary.create', 'Payables & expenses', 'Add individual salary records.'),
  ('perm_salary_edit', 'salary.edit', 'Payables & expenses', 'Edit salary records, pay breakdowns, and due dates.'),
  ('perm_salary_chargeback', 'salary.chargeback', 'Payables & expenses', 'Add, approve, and manage employee chargebacks.'),
  ('perm_employee_self', 'employee.self', 'Organization', 'Access own employee details, bank/Zelle settings, documents, and salary history.')
ON CONFLICT ("key") DO NOTHING;

-- Assign default permissions to system roles
INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
CROSS JOIN "Permission" p
WHERE r."key" IN ('SUPER_ADMIN', 'FINANCE_MANAGER')
  AND p."key" IN (
    'dashboard.view', 'cash.view', 'cash.create', 'cash.pickup',
    'payable.rent.view', 'payable.rent.create', 'payable.rent.edit',
    'payable.electricity.view', 'payable.electricity.create', 'payable.electricity.edit',
    'payable.internet.view', 'payable.internet.create', 'payable.internet.edit',
    'payable.other.view', 'payable.other.create', 'payable.other.edit',
    'salary.create', 'salary.edit', 'salary.chargeback'
  )
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
CROSS JOIN "Permission" p
WHERE r."key" = 'ACCOUNTANT'
  AND p."key" IN (
    'dashboard.view', 'cash.view', 'cash.create',
    'payable.rent.view', 'payable.rent.create', 'payable.rent.edit',
    'payable.electricity.view', 'payable.electricity.create', 'payable.electricity.edit',
    'payable.internet.view', 'payable.internet.create', 'payable.internet.edit',
    'payable.other.view', 'payable.other.create', 'payable.other.edit',
    'salary.create', 'salary.edit', 'salary.chargeback'
  )
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
CROSS JOIN "Permission" p
WHERE r."key" = 'EMPLOYEE'
  AND p."key" IN ('cash.view', 'cash.create', 'employee.self', 'notification.view')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
CROSS JOIN "Permission" p
WHERE r."key" IN ('STORE_MANAGER', 'AUDITOR')
  AND p."key" IN (
    'dashboard.view', 'cash.view',
    'payable.rent.view', 'payable.electricity.view', 'payable.internet.view', 'payable.other.view'
  )
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
