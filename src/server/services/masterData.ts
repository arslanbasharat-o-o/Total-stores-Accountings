import { randomBytes } from "crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { writeAudit } from "@/lib/audit";
import { canAccessStore, canViewColumn, hasPermission, type AuthUser } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { parseDateOnly, toDateInput } from "@/lib/dates";
import { assertBankAccountAccess, assertCompanyAccess, assertStoreAccess } from "@/server/access";
import { MAX_AMOUNT_CENTS } from "@/lib/money";
import { isUSState, normalizeUSState, stateNamesForFilter } from "@/lib/us-states";
import { parseStoreAddress, verifyStoreAddressFields } from "@/lib/address";
import { classifyAndVerifyStoreAddressesWithAI } from "@/server/ai/address";
import { decryptPrivateField, encryptPrivateField } from "@/server/security/private-fields";
import {
  hasStoreBusinessDetails,
  normalizeStoreBusinessDetails,
  registerStoreOperatingAccount,
  saveStoreBusinessDetails,
  syncOpenRentWithStoreRent,
} from "@/server/services/store-business-profile";

function actor(auth: AuthUser, permission: string) {
  if (!hasPermission(auth, permission)) {
    throw new ApiError(403, "You do not have permission to perform this action", "forbidden");
  }
}

