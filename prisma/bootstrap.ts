import "dotenv/config";
import { PrismaClient, type Prisma } from "@prisma/client";
import {
  ACTIVE_ROLE_KEYS,
  ALL_PERMISSIONS,
  DEFAULT_EXPENSE_CATEGORIES,
  PERMISSION_GROUPS,
  PERMISSIONS,
  ROLE_DEFINITIONS,
  ROLE_DEFAULT_PERMISSIONS,
  SETTING_DEFAULTS,
  type RoleKey,
} from "../src/lib/constants";
import { hashPassword, validatePasswordPolicy } from "../src/lib/auth/password";

const prisma = new PrismaClient();

function requiredEnv(name: string, trim = true): string {
  const rawValue = process.env[name];
  const value = trim ? rawValue?.trim() : rawValue;
  if (!value) throw new Error(`Set ${name} before running initial setup.`);
  return value;
}

function readSetupConfig() {
  const companyCode = "WORKSPACE";
  const currency = "USD";
  const timezone = "America/Chicago";
  const adminEmail = requiredEnv("BOOTSTRAP_ADMIN_EMAIL").toLowerCase();
  const adminName = adminEmail.split("@")[0]
    .replace(/[._-]+/g, " ")
    .replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());
  const adminPassword = requiredEnv("BOOTSTRAP_ADMIN_PASSWORD", false);

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) {
    throw new Error("BOOTSTRAP_ADMIN_EMAIL must be a valid email address.");
  }

  const passwordPolicy = validatePasswordPolicy(adminPassword);
  if (!passwordPolicy.valid) throw new Error(passwordPolicy.errors.join(" "));

  return { companyCode, currency, timezone, adminEmail, adminName, adminPassword };
}

async function assertEmptyApplicationDatabase(tx: Prisma.TransactionClient) {
  const counts = await Promise.all([
    tx.company.count(),
    tx.store.count(),
    tx.user.count(),
    tx.session.count(),
    tx.loginActivity.count(),
    tx.passwordResetToken.count(),
    tx.userStoreAssignment.count(),
    tx.employee.count(),
    tx.employeeStoreAssignment.count(),
    tx.vendor.count(),
    tx.vendorAlias.count(),
    tx.expenseCategory.count(),
    tx.recurringExpenseTemplate.count(),
    tx.payable.count(),
    tx.payableAdjustment.count(),
    tx.salaryImport.count(),
    tx.salaryImportRow.count(),
    tx.salaryRecord.count(),
    tx.payment.count(),
    tx.paymentAllocation.count(),
    tx.bankAccount.count(),
    tx.bankStatement.count(),
    tx.bankTransaction.count(),
    tx.reconciliationMatch.count(),
    tx.reconciliationAllocation.count(),
    tx.reconciliationException.count(),
    tx.attachment.count(),
    tx.notification.count(),
    tx.auditLog.count(),
    tx.financialPeriod.count(),
    tx.monthlyClosing.count(),
    tx.role.count({ where: { key: { notIn: ["SUPPLY_REQUESTER", "EMPLOYEE"] } } }),
    // Additive migrations can seed these permission definitions before first setup.
    tx.permission.count({
      where: {
        key: {
          notIn: [
            PERMISSIONS.STORE_DETAILS_MANAGE,
            PERMISSIONS.EMPLOYEE_SENSITIVE_MANAGE,
            PERMISSIONS.SUPPLY_VIEW,
            PERMISSIONS.SUPPLY_ORDER,
            PERMISSIONS.SUPPLY_MANAGE,
            PERMISSIONS.DASHBOARD_VIEW,
            PERMISSIONS.CASH_VIEW,
            PERMISSIONS.CASH_CREATE,
            PERMISSIONS.CASH_PICKUP,
            PERMISSIONS.PAYABLE_RENT_VIEW,
            PERMISSIONS.PAYABLE_RENT_CREATE,
            PERMISSIONS.PAYABLE_RENT_EDIT,
            PERMISSIONS.PAYABLE_ELECTRICITY_VIEW,
            PERMISSIONS.PAYABLE_ELECTRICITY_CREATE,
            PERMISSIONS.PAYABLE_ELECTRICITY_EDIT,
            PERMISSIONS.PAYABLE_INTERNET_VIEW,
            PERMISSIONS.PAYABLE_INTERNET_CREATE,
            PERMISSIONS.PAYABLE_INTERNET_EDIT,
            PERMISSIONS.PAYABLE_OTHER_VIEW,
            PERMISSIONS.PAYABLE_OTHER_CREATE,
            PERMISSIONS.PAYABLE_OTHER_EDIT,
            PERMISSIONS.SALARY_CREATE,
            PERMISSIONS.SALARY_EDIT,
            PERMISSIONS.SALARY_CHARGEBACK,
            PERMISSIONS.EMPLOYEE_SELF,
          ],
        },
      },
    }),
    tx.rolePermission.count({ where: { role: { key: { notIn: ["SUPPLY_REQUESTER", "EMPLOYEE"] } } } }),
    tx.systemSetting.count(),
  ]);

  if (counts.some((count) => count > 0)) {
    throw new Error("Initial setup only runs on an empty application database. Existing records were left untouched.");
  }
}

