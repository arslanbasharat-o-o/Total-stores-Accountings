import { prisma } from "@/lib/db";
import { ROLE_DEFAULT_PERMISSIONS, ROLE_KEYS, type RoleKey } from "@/lib/constants";
import type { AuthUser } from "@/lib/auth/access";

/** Truncate every application table and reset sequences. */
export async function resetDb(): Promise<void> {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  `;
  if (tables.length === 0) return;
  const list = tables.map((t) => `"public"."${t.tablename}"`).join(", ");
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}

interface AuthFixture {
  id: string;
  auth: AuthUser;
}

function buildAuthUser(input: {
  id: string;
  email: string;
  name: string;
  roleKey: RoleKey;
  storeIds?: string[];
  companyIds?: string[];
}): AuthUser {
  return {
    id: input.id,
    email: input.email,
    name: input.name,
    roleKey: input.roleKey,
    roleName: input.roleKey,
    permissions: ROLE_DEFAULT_PERMISSIONS[input.roleKey],
    storeIds: input.storeIds ?? [],
    companyIds: input.companyIds ?? [],
    mustChangePassword: false,
    twoFactorEnabled: false,
  };
}

async function createUser(input: {
  email: string;
  name: string;
  roleKey: RoleKey;
  roleId: string;
  storeIds?: string[];
  companyIds?: string[];
}): Promise<AuthFixture> {
  const user = await prisma.user.create({
    data: {
      email: input.email,
      name: input.name,
      passwordHash: "not-used-in-tests",
      roleId: input.roleId,
      mustChangePassword: false,
      storeAssignments: input.storeIds?.length
        ? { create: input.storeIds.map((storeId) => ({ storeId })) }
        : undefined,
    },
  });
  return {
    id: user.id,
    auth: buildAuthUser({
      id: user.id,
      email: user.email,
      name: user.name,
      roleKey: input.roleKey,
      storeIds: input.storeIds ?? [],
      companyIds: input.companyIds ?? [],
    }),
  };
}

export interface BaseFixture {
  companyId: string;
  storeA: { id: string; code: string; name: string };
  storeB: { id: string; code: string; name: string };
  categories: Record<"RENT" | "SALARIES" | "ELECTRICITY" | "OTHER", string>;
  vendorId: string;
  bankAccountId: string;
  users: {
    admin: AuthFixture;
    finance: AuthFixture;
    accountant: AuthFixture;
    storeManager: AuthFixture;
  };
}

/** Create the minimal master data needed by most scenarios. */
export async function seedBase(): Promise<BaseFixture> {
  const company = await prisma.company.create({
    data: { code: "TESTCO", currency: "USD", timezone: "America/Chicago" },
  });

  const storeA = await prisma.store.create({
    data: { companyId: company.id, code: "STORE-001", name: "Downtown", status: "ACTIVE" },
  });
  const storeB = await prisma.store.create({
    data: { companyId: company.id, code: "STORE-002", name: "Airport", status: "ACTIVE" },
  });

  const [rent, salaries, electricity, other] = await Promise.all([
    prisma.expenseCategory.create({ data: { code: "RENT", name: "Rent", sortOrder: 1 } }),
    prisma.expenseCategory.create({ data: { code: "SALARIES", name: "Salaries", sortOrder: 2 } }),
    prisma.expenseCategory.create({ data: { code: "ELECTRICITY", name: "Electricity", sortOrder: 3 } }),
    prisma.expenseCategory.create({ data: { code: "OTHER", name: "Other Expenses", sortOrder: 9 } }),
  ]);

  const vendor = await prisma.vendor.create({
    data: {
      companyId: company.id,
      code: "ACME",
      name: "ACME Property",
      accountNumber: "778899",
      preferredPaymentMethod: "ACH",
    },
  });

  const bankAccount = await prisma.bankAccount.create({
    data: {
      companyId: company.id,
      institution: "First Test Bank",
      nickname: "Operating",
      type: "CHECKING",
      maskedNumber: "••••4242",
      last4: "4242",
      openingBalanceCents: 1_000_000,
    },
  });

  const roleKeys: RoleKey[] = [
    ROLE_KEYS.SUPER_ADMIN,
    ROLE_KEYS.FINANCE_MANAGER,
    ROLE_KEYS.ACCOUNTANT,
    ROLE_KEYS.STORE_MANAGER,
  ];
  // Create roles sequentially: concurrent `connectOrCreate` on the shared
  // Permission rows races on the unique key under PostgreSQL.
  const roleRows = [];
  for (const key of roleKeys) {
    roleRows.push(
      await prisma.role.create({
        data: {
          key,
          name: key,
          permissions: {
            create: ROLE_DEFAULT_PERMISSIONS[key].map((permissionKey) => ({
              permission: {
                connectOrCreate: {
                  where: { key: permissionKey },
                  create: {
                    key: permissionKey,
                    group: permissionKey.split(".")[0] ?? "general",
                    description: permissionKey,
                  },
                },
              },
            })),
          },
        },
      }),
    );
  }
  const roleByKey = new Map(roleRows.map((role) => [role.key, role]));

  const admin = await createUser({
    email: "admin@test.local",
    name: "Test Admin",
    roleKey: ROLE_KEYS.SUPER_ADMIN,
    roleId: roleByKey.get(ROLE_KEYS.SUPER_ADMIN)!.id,
    companyIds: [company.id],
  });
  const finance = await createUser({
    email: "finance@test.local",
    name: "Finance Manager",
    roleKey: ROLE_KEYS.FINANCE_MANAGER,
    roleId: roleByKey.get(ROLE_KEYS.FINANCE_MANAGER)!.id,
    companyIds: [company.id],
  });
  const accountant = await createUser({
    email: "accountant@test.local",
    name: "Accountant",
    roleKey: ROLE_KEYS.ACCOUNTANT,
    roleId: roleByKey.get(ROLE_KEYS.ACCOUNTANT)!.id,
    companyIds: [company.id],
  });
  const storeManager = await createUser({
    email: "manager@test.local",
    name: "Store Manager",
    roleKey: ROLE_KEYS.STORE_MANAGER,
    roleId: roleByKey.get(ROLE_KEYS.STORE_MANAGER)!.id,
    storeIds: [storeA.id],
    companyIds: [company.id],
  });

  return {
    companyId: company.id,
    storeA: { id: storeA.id, code: storeA.code, name: storeA.name },
    storeB: { id: storeB.id, code: storeB.code, name: storeB.name },
    categories: {
      RENT: rent.id,
      SALARIES: salaries.id,
      ELECTRICITY: electricity.id,
      OTHER: other.id,
    },
    vendorId: vendor.id,
    bankAccountId: bankAccount.id,
    users: { admin, finance, accountant, storeManager },
  };
}