async function assertUniqueActiveRentTemplate(
  tx: Prisma.TransactionClient,
  input: { isRent: boolean; storeId: string; categoryId: string; excludeTemplateId?: string },
) {
  if (!input.isRent) return;
  const lockKey = `rent-template:${input.storeId}:${input.categoryId}`;
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})) IS NOT NULL AS locked`;
  const duplicate = await tx.recurringExpenseTemplate.findFirst({
    where: {
      storeId: input.storeId,
      categoryId: input.categoryId,
      active: true,
      ...(input.excludeTemplateId ? { id: { not: input.excludeTemplateId } } : {}),
    },
    select: { id: true },
  });
  if (duplicate) throw new ApiError(409, "This store already has an active recurring rent bill", "duplicate_rent_template");
}

function optionalText(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const str = String(value).trim();
  return str === "" ? null : str;
}

function requireText(value: unknown, label: string): string {
  const str = optionalText(value);
  if (!str) throw new ApiError(400, `${label} is required`, "invalid");
  return str;
}

function employeeNameParts(input: Record<string, unknown>, previous?: { firstName: string; lastName: string; name: string }) {
  const firstInput = input.firstName === undefined ? previous?.firstName : optionalText(input.firstName);
  const lastInput = input.lastName === undefined ? previous?.lastName : optionalText(input.lastName);
  const hasExplicitNameParts = input.firstName !== undefined || input.lastName !== undefined;
  if (hasExplicitNameParts || (previous && input.name === undefined && optionalText(firstInput))) {
    const firstName = requireText(firstInput, "First name");
    if (!previous && Object.hasOwn(input, "firstName") && !lastInput) throw new ApiError(400, "Last name is required", "invalid");
    const lastName = optionalText(lastInput) ?? "";
    if (firstName.length > 80 || lastName.length > 100) throw new ApiError(400, "Employee name is too long", "invalid");
    return { firstName, lastName, name: `${firstName} ${lastName}`.trim() };
  }

  const fullName = requireText(input.name ?? previous?.name, "Employee name");
  const [firstName, ...rest] = fullName.split(/\s+/);
  if (firstName.length > 80 || rest.join(" ").length > 100) throw new ApiError(400, "Employee name is too long", "invalid");
  return { firstName, lastName: rest.join(" "), name: fullName };
}

function optionalInt(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw new ApiError(400, "A whole-number value is required", "invalid_number");
  return n;
}

function enumValue<T extends string>(value: unknown, allowed: readonly T[], fallback: T, label: string): T {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value !== "string" || !allowed.includes(value as T)) throw new ApiError(400, `${label} is invalid`, "invalid_enum");
  return value as T;
}

function optionalEnum<T extends string>(value: unknown, allowed: readonly T[], label: string): T | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !allowed.includes(value as T)) throw new ApiError(400, `${label} is invalid`, "invalid_enum");
  return value as T;
}

function strictBoolean(value: unknown, fallback: boolean, label: string): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") throw new ApiError(400, `${label} must be a boolean`, "invalid");
  return value;
}

function internalCode(prefix: "EMP" | "ST") {
  return `${prefix}-${randomBytes(8).toString("hex").toUpperCase()}`;
}

function normalizeSsn(value: unknown): string | null {
  const raw = optionalText(value);
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length !== 9) throw new ApiError(400, "SSN must contain 9 digits", "invalid_ssn");
  return digits;
}

function normalizeBankAccount(value: unknown): string | null {
  const raw = optionalText(value);
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 4 || digits.length > 34) throw new ApiError(400, "Bank account number is invalid", "invalid_bank_account");
  return digits;
}

function normalizeRoutingNumber(value: unknown): string | null {
  const raw = optionalText(value);
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length !== 9) throw new ApiError(400, "Bank routing number must contain 9 digits", "invalid_routing_number");
  return digits;
}

export type StoredPrivateEmployeeFields = {
  employeeNumber: string;
  ssnEncrypted: string | null;
  dateOfBirthEncrypted: string | null;
  bankAccountEncrypted: string | null;
  bankRoutingEncrypted: string | null;
  driverLicenseEncrypted: string | null;
  zelleDetailsEncrypted: string | null;
  bankAccountLast4: string | null;
};

function optionalPrivateText(value: unknown, label: string, maxLength: number) {
  const result = optionalText(value);
  if (result && result.length > maxLength) throw new ApiError(400, `${label} is too long`, "invalid");
  return result;
}

function normalizeDateOfBirth(value: unknown): string | null {
  if (!optionalText(value)) return null;
  const parsed = parseDateOnly(String(value));
  if (parsed > new Date()) throw new ApiError(400, "Date of birth must be in the past", "invalid_date");
  return parsed.toISOString().slice(0, 10);
}

export function privateEmployeeFields(employeeNumber: string, input: Record<string, unknown>, before?: StoredPrivateEmployeeFields) {
  const update = (field: string) => !before || Object.hasOwn(input, field);
  const ssn = update("ssn") ? normalizeSsn(input.ssn) : null;
  const birth = update("dateOfBirth") ? normalizeDateOfBirth(input.dateOfBirth) : null;
  const account = update("bankAccount") ? normalizeBankAccount(input.bankAccount) : null;
  const routing = update("bankRouting") ? normalizeRoutingNumber(input.bankRouting) : null;
  const driverLicense = update("driverLicenseNumber") ? optionalPrivateText(input.driverLicenseNumber, "Driver’s license number", 80) : null;
  const zelleDetails = update("zelleDetails") ? optionalPrivateText(input.zelleDetails, "Zelle details", 200) : null;
  return {
    ssnEncrypted: update("ssn") ? encryptPrivateField(ssn, "employee:" + employeeNumber + ":ssn") : before?.ssnEncrypted ?? null,
    dateOfBirthEncrypted: update("dateOfBirth") ? encryptPrivateField(birth, "employee:" + employeeNumber + ":date-of-birth") : before?.dateOfBirthEncrypted ?? null,
    bankAccountEncrypted: update("bankAccount") ? encryptPrivateField(account, "employee:" + employeeNumber + ":bank-account") : before?.bankAccountEncrypted ?? null,
    bankRoutingEncrypted: update("bankRouting") ? encryptPrivateField(routing, "employee:" + employeeNumber + ":bank-routing") : before?.bankRoutingEncrypted ?? null,
    driverLicenseEncrypted: update("driverLicenseNumber") ? encryptPrivateField(driverLicense, "employee:" + employeeNumber + ":driver-license") : before?.driverLicenseEncrypted ?? null,
    zelleDetailsEncrypted: update("zelleDetails") ? encryptPrivateField(zelleDetails, "employee:" + employeeNumber + ":zelle-details") : before?.zelleDetailsEncrypted ?? null,
    bankAccountLast4: update("bankAccount")
      ? account ? account.slice(-4) : before ? (Object.hasOwn(input, "bankAccountLast4") ? optionalText(input.bankAccountLast4) : null) : optionalText(input.bankAccountLast4)
      : Object.hasOwn(input, "bankAccountLast4") ? optionalText(input.bankAccountLast4) : before?.bankAccountLast4 ?? null,
  };
}

function hasPrivateEmployeeInput(input: Record<string, unknown>) {
  return ["ssn", "dateOfBirth", "bankAccount", "bankRouting", "driverLicenseNumber", "zelleDetails"].some((field) => Object.hasOwn(input, field));
}

export function safeEmployeeAudit<T extends {
  ssnEncrypted?: string | null;
  dateOfBirthEncrypted?: string | null;
  bankAccountEncrypted?: string | null;
  bankRoutingEncrypted?: string | null;
  driverLicenseEncrypted?: string | null;
  zelleDetailsEncrypted?: string | null;
}>(employee: T) {
  const {
    ssnEncrypted,
    dateOfBirthEncrypted,
    bankAccountEncrypted,
    bankRoutingEncrypted,
    driverLicenseEncrypted,
    zelleDetailsEncrypted,
    ...safe
  } = employee;
  return {
    ...safe,
    privateFields: {
      ssn: Boolean(ssnEncrypted),
      dateOfBirth: Boolean(dateOfBirthEncrypted),
      bankAccount: Boolean(bankAccountEncrypted),
      bankRouting: Boolean(bankRoutingEncrypted),
      driverLicenseNumber: Boolean(driverLicenseEncrypted),
      zelleDetails: Boolean(zelleDetailsEncrypted),
    },
  };
}

// Stores

function buildStoreAddressRepairData<T extends {
  name: string;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
}>(store: T) {
  const parsed = parseStoreAddress(store);
  const nextName = parsed.name || store.name;
  const nextLine1 = parsed.addressLine1 || null;
  const nextLine2 = parsed.addressLine2 || null;
  const nextCity = parsed.city || null;
  const nextState = parsed.state && isUSState(parsed.state) ? parsed.state : store.state;
  const nextPostal = parsed.postalCode || null;

  const changed =
    nextName !== store.name ||
    nextLine1 !== store.addressLine1 ||
    nextLine2 !== store.addressLine2 ||
    nextCity !== store.city ||
    nextState !== store.state ||
    nextPostal !== store.postalCode;

  if (!changed) return null;
  return {
    name: nextName,
    addressLine1: nextLine1,
    addressLine2: nextLine2,
    city: nextCity,
    state: nextState,
    postalCode: nextPostal,
  };
}

export async function listStores(user: AuthUser, companyId: string) {
  assertCompanyAccess(user, companyId);
  const scope = user.roleKey === "STORE_MANAGER" ? { id: { in: user.storeIds.length ? user.storeIds : ["__none__"] } } : user.storeIds.length ? { id: { in: user.storeIds } } : {};
  const stores = await prisma.store.findMany({
    where: { companyId, ...(scope.id ? { id: scope.id } : {}) },
    include: {
      _count: { select: { employees: true, payables: true, recurring: true } },
      manager: { select: { id: true, name: true, email: true } },
    },
    orderBy: { code: "asc" },
  });

  // Automatically repair existing unsplit or duplicate comma-packed addresses on read.
  const normalizedStores = await Promise.all(stores.map(async (store) => {
    const patch = buildStoreAddressRepairData(store);
    if (!patch) return store;
    const repaired = await prisma.store.update({
      where: { id: store.id },
      data: patch,
      include: {
        _count: { select: { employees: true, payables: true, recurring: true } },
        manager: { select: { id: true, name: true, email: true } },
      },
    }).catch(() => null);
    return repaired ?? { ...store, ...patch };
  }));

  const storeIds = normalizedStores.map((store) => store.id);
  const activeEmployees = storeIds.length
    ? await prisma.employee.findMany({
        where: {
          status: "ACTIVE",
          OR: [
            { storeId: { in: storeIds } },
            { storeAssignments: { some: { effectiveTo: null, storeId: { in: storeIds } } } },
          ],
        },
        select: {
          id: true,
          name: true,
          storeId: true,
          store: { select: { id: true, name: true } },
          storeAssignments: {
            include: { store: { select: { id: true, name: true } } },
            orderBy: { effectiveFrom: "desc" },
          },
        },
        orderBy: { name: "asc" },
      })
    : [];

  type StoreEmployeeSummary = {
    id: string;
    name: string;
    storeCount: number;
    currentStores: { id: string; name: string; effectiveFrom: Date }[];
    history: { storeId: string; storeName: string; effectiveFrom: Date; effectiveTo: Date | null }[];
  };
  const employeesByStoreId = new Map<string, StoreEmployeeSummary[]>();
  for (const emp of activeEmployees) {
    const currentById = new Map<string, { id: string; name: string; effectiveFrom: Date }>();
    if (emp.store) {
      currentById.set(emp.store.id, { id: emp.store.id, name: emp.store.name, effectiveFrom: new Date(0) });
    }
    for (const assignment of emp.storeAssignments) {
      if (!assignment.effectiveTo) {
        currentById.set(assignment.storeId, {
          id: assignment.store.id,
          name: assignment.store.name,
          effectiveFrom: assignment.effectiveFrom,
        });
      }
    }
    const currentStores = [...currentById.values()];
    const history = emp.storeAssignments.map((assignment) => ({
      storeId: assignment.storeId,
      storeName: assignment.store.name,
      effectiveFrom: assignment.effectiveFrom,
      effectiveTo: assignment.effectiveTo,
    }));
    const summary: StoreEmployeeSummary = {
      id: emp.id,
      name: emp.name,
      storeCount: currentStores.length,
      currentStores,
      history,
    };
    for (const s of currentStores) {
      const list = employeesByStoreId.get(s.id) ?? [];
      list.push(summary);
      employeesByStoreId.set(s.id, list);
    }
  }

  return normalizedStores.map((store) => {
    const { code, ...publicStore } = store;
    void code;
    const activeAtStore = employeesByStoreId.get(store.id) ?? [];
    return {
      ...publicStore,
      _count: {
        ...publicStore._count,
        employees: Math.max(publicStore._count.employees, activeAtStore.length),
      },
      activeEmployees: activeAtStore,
    };
  });
}

export async function verifyCompanyStoreAddresses(auth: AuthUser, companyId: string) {
  actor(auth, PERMISSIONS.STORE_MANAGE);
  assertCompanyAccess(auth, companyId);
  const scope = auth.storeIds.length ? { id: { in: auth.storeIds } } : {};
  const stores = await prisma.store.findMany({
    where: { companyId, ...(scope.id ? { id: scope.id } : {}) },
    orderBy: { code: "asc" },
  });
  const classified = await classifyAndVerifyStoreAddressesWithAI(stores);

  let updated = 0;
  let verifiedCount = 0;
  const needsReview: { id: string; name: string; issues: string[] }[] = [];

  for (let index = 0; index < stores.length; index += 1) {
    const store = stores[index];
    const next = classified[index];
    const nextState = next.state && isUSState(next.state) ? next.state : store.state;
    const patch = {
      name: next.name || store.name,
      addressLine1: next.addressLine1 || store.addressLine1,
      addressLine2: next.addressLine2 || store.addressLine2,
      city: next.city || store.city,
      state: nextState,
      postalCode: next.postalCode || store.postalCode,
    };
    const changed =
      patch.name !== store.name ||
      patch.addressLine1 !== store.addressLine1 ||
      patch.addressLine2 !== store.addressLine2 ||
      patch.city !== store.city ||
      patch.state !== store.state ||
      patch.postalCode !== store.postalCode;

    if (changed) {
      await prisma.store.update({ where: { id: store.id }, data: patch });
      updated += 1;
    }

    const verification = verifyStoreAddressFields(patch);
    if (verification.verified) {
      verifiedCount += 1;
    } else {
      needsReview.push({ id: store.id, name: patch.name, issues: verification.issues });
    }
  }

  await writeAudit({
    userId: auth.id,
    userEmail: auth.email,
    action: "STORE_ADDRESSES_VERIFIED",
    entityType: "Company",
    entityId: companyId,
    after: { total: stores.length, updated, verifiedCount, needsReviewCount: needsReview.length },
  });

  return {
    total: stores.length,
    updated,
    verifiedCount,
    needsReview,
  };
}

export async function createStore(
  auth: AuthUser,
  input: Record<string, unknown>,
  options?: { registerOperatingAccount?: boolean; transaction?: Prisma.TransactionClient },
) {
  actor(auth, PERMISSIONS.STORE_MANAGE);
  const companyId = requireText(input.companyId, "Company");
  assertCompanyAccess(auth, companyId);
  const db = options?.transaction ?? prisma;
  const company = await db.company.findUnique({ where: { id: companyId }, select: { currency: true } });
  if (!company) throw new ApiError(404, "Company not found", "not_found");
  const code = (optionalText(input.code) ?? internalCode("ST")).toUpperCase();
  const openingDate = input.openingDate ? parseDateOnly(String(input.openingDate)) : null;
  const status = enumValue(input.status, ["ACTIVE", "INACTIVE", "CLOSED"] as const, "ACTIVE", "Store status");
  const closingDate = status === "CLOSED"
    ? input.closingDate ? parseDateOnly(String(input.closingDate)) : parseDateOnly(toDateInput(new Date()))
    : null;
  if (openingDate && closingDate && closingDate < openingDate) throw new ApiError(400, "Closing date cannot be before opening date", "invalid_date");
  const explicitState = normalizeUSState(optionalText(input.state) ?? "") || null;
  if (explicitState && !isUSState(explicitState)) throw new ApiError(400, "Choose a valid U.S. state", "invalid_state");
  const rawName = requireText(input.name, "Store name");
  const parsed = parseStoreAddress({
    name: rawName,
    addressLine1: optionalText(input.addressLine1),
    addressLine2: optionalText(input.addressLine2),
    city: optionalText(input.city),
    state: explicitState,
    postalCode: optionalText(input.postalCode),
    country: optionalText(input.country),
  });
  const state = (parsed.state && isUSState(parsed.state) ? parsed.state : explicitState) || null;
  if (state && !isUSState(state)) throw new ApiError(400, "Choose a valid U.S. state", "invalid_state");
  const save = async (tx: Prisma.TransactionClient) => {
    const created = await tx.store.create({
      data: {
      companyId,
      code,
      name: parsed.name || rawName,
      storeNumber: optionalText(input.storeNumber),
      addressLine1: parsed.addressLine1 || null,
      addressLine2: parsed.addressLine2 || null,
      city: parsed.city || null,
      state,
      postalCode: parsed.postalCode || null,
      country: parsed.country || null,
      phone: optionalText(input.phone),
      email: optionalText(input.email),
      managerId: optionalText(input.managerId),
      managerName: optionalText(input.managerName),
      openingDate,
      closingDate,
      status: status as never,
      currency: input.currency ? requireText(input.currency, "Currency").toUpperCase() : company.currency,
      notes: optionalText(input.notes),
      },
    });
    if (input.businessDetails !== undefined) {
      actor(auth, PERMISSIONS.STORE_DETAILS_MANAGE);
      const details = normalizeStoreBusinessDetails(input.businessDetails);
      if (hasStoreBusinessDetails(details)) await saveStoreBusinessDetails(tx, created.id, details);
      if (options?.registerOperatingAccount) await registerStoreOperatingAccount(tx, auth, created, details);
    }
    await writeAudit({
      userId: auth.id,
      userEmail: auth.email,
      action: "STORE_CREATED",
      entityType: "Store",
      entityId: created.id,
      after: created,
    }, tx);
    return created;
  };
  const store = options?.transaction ? await save(options.transaction) : await prisma.$transaction(save);
  return { id: store.id, name: store.name };
}

export async function updateStore(auth: AuthUser, storeId: string, input: Record<string, unknown>, options?: { registerOperatingAccount?: boolean }) {
  actor(auth, PERMISSIONS.STORE_MANAGE);
  const before = await prisma.store.findUnique({ where: { id: storeId } });
  if (!before) throw new ApiError(404, "Store not found", "not_found");
  assertCompanyAccess(auth, before.companyId);
  assertStoreAccess(auth, storeId);
  const explicitState = input.state === undefined ? before.state : (normalizeUSState(optionalText(input.state) ?? "") || null);
  if (explicitState && !isUSState(explicitState)) throw new ApiError(400, "Choose a valid U.S. state", "invalid_state");
  const parsed = parseStoreAddress({
    name: input.name ? requireText(input.name, "Store name") : before.name,
    addressLine1: input.addressLine1 === undefined ? before.addressLine1 : optionalText(input.addressLine1),
    addressLine2: input.addressLine2 === undefined ? before.addressLine2 : optionalText(input.addressLine2),
    city: input.city === undefined ? before.city : optionalText(input.city),
    state: explicitState,
    postalCode: input.postalCode === undefined ? before.postalCode : optionalText(input.postalCode),
    country: input.country === undefined ? before.country : optionalText(input.country),
  });
  const state = (parsed.state && isUSState(parsed.state) ? parsed.state : explicitState) || null;
  if (state && !isUSState(state)) throw new ApiError(400, "Choose a valid U.S. state", "invalid_state");
  const openingDate = input.openingDate === undefined ? before.openingDate : input.openingDate ? parseDateOnly(String(input.openingDate)) : null;
  const status = enumValue(input.status, ["ACTIVE", "INACTIVE", "CLOSED"] as const, before.status, "Store status");
  const closingDate = input.closingDate !== undefined
    ? input.closingDate ? parseDateOnly(String(input.closingDate)) : null
    : status === "CLOSED"
      ? before.closingDate ?? parseDateOnly(toDateInput(new Date()))
      : null;
  if (openingDate && closingDate && closingDate < openingDate) throw new ApiError(400, "Closing date cannot be before opening date", "invalid_date");
  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.store.update({
      where: { id: storeId },
      data: {
      name: parsed.name || before.name,
      storeNumber: input.storeNumber === undefined ? before.storeNumber : optionalText(input.storeNumber),
      addressLine1: input.addressLine1 === undefined && !parsed.addressLine1 ? before.addressLine1 : parsed.addressLine1 || null,
      addressLine2: input.addressLine2 === undefined && !parsed.addressLine2 ? before.addressLine2 : parsed.addressLine2 || null,
      city: input.city === undefined && !parsed.city ? before.city : parsed.city || null,
      state,
      postalCode: input.postalCode === undefined && !parsed.postalCode ? before.postalCode : parsed.postalCode || null,
      country: input.country === undefined ? before.country : optionalText(input.country),
      phone: input.phone === undefined ? before.phone : optionalText(input.phone),
      email: input.email === undefined ? before.email : optionalText(input.email),
      managerId: input.managerId === undefined ? before.managerId : optionalText(input.managerId),
      managerName: input.managerName === undefined ? before.managerName : optionalText(input.managerName),
      openingDate,
      closingDate,
      status: status as never,
      currency: input.currency ? requireText(input.currency, "Currency").toUpperCase() : before.currency,
      notes: input.notes === undefined ? before.notes : optionalText(input.notes),
      },
    });
    if (input.businessDetails !== undefined) {
      actor(auth, PERMISSIONS.STORE_DETAILS_MANAGE);
      const details = normalizeStoreBusinessDetails(input.businessDetails);
      const saved = await saveStoreBusinessDetails(tx, storeId, details);
      await syncOpenRentWithStoreRent(tx, auth, storeId, saved.rentAmountCents);
      if (options?.registerOperatingAccount) await registerStoreOperatingAccount(tx, auth, result, details);
    }
    await writeAudit({ userId: auth.id, userEmail: auth.email, action: "STORE_UPDATED", entityType: "Store", entityId: storeId, before, after: result }, tx);
    return result;
  });
  return { id: updated.id, name: updated.name };
}

// Employees

export async function listEmployees(user: AuthUser, filters: { companyId: string; storeId?: string; state?: string; search?: string; status?: string }) {
  assertCompanyAccess(user, filters.companyId);
  if (filters.storeId && !canAccessStore(user, filters.storeId)) {
    throw new ApiError(403, "You do not have access to this store", "store_forbidden");
  }
  const storeScope =
    user.roleKey === "STORE_MANAGER"
      ? { in: user.storeIds.length ? user.storeIds : ["__none__"] }
      : filters.storeId
        ? filters.storeId
        : user.storeIds.length
          ? { in: user.storeIds }
          : undefined;
  const and: Prisma.EmployeeWhereInput[] = [
    {
      OR: [
        { companyId: filters.companyId },
        { store: { companyId: filters.companyId } },
        { storeAssignments: { some: { store: { companyId: filters.companyId } } } },
      ],
    },
  ];
  if (storeScope) {
    and.push({
      OR: [
        { storeId: storeScope },
        { storeAssignments: { some: { storeId: storeScope } } },
      ],
    });
  }
  if (filters.state) {
    const states = stateNamesForFilter(filters.state);
    and.push({
      OR: [
        { state: { in: states } },
        { store: { state: { in: states } } },
        { storeAssignments: { some: { store: { state: { in: states } } } } },
      ],
    });
  }
  if (filters.status) and.push({ status: filters.status as never });
  if (filters.search) {
    and.push({
      OR: [
        { name: { contains: filters.search, mode: "insensitive" } },
        { employeeNumber: { contains: filters.search, mode: "insensitive" } },
      ],
    });
  }
  const employees = await prisma.employee.findMany({
    where: { AND: and },
    include: {
      store: { select: { id: true, name: true, state: true } },
      bankVerification: { select: { status: true, sentAmountCents: true, submittedAmountCents: true, initiatedAt: true, verifiedAt: true } },
      documents: { select: { id: true, type: true, fileName: true, mimeType: true, sizeBytes: true, createdAt: true } },
      storeAssignments: {
        include: { store: { select: { id: true, name: true, state: true } } },
        orderBy: { effectiveFrom: "desc" },
      },
    },
    orderBy: [{ status: "asc" }, { name: "asc" }],
  });
  const canViewSensitive = hasPermission(user, PERMISSIONS.EMPLOYEE_SENSITIVE_MANAGE);
  const canViewPayCol = canViewColumn(user, "employees", "Rate / salary");
  const canViewBankCol = canViewColumn(user, "employees", "Bank");
  const canViewAccountCol = canViewColumn(user, "employees", "Account");
  const canViewDocsCol = canViewColumn(user, "employees", "Documents");
  const canViewEmailCol = canViewColumn(user, "employees", "Email");
  const canViewPhoneCol = canViewColumn(user, "employees", "Phone");
  return employees.map((employee) => {
    const {
      employeeNumber,
      ssnEncrypted,
      dateOfBirthEncrypted,
      bankAccountEncrypted,
      bankRoutingEncrypted,
      driverLicenseEncrypted,
      zelleDetailsEncrypted,
      bankVerification,
      documents,
      storeAssignments,
      ...publicEmployee
    } = employee;
    void employeeNumber;
    const activeById = new Map<string, { id: string; name: string; state: string | null }>();
    if (employee.store) activeById.set(employee.store.id, employee.store);
    for (const assignment of storeAssignments) {
      if (!assignment.effectiveTo) activeById.set(assignment.store.id, assignment.store);
    }
    const storeHistory = storeAssignments.map((assignment) => ({
      id: assignment.id,
      storeId: assignment.storeId,
      storeName: assignment.store.name,
      storeState: assignment.store.state,
      effectiveFrom: assignment.effectiveFrom,
      effectiveTo: assignment.effectiveTo,
      isCurrent: assignment.effectiveTo === null,
    }));
    const maskedEmployee = {
      ...publicEmployee,
      ...(canViewEmailCol ? {} : { email: null }),
      ...(canViewPhoneCol ? {} : { phone: null }),
      ...(canViewPayCol ? {} : { fixedSalaryCents: null, hourlyRateCents: null }),
      ...(canViewBankCol ? {} : { bankName: null }),
      ...(canViewAccountCol ? {} : { bankAccountLast4: null, payrollRef: null }),
    };
    return {
      ...maskedEmployee,
      assignedStores: [...activeById.values()],
      storeHistory,
      ...(canViewSensitive ? {
        ssn: decryptPrivateField(ssnEncrypted, "employee:" + employeeNumber + ":ssn"),
        dateOfBirth: decryptPrivateField(dateOfBirthEncrypted, "employee:" + employeeNumber + ":date-of-birth"),
        bankAccount: canViewAccountCol ? decryptPrivateField(bankAccountEncrypted, "employee:" + employeeNumber + ":bank-account") : null,
        bankRouting: canViewAccountCol ? decryptPrivateField(bankRoutingEncrypted, "employee:" + employeeNumber + ":bank-routing") : null,
        driverLicenseNumber: decryptPrivateField(driverLicenseEncrypted, "employee:" + employeeNumber + ":driver-license"),
        zelleDetails: canViewAccountCol ? decryptPrivateField(zelleDetailsEncrypted, "employee:" + employeeNumber + ":zelle-details") : null,
        bankVerification,
        documents: canViewDocsCol ? documents : [],
      } : {}),
      privateDataPresent: {
        ssn: Boolean(ssnEncrypted),
        dateOfBirth: Boolean(dateOfBirthEncrypted),
        bankAccount: canViewAccountCol && Boolean(bankAccountEncrypted),
        bankRouting: canViewAccountCol && Boolean(bankRoutingEncrypted),
        driverLicenseNumber: Boolean(driverLicenseEncrypted),
        zelleDetails: canViewAccountCol && Boolean(zelleDetailsEncrypted),
      },
    };
  });
}

function optionalStoreIdList(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new ApiError(400, "Assigned stores must be a list", "invalid");
  const ids = value.map((item) => optionalText(item)).filter((item): item is string => Boolean(item));
  return [...new Set(ids)];
}

export async function createEmployee(
  auth: AuthUser,
  input: Record<string, unknown>,
  options?: { transaction?: Prisma.TransactionClient },
) {
  actor(auth, PERMISSIONS.EMPLOYEE_MANAGE);
  const requestedStoreIds = optionalStoreIdList(input.storeIds);
  const rawStoreId = optionalText(input.storeId) ?? null;
  const activeStoreIds = requestedStoreIds !== undefined
    ? requestedStoreIds
    : rawStoreId
      ? [rawStoreId]
      : [];
  const storeId = rawStoreId && activeStoreIds.includes(rawStoreId) ? rawStoreId : activeStoreIds[0] ?? null;
  const db = options?.transaction ?? prisma;
  let companyId = optionalText(input.companyId) ?? null;
  let state = normalizeUSState(optionalText(input.state) ?? "") || optionalText(input.state) || null;
  if (activeStoreIds.length > 0) {
    const stores = await db.store.findMany({ where: { id: { in: activeStoreIds } }, select: { id: true, companyId: true, state: true } });
    if (stores.length !== activeStoreIds.length) throw new ApiError(404, "Store not found", "not_found");
    const companyIds = [...new Set(stores.map((store) => store.companyId))];
    if (companyIds.length > 1) throw new ApiError(400, "Employee stores must belong to one company", "invalid_employee_scope");
    for (const s of stores) {
      assertCompanyAccess(auth, s.companyId);
      assertStoreAccess(auth, s.id);
    }
    companyId = companyIds[0];
    if (!state) state = stores.find((s) => s.id === storeId)?.state ?? stores[0]?.state ?? null;
  } else {
    if (!companyId) throw new ApiError(400, "Choose a company for a state-based employee", "invalid");
    if (!state || !isUSState(state)) throw new ApiError(400, "Choose a valid employee state", "invalid_state");
    assertCompanyAccess(auth, companyId);
  }
  const employmentStartDate = input.employmentStartDate ? parseDateOnly(String(input.employmentStartDate)) : new Date();
  const employmentEndDate = input.employmentEndDate ? parseDateOnly(String(input.employmentEndDate)) : null;
  if (employmentEndDate && employmentEndDate < employmentStartDate) throw new ApiError(400, "Employment end date cannot be before start date", "invalid_date");
  const fixedSalaryCents = optionalInt(input.fixedSalaryCents);
  const hourlyRateCents = optionalInt(input.hourlyRateCents);
  if (fixedSalaryCents !== null && (fixedSalaryCents <= 0 || fixedSalaryCents > MAX_AMOUNT_CENTS)) throw new ApiError(400, "Monthly salary must be a supported positive amount", "invalid_amount");
  if (hourlyRateCents !== null && (hourlyRateCents <= 0 || hourlyRateCents > MAX_AMOUNT_CENTS)) throw new ApiError(400, "Hourly rate must be a supported positive amount", "invalid_amount");
  if (hasPrivateEmployeeInput(input)) actor(auth, PERMISSIONS.EMPLOYEE_SENSITIVE_MANAGE);
  const employeeNumber = optionalText(input.employeeNumber) ?? internalCode("EMP");
  const nameParts = employeeNameParts(input);
  const privateFields = privateEmployeeFields(employeeNumber, input);
  const paymentMethod = optionalEnum(input.paymentMethod, ["CHECK", "ACH", "ZELLE", "CREDIT_CARD", "DEBIT_CARD", "WIRE", "CASH", "ONLINE", "OTHER"] as const, "Payment method");
  const secondaryPaymentMethod = optionalEnum(input.secondaryPaymentMethod, ["CHECK", "ACH", "ZELLE", "CREDIT_CARD", "DEBIT_CARD", "WIRE", "CASH", "ONLINE", "OTHER"] as const, "Secondary payment method");
  if (paymentMethod && secondaryPaymentMethod && paymentMethod === secondaryPaymentMethod) {
    throw new ApiError(400, "Primary and secondary payment methods must be different", "invalid");
  }
  if (!paymentMethod && secondaryPaymentMethod) {
    throw new ApiError(400, "Choose a primary payment method before adding a secondary method", "invalid");
  }
  const save = async (tx: Prisma.TransactionClient) => {
    const created = await tx.employee.create({
      data: {
        employeeNumber,
        ...nameParts,
        companyId,
        state,
        storeId,
        email: optionalText(input.email),
        phone: optionalText(input.phone),
        address: optionalText(input.address),
        employmentStartDate,
        employmentEndDate,
        status: enumValue(input.status, ["ACTIVE", "ON_LEAVE", "TERMINATED"] as const, "ACTIVE", "Employee status") as never,
        salaryType: enumValue(input.salaryType, ["FIXED", "HOURLY"] as const, "FIXED", "Salary type") as never,
        fixedSalaryCents,
        hourlyRateCents,
        paymentMethod: paymentMethod as never,
        secondaryPaymentMethod: secondaryPaymentMethod as never,
        payrollRef: optionalText(input.payrollRef),
        bankName: optionalText(input.bankName),
        ...privateFields,
        notes: optionalText(input.notes),
      },
    });
    for (const assignedStoreId of activeStoreIds) {
      await tx.employeeStoreAssignment.create({
        data: { employeeId: created.id, storeId: assignedStoreId, effectiveFrom: employmentStartDate, allocationPercent: 100 },
      });
    }
    await writeAudit({ userId: auth.id, userEmail: auth.email, action: "EMPLOYEE_CREATED", entityType: "Employee", entityId: created.id, after: safeEmployeeAudit(created) }, tx);
    return created;
  };
  const employee = options?.transaction ? await save(options.transaction) : await prisma.$transaction(save);
  return { id: employee.id, name: employee.name };
}

export async function updateEmployee(auth: AuthUser, employeeId: string, input: Record<string, unknown>) {
  actor(auth, PERMISSIONS.EMPLOYEE_MANAGE);
  const before = await prisma.employee.findUnique({ where: { id: employeeId }, include: { storeAssignments: true } });
  if (!before) throw new ApiError(404, "Employee not found", "not_found");
  if (hasPrivateEmployeeInput(input)) actor(auth, PERMISSIONS.EMPLOYEE_SENSITIVE_MANAGE);
  const linkedStoreIds = [...new Set([before.storeId, ...before.storeAssignments.map((assignment) => assignment.storeId)].filter((id): id is string => Boolean(id)))];
  const linkedStores = linkedStoreIds.length ? await prisma.store.findMany({ where: { id: { in: linkedStoreIds } }, select: { id: true, companyId: true } }) : [];
  if (!linkedStores.length && !before.companyId && auth.roleKey !== "SUPER_ADMIN") throw new ApiError(403, "Unassigned employees can only be managed by a super administrator", "company_forbidden");
  for (const linkedStore of linkedStores) {
    assertCompanyAccess(auth, linkedStore.companyId);
    assertStoreAccess(auth, linkedStore.id);
  }
  if (before.companyId) assertCompanyAccess(auth, before.companyId);
  const employeeCompanyIds = [...new Set(linkedStores.map((store) => store.companyId))];
  if (employeeCompanyIds.length > 1) throw new ApiError(409, "Employee assignments span multiple companies", "invalid_employee_scope");

  const requestedStoreIds = optionalStoreIdList(input.storeIds);
  const currentActiveIds = [...new Set([
    ...(before.storeId ? [before.storeId] : []),
    ...before.storeAssignments.filter((a) => !a.effectiveTo).map((a) => a.storeId),
  ])];
  const explicitStoreId = input.storeId === undefined ? undefined : (optionalText(input.storeId) ?? null);
  const nextActiveStoreIds = requestedStoreIds !== undefined
    ? requestedStoreIds
    : explicitStoreId !== undefined
      ? (explicitStoreId ? [explicitStoreId] : [])
      : currentActiveIds;
  const nextStoreId = requestedStoreIds !== undefined
    ? (explicitStoreId && requestedStoreIds.includes(explicitStoreId) ? explicitStoreId : requestedStoreIds[0] ?? null)
    : explicitStoreId !== undefined
      ? explicitStoreId
      : before.storeId;

  let nextCompanyId = input.companyId === undefined ? before.companyId ?? employeeCompanyIds[0] ?? null : optionalText(input.companyId) ?? null;
  let nextState = input.state === undefined ? before.state : (normalizeUSState(optionalText(input.state) ?? "") || optionalText(input.state) || null);
  if (nextActiveStoreIds.length > 0) {
    const nextStores = await prisma.store.findMany({ where: { id: { in: nextActiveStoreIds } }, select: { id: true, companyId: true, state: true } });
    if (nextStores.length !== nextActiveStoreIds.length) throw new ApiError(404, "Store not found", "not_found");
    for (const nextStore of nextStores) {
      assertCompanyAccess(auth, nextStore.companyId);
      assertStoreAccess(auth, nextStore.id);
      if (employeeCompanyIds[0] && nextStore.companyId !== employeeCompanyIds[0]) throw new ApiError(400, "An employee cannot be moved to another company", "invalid_employee_scope");
    }
    nextCompanyId = nextStores[0].companyId;
    if (!nextState) nextState = nextStores.find((s) => s.id === nextStoreId)?.state ?? nextStores[0]?.state ?? null;
  } else {
    if (!nextCompanyId) throw new ApiError(400, "Choose a company for a state-based employee", "invalid");
    if (!nextState || !isUSState(nextState)) throw new ApiError(400, "Choose a valid employee state", "invalid_state");
  }
  const employmentStartDate = input.employmentStartDate ? parseDateOnly(String(input.employmentStartDate)) : before.employmentStartDate;
  const employmentEndDate = input.employmentEndDate === undefined ? before.employmentEndDate : input.employmentEndDate ? parseDateOnly(String(input.employmentEndDate)) : null;
  if (employmentEndDate && employmentEndDate < employmentStartDate) throw new ApiError(400, "Employment end date cannot be before start date", "invalid_date");
  const nameParts = employeeNameParts(input, before);
  const fixedSalaryCents = input.fixedSalaryCents === undefined ? before.fixedSalaryCents : optionalInt(input.fixedSalaryCents);
  const hourlyRateCents = input.hourlyRateCents === undefined ? before.hourlyRateCents : optionalInt(input.hourlyRateCents);
  if (fixedSalaryCents !== null && (fixedSalaryCents <= 0 || fixedSalaryCents > MAX_AMOUNT_CENTS)) throw new ApiError(400, "Monthly salary must be a supported positive amount", "invalid_amount");
  if (hourlyRateCents !== null && (hourlyRateCents <= 0 || hourlyRateCents > MAX_AMOUNT_CENTS)) throw new ApiError(400, "Hourly rate must be a supported positive amount", "invalid_amount");
  const bankDetailsChanged =
    (Object.hasOwn(input, "bankAccount") && normalizeBankAccount(input.bankAccount) !== decryptPrivateField(before.bankAccountEncrypted, `employee:${before.employeeNumber}:bank-account`)) ||
    (Object.hasOwn(input, "bankRouting") && normalizeRoutingNumber(input.bankRouting) !== decryptPrivateField(before.bankRoutingEncrypted, `employee:${before.employeeNumber}:bank-routing`)) ||
    (Object.hasOwn(input, "bankName") && optionalText(input.bankName) !== before.bankName);
  const storeSelectionProvided = requestedStoreIds !== undefined || explicitStoreId !== undefined;
  const nextPaymentMethod = input.paymentMethod === undefined
    ? before.paymentMethod
    : optionalEnum(input.paymentMethod, ["CHECK", "ACH", "ZELLE", "CREDIT_CARD", "DEBIT_CARD", "WIRE", "CASH", "ONLINE", "OTHER"] as const, "Payment method");
  const nextSecondaryPaymentMethod = input.secondaryPaymentMethod === undefined
    ? before.secondaryPaymentMethod
    : optionalEnum(input.secondaryPaymentMethod, ["CHECK", "ACH", "ZELLE", "CREDIT_CARD", "DEBIT_CARD", "WIRE", "CASH", "ONLINE", "OTHER"] as const, "Secondary payment method");
  if (nextPaymentMethod && nextSecondaryPaymentMethod && nextPaymentMethod === nextSecondaryPaymentMethod) {
    throw new ApiError(400, "Primary and secondary payment methods must be different", "invalid");
  }
  if (!nextPaymentMethod && nextSecondaryPaymentMethod) {
    throw new ApiError(400, "Choose a primary payment method before adding a secondary method", "invalid");
  }
  const updated = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`employee-update:${employeeId}`})) IS NOT NULL AS locked`;
    if (storeSelectionProvided) {
      const effectiveTo = new Date();
      effectiveTo.setHours(0, 0, 0, 0);
      effectiveTo.setMilliseconds(effectiveTo.getMilliseconds() - 1);
      await tx.employeeStoreAssignment.updateMany({
        where: {
          employeeId,
          effectiveTo: null,
          ...(nextActiveStoreIds.length ? { storeId: { notIn: nextActiveStoreIds } } : {}),
        },
        data: { effectiveTo },
      });
      for (const assignedStoreId of nextActiveStoreIds) {
        const assignment = await tx.employeeStoreAssignment.findFirst({
          where: { employeeId, storeId: assignedStoreId, effectiveTo: null },
        });
        if (!assignment) {
          await tx.employeeStoreAssignment.create({
            data: { employeeId, storeId: assignedStoreId, effectiveFrom: new Date(), allocationPercent: 100 },
          });
        }
      }
    }
    const result = await tx.employee.update({
      where: { id: employeeId },
      data: {
        ...nameParts,
        companyId: nextCompanyId,
        state: nextState,
        storeId: nextStoreId,
        email: input.email === undefined ? before.email : optionalText(input.email),
        phone: input.phone === undefined ? before.phone : optionalText(input.phone),
        address: input.address === undefined ? before.address : optionalText(input.address),
        employmentStartDate,
        employmentEndDate,
        status: enumValue(input.status, ["ACTIVE", "ON_LEAVE", "TERMINATED"] as const, before.status, "Employee status") as never,
        salaryType: enumValue(input.salaryType, ["FIXED", "HOURLY"] as const, before.salaryType, "Salary type") as never,
        fixedSalaryCents,
        hourlyRateCents,
        paymentMethod: nextPaymentMethod as never,
        secondaryPaymentMethod: nextSecondaryPaymentMethod as never,
        payrollRef: input.payrollRef === undefined ? before.payrollRef : optionalText(input.payrollRef),
        bankName: input.bankName === undefined ? before.bankName : optionalText(input.bankName),
        ...privateEmployeeFields(before.employeeNumber, input, before),
        notes: input.notes === undefined ? before.notes : optionalText(input.notes),
      },
    });
    if (bankDetailsChanged) {
      await tx.employeeBankVerification.upsert({
        where: { employeeId },
        create: { employeeId, status: "PENDING_DEPOSIT" },
        update: {
          status: "PENDING_DEPOSIT",
          sentAmountCents: null,
          submittedAmountCents: null,
          attemptCount: 0,
          initiatedAt: null,
          verifiedAt: null,
        },
      });
      await tx.employeeBankVerificationLink.updateMany({ where: { employeeId, usedAt: null }, data: { usedAt: new Date() } });
    }
    await writeAudit({ userId: auth.id, userEmail: auth.email, action: "EMPLOYEE_UPDATED", entityType: "Employee", entityId: employeeId, before: safeEmployeeAudit(before), after: safeEmployeeAudit(result) }, tx);
    return result;
  });
  return { id: updated.id, name: updated.name };
}