async function main() {
  const config = readSetupConfig();
  const passwordHash = await hashPassword(config.adminPassword);

  await prisma.$transaction(async (tx) => {
    const [lock] = await tx.$queryRaw<Array<{ locked: boolean }>>`
      SELECT pg_try_advisory_xact_lock(hashtext('total-stores-initial-setup')) AS locked
    `;
    if (!lock?.locked) throw new Error("Another initial setup is already running.");
    await assertEmptyApplicationDatabase(tx);

    const permissionGroup = new Map<string, string>();
    for (const group of Object.values(PERMISSION_GROUPS)) {
      for (const key of group.permissions) permissionGroup.set(key, group.label);
    }

    for (const key of ALL_PERMISSIONS) {
      await tx.permission.upsert({
        where: { key },
        create: {
          key,
          group: permissionGroup.get(key) ?? "General",
          description: key.replaceAll(".", " "),
        },
        update: {
          group: permissionGroup.get(key) ?? "General",
          description: key.replaceAll(".", " "),
        },
      });
    }

    const roles = new Map<RoleKey, { id: string }>();
    for (const definition of ROLE_DEFINITIONS.filter((entry) => ACTIVE_ROLE_KEYS.includes(entry.key))) {
      const role = await tx.role.upsert({
        where: { key: definition.key },
        create: { ...definition, isSystem: true },
        update: { name: definition.name, description: definition.description, isSystem: true },
      });
      roles.set(definition.key, role);

      const permissionKeys = ROLE_DEFAULT_PERMISSIONS[definition.key];
      const records = await tx.permission.findMany({
        where: { key: { in: permissionKeys } },
        select: { id: true },
      });
      await tx.rolePermission.createMany({
        data: records.map((permission) => ({ roleId: role.id, permissionId: permission.id })),
        skipDuplicates: true,
      });
    }

    for (const category of DEFAULT_EXPENSE_CATEGORIES) {
      await tx.expenseCategory.upsert({
        where: { code: category.code },
        create: { ...category, defaultType: category.defaultType as never, isSystem: true },
        update: {
          name: category.name,
          defaultType: category.defaultType as never,
          sortOrder: category.sortOrder,
          isSystem: true,
        },
      });
    }

    const settings = {
      ...SETTING_DEFAULTS,
      "company.defaultCurrency": config.currency,
      "reports.currency": config.currency,
    };
    for (const [key, value] of Object.entries(settings)) {
      await tx.systemSetting.upsert({
        where: { key },
        create: { key, value: value as never },
        update: { value: value as never },
      });
    }

    await tx.company.create({
      data: {
        code: config.companyCode,
        currency: config.currency,
        timezone: config.timezone,
      },
    });
    const superAdmin = roles.get("SUPER_ADMIN");
    if (!superAdmin) throw new Error("The built-in administrator role is missing.");

    await tx.user.create({
      data: {
        email: config.adminEmail,
        name: config.adminName,
        passwordHash,
        roleId: superAdmin.id,
      },
    });
  }, { maxWait: 10_000, timeout: 60_000 });

  console.log("Initial setup completed. No sample stores or financial records were created.");
}

main()
  .catch((error: unknown) => {
    console.error("Initial setup failed:", error instanceof Error ? error.message : "Unknown error");
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