// Vendors

export async function listVendors(user: AuthUser, filters: { companyId: string; search?: string; activeOnly?: boolean }) {
  assertCompanyAccess(user, filters.companyId);
  return prisma.vendor.findMany({
    where: {
      companyId: filters.companyId,
      ...(filters.activeOnly ? { active: true } : {}),
      ...(filters.search
        ? {
            OR: [
              { name: { contains: filters.search, mode: "insensitive" } },
              { code: { contains: filters.search, mode: "insensitive" } },
              { accountNumber: { contains: filters.search, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    include: { aliases: true, _count: { select: { payables: true, recurring: true } } },
    orderBy: { name: "asc" },
  });
}

// Categories

export async function listCategories(activeOnly = false) {
  return prisma.expenseCategory.findMany({
    where: activeOnly ? { active: true } : undefined,
    orderBy: { sortOrder: "asc" },
    include: { _count: { select: { payables: true, recurring: true } } },
  });
}

function categoryCodeBase(name: string) {
  const normalized = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return normalized.slice(0, 42) || "EXPENSE";
}

export async function createCategory(auth: AuthUser, input: Record<string, unknown>) {
  actor(auth, PERMISSIONS.CATEGORY_MANAGE);
  const name = requireText(input.name, "Category name");
  if (name.length > 80) throw new ApiError(400, "Category name must be 80 characters or fewer", "invalid");

  const duplicate = await prisma.expenseCategory.findFirst({
    where: { name: { equals: name, mode: "insensitive" } },
    select: { id: true },
  });
  if (duplicate) throw new ApiError(409, "An expense category with this name already exists", "duplicate_category");

  const base = categoryCodeBase(name);
  const latest = await prisma.expenseCategory.aggregate({ _max: { sortOrder: true } });
  let code = base;
  let suffix = 2;
  while (await prisma.expenseCategory.findUnique({ where: { code }, select: { id: true } })) {
    code = `${base.slice(0, Math.max(1, 48 - String(suffix).length - 1))}_${suffix}`;
    suffix += 1;
  }

  const category = await prisma.expenseCategory.create({
    data: {
      code,
      name,
      isSystem: false,
      active: true,
      sortOrder: (latest._max.sortOrder ?? 0) + 1,
    },
    include: { _count: { select: { payables: true, recurring: true } } },
  });
  await writeAudit({
    userId: auth.id,
    userEmail: auth.email,
    action: "CATEGORY_CREATED",
    entityType: "ExpenseCategory",
    entityId: category.id,
    after: category,
  });
  return category;
}

// Recurring templates

export async function listRecurring(user: AuthUser, companyId: string, storeId?: string) {
  assertCompanyAccess(user, companyId);
  if (storeId && !canAccessStore(user, storeId)) {
    throw new ApiError(403, "You do not have access to this store", "store_forbidden");
  }
  const storeScope =
    user.roleKey === "STORE_MANAGER"
      ? { in: user.storeIds.length ? user.storeIds : ["__none__"] }
      : storeId
        ? storeId
        : user.storeIds.length
          ? { in: user.storeIds }
          : undefined;
  return prisma.recurringExpenseTemplate.findMany({
    where: { companyId, ...(storeScope ? { storeId: storeScope } : {}) },
    include: {
      store: { select: { id: true, name: true } },
      category: true,
      vendor: true,
      bankAccount: true,
    },
    orderBy: [{ active: "desc" }, { store: { code: "asc" } }, { name: "asc" }],
  });
}

export async function createRecurring(auth: AuthUser, input: Record<string, unknown>) {
  actor(auth, PERMISSIONS.RECURRING_MANAGE);
  const companyId = requireText(input.companyId, "Company");
  const storeId = requireText(input.storeId, "Store");
  const store = await prisma.store.findUnique({ where: { id: storeId }, select: { companyId: true } });
  if (!store || store.companyId !== companyId) throw new ApiError(400, "Store does not belong to this company", "invalid");
  assertCompanyAccess(auth, companyId);
  assertStoreAccess(auth, storeId);
  const vendorId = optionalText(input.vendorId);
  if (vendorId) {
    const vendor = await prisma.vendor.findFirst({ where: { id: vendorId, companyId, active: true }, select: { id: true } });
    if (!vendor) throw new ApiError(400, "Vendor is missing, inactive, or belongs to another company", "invalid_vendor");
  }
  const categoryId = requireText(input.categoryId, "Category");
  const category = await prisma.expenseCategory.findUnique({ where: { id: categoryId }, select: { active: true, code: true } });
  if (!category || !category.active) throw new ApiError(400, "Expense category is missing or inactive", "invalid_category");
  const bankAccountId = optionalText(input.bankAccountId);
  if (bankAccountId) {
    const bankAccount = await prisma.bankAccount.findUnique({ where: { id: bankAccountId }, select: { companyId: true, storeId: true } });
    if (!bankAccount || bankAccount.companyId !== companyId) throw new ApiError(400, "Bank account does not belong to this company", "invalid");
    assertBankAccountAccess(auth, bankAccount);
    if (bankAccount.storeId && bankAccount.storeId !== storeId) throw new ApiError(400, "Bank account is assigned to a different store", "wrong_account");
  }
  const expenseType = enumValue(input.expenseType, ["FIXED", "VARIABLE", "ONE_TIME"] as const, "FIXED", "Expense type");
  const frequency = enumValue(input.frequency, ["MONTHLY", "QUARTERLY", "SEMI_ANNUAL", "ANNUAL", "WEEKLY"] as const, "MONTHLY", "Billing frequency");
  const paymentMethod = optionalEnum(input.paymentMethod, ["CHECK", "ACH", "ZELLE", "CREDIT_CARD", "DEBIT_CARD", "WIRE", "CASH", "ONLINE", "OTHER"] as const, "Payment method");
  const defaultAmountCents = optionalInt(input.defaultAmountCents);
  if (defaultAmountCents !== null && (defaultAmountCents <= 0 || defaultAmountCents > MAX_AMOUNT_CENTS)) throw new ApiError(400, "Default amount must be a supported positive amount", "invalid_amount");
  if (expenseType === "FIXED" && defaultAmountCents === null) throw new ApiError(400, "Fixed expenses need a default amount", "invalid_amount");
  const dueDay = optionalInt(input.dueDay) ?? 10;
  if (dueDay < 1 || dueDay > 31) throw new ApiError(400, "Due day must be between 1 and 31", "invalid_due_day");
  const startDate = input.startDate ? parseDateOnly(String(input.startDate)) : new Date();
  const endDate = input.endDate ? parseDateOnly(String(input.endDate)) : null;
  if (endDate && endDate < startDate) throw new ApiError(400, "End date cannot be before start date", "invalid_date");
  const recurring = await prisma.$transaction(async (tx) => {
    await assertUniqueActiveRentTemplate(tx, { isRent: category.code === "RENT", storeId, categoryId });
    const created = await tx.recurringExpenseTemplate.create({
      data: {
        companyId,
        storeId,
        categoryId,
        vendorId,
        name: requireText(input.name, "Template name"),
        expenseType: expenseType as never,
        defaultAmountCents,
        frequency: frequency as never,
        dueDay,
        startDate,
        endDate,
        paymentMethod: paymentMethod as never,
        bankAccountId,
        accountReference: optionalText(input.accountReference),
        expectedDescription: optionalText(input.expectedDescription),
        notes: optionalText(input.notes),
      },
    });
    await writeAudit({ userId: auth.id, userEmail: auth.email, action: "RECURRING_CREATED", entityType: "RecurringExpenseTemplate", entityId: created.id, after: created }, tx);
    return created;
  });
  return recurring;
}

export async function updateRecurring(auth: AuthUser, templateId: string, input: Record<string, unknown>) {
  actor(auth, PERMISSIONS.RECURRING_MANAGE);
  const before = await prisma.recurringExpenseTemplate.findUnique({ where: { id: templateId } });
  if (!before) throw new ApiError(404, "Recurring template not found", "not_found");
  assertCompanyAccess(auth, before.companyId);
  assertStoreAccess(auth, before.storeId);
  const nextStoreId = input.storeId === undefined ? before.storeId : requireText(input.storeId, "Store");
  if (nextStoreId !== before.storeId) {
    const store = await prisma.store.findUnique({ where: { id: nextStoreId }, select: { companyId: true } });
    if (!store || store.companyId !== before.companyId) throw new ApiError(400, "Store does not belong to this company", "invalid");
    assertStoreAccess(auth, nextStoreId);
  }
  const nextVendorId = input.vendorId === undefined ? before.vendorId : optionalText(input.vendorId);
  if (nextVendorId) {
    const vendor = await prisma.vendor.findFirst({ where: { id: nextVendorId, companyId: before.companyId, active: true }, select: { id: true } });
    if (!vendor) throw new ApiError(400, "Vendor is missing, inactive, or belongs to another company", "invalid_vendor");
  }
  const nextCategoryId = input.categoryId === undefined ? before.categoryId : requireText(input.categoryId, "Category");
  const category = await prisma.expenseCategory.findUnique({ where: { id: nextCategoryId }, select: { active: true, code: true } });
  if (!category || !category.active) throw new ApiError(400, "Expense category is missing or inactive", "invalid_category");
  const nextBankAccountId = input.bankAccountId === undefined ? before.bankAccountId : optionalText(input.bankAccountId);
  if (nextBankAccountId) {
    const bankAccount = await prisma.bankAccount.findUnique({ where: { id: nextBankAccountId }, select: { companyId: true, storeId: true } });
    if (!bankAccount || bankAccount.companyId !== before.companyId) throw new ApiError(400, "Bank account does not belong to this company", "invalid");
    assertBankAccountAccess(auth, bankAccount);
    if (bankAccount.storeId && bankAccount.storeId !== nextStoreId) throw new ApiError(400, "Bank account is assigned to a different store", "wrong_account");
  }
  const expenseType = enumValue(input.expenseType, ["FIXED", "VARIABLE", "ONE_TIME"] as const, before.expenseType, "Expense type");
  const frequency = enumValue(input.frequency, ["MONTHLY", "QUARTERLY", "SEMI_ANNUAL", "ANNUAL", "WEEKLY"] as const, before.frequency, "Billing frequency");
  const paymentMethod = input.paymentMethod === undefined ? before.paymentMethod : optionalEnum(input.paymentMethod, ["CHECK", "ACH", "ZELLE", "CREDIT_CARD", "DEBIT_CARD", "WIRE", "CASH", "ONLINE", "OTHER"] as const, "Payment method");
  const defaultAmountCents = input.defaultAmountCents === undefined ? before.defaultAmountCents : optionalInt(input.defaultAmountCents);
  if (defaultAmountCents !== null && (defaultAmountCents <= 0 || defaultAmountCents > MAX_AMOUNT_CENTS)) throw new ApiError(400, "Default amount must be a supported positive amount", "invalid_amount");
  if (expenseType === "FIXED" && defaultAmountCents === null) throw new ApiError(400, "Fixed expenses need a default amount", "invalid_amount");
  const dueDay = input.dueDay === undefined ? before.dueDay : optionalInt(input.dueDay) ?? before.dueDay;
  if (dueDay < 1 || dueDay > 31) throw new ApiError(400, "Due day must be between 1 and 31", "invalid_due_day");
  const startDate = input.startDate ? parseDateOnly(String(input.startDate)) : before.startDate;
  const endDate = input.endDate === undefined ? before.endDate : input.endDate ? parseDateOnly(String(input.endDate)) : null;
  if (endDate && endDate < startDate) throw new ApiError(400, "End date cannot be before start date", "invalid_date");
  const active = strictBoolean(input.active, before.active, "Active");
  const updated = await prisma.$transaction(async (tx) => {
    if (active) {
      await assertUniqueActiveRentTemplate(tx, {
        isRent: category.code === "RENT",
        storeId: nextStoreId,
        categoryId: nextCategoryId,
        excludeTemplateId: templateId,
      });
    }
    const result = await tx.recurringExpenseTemplate.update({
      where: { id: templateId },
      data: {
      name: input.name ? requireText(input.name, "Template name") : before.name,
      storeId: nextStoreId,
      vendorId: nextVendorId,
      categoryId: nextCategoryId,
      expenseType: expenseType as never,
      defaultAmountCents,
      frequency: frequency as never,
      dueDay,
      startDate,
      endDate,
      paymentMethod: paymentMethod as never,
      bankAccountId: nextBankAccountId,
      accountReference: input.accountReference === undefined ? before.accountReference : optionalText(input.accountReference),
      expectedDescription: input.expectedDescription === undefined ? before.expectedDescription : optionalText(input.expectedDescription),
      notes: input.notes === undefined ? before.notes : optionalText(input.notes),
      active,
      },
    });
    await writeAudit({ userId: auth.id, userEmail: auth.email, action: "RECURRING_UPDATED", entityType: "RecurringExpenseTemplate", entityId: templateId, before, after: result }, tx);
    return result;
  });
  return updated;
}

// Bank accounts

export async function listBankAccounts(user: AuthUser, companyId: string) {
  assertCompanyAccess(user, companyId);
  const storeScope = user.storeIds.length > 0 || user.roleKey === "STORE_MANAGER"
    ? { in: user.storeIds.length ? user.storeIds : ["__none__"] }
    : undefined;
  return prisma.bankAccount.findMany({
    where: {
      companyId,
      AND: [
        { OR: [{ notes: null }, { NOT: { notes: { startsWith: "System statement inbox;" } } }] },
        ...(storeScope ? [{ storeId: storeScope }] : []),
      ],
    },
    include: {
      store: { select: { id: true, name: true } },
      _count: { select: { statements: true, transactions: true, payments: true } },
    },
    orderBy: [{ active: "desc" }, { nickname: "asc" }],
  });
}

export async function createBankAccount(auth: AuthUser, input: Record<string, unknown>) {
  actor(auth, PERMISSIONS.BANKACCOUNT_MANAGE);
  const last4 = requireText(input.last4, "Last four digits");
  if (!/^\d{4}$/.test(last4)) throw new ApiError(400, "Last four digits must be exactly four numbers", "invalid");
  const companyId = requireText(input.companyId, "Company");
  assertCompanyAccess(auth, companyId);
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { currency: true } });
  if (!company) throw new ApiError(404, "Company not found", "not_found");
  const storeId = optionalText(input.storeId);
  assertBankAccountAccess(auth, { companyId, storeId });
  if (storeId) {
    const store = await prisma.store.findUnique({ where: { id: storeId }, select: { companyId: true } });
    if (!store || store.companyId !== companyId) throw new ApiError(400, "Store does not belong to this company", "invalid");
    assertStoreAccess(auth, storeId);
  }
  const accountType = enumValue(input.type, ["CHECKING", "SAVINGS", "CREDIT_CARD", "DEBIT_CARD", "OTHER"] as const, "CHECKING", "Bank account type");
  const account = await prisma.$transaction(async (tx) => {
    const created = await tx.bankAccount.create({
      data: {
      companyId,
      institution: requireText(input.institution, "Institution"),
      nickname: requireText(input.nickname, "Nickname"),
      type: accountType as never,
      maskedNumber: `••••${last4}`,
      last4,
      currency: input.currency ? requireText(input.currency, "Currency").toUpperCase() : company.currency,
      openingBalanceCents: optionalInt(input.openingBalanceCents),
      storeId,
      notes: optionalText(input.notes),
      },
    });
    await writeAudit({ userId: auth.id, userEmail: auth.email, action: "BANK_ACCOUNT_CREATED", entityType: "BankAccount", entityId: created.id, after: created }, tx);
    return created;
  });
  return account;
}

export async function updateBankAccount(auth: AuthUser, accountId: string, input: Record<string, unknown>) {
  actor(auth, PERMISSIONS.BANKACCOUNT_MANAGE);
  const before = await prisma.bankAccount.findUnique({ where: { id: accountId } });
  if (!before) throw new ApiError(404, "Bank account not found", "not_found");
  assertBankAccountAccess(auth, before);
  const nextStoreId = input.storeId === undefined ? before.storeId : optionalText(input.storeId);
  assertBankAccountAccess(auth, { companyId: before.companyId, storeId: nextStoreId });
  if (nextStoreId) {
    const store = await prisma.store.findUnique({ where: { id: nextStoreId }, select: { companyId: true } });
    if (!store || store.companyId !== before.companyId) throw new ApiError(400, "Store does not belong to this company", "invalid");
    assertStoreAccess(auth, nextStoreId);
  }
  const last4 = input.last4 ? requireText(input.last4, "Last four digits") : before.last4;
  if (!/^\d{4}$/.test(last4)) throw new ApiError(400, "Last four digits must be exactly four numbers", "invalid");
  const accountType = enumValue(input.type, ["CHECKING", "SAVINGS", "CREDIT_CARD", "DEBIT_CARD", "OTHER"] as const, before.type, "Bank account type");
  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.bankAccount.update({
      where: { id: accountId },
      data: {
      institution: input.institution ? requireText(input.institution, "Institution") : before.institution,
      nickname: input.nickname ? requireText(input.nickname, "Nickname") : before.nickname,
      type: accountType as never,
      maskedNumber: `••••${last4}`,
      last4,
      openingBalanceCents: input.openingBalanceCents === undefined ? before.openingBalanceCents : optionalInt(input.openingBalanceCents),
      storeId: nextStoreId,
      notes: input.notes === undefined ? before.notes : optionalText(input.notes),
      active: strictBoolean(input.active, before.active, "Active"),
      },
    });
    await writeAudit({ userId: auth.id, userEmail: auth.email, action: "BANK_ACCOUNT_UPDATED", entityType: "BankAccount", entityId: accountId, before, after: result }, tx);
    return result;
  });
  return updated;
}
