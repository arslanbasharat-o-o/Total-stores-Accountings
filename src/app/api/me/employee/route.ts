import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, ApiError } from "@/lib/api";
import { hasPermission } from "@/lib/auth/access";
import { PERMISSIONS, ROLE_KEYS } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { privateEmployeeFields, safeEmployeeAudit } from "@/server/services/masterData";
import type { AuthUser } from "@/lib/auth/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function findLinkedEmployee(user: AuthUser) {
  let employee = user.employeeId
    ? await prisma.employee.findUnique({ where: { id: user.employeeId } })
    : null;
  if (!employee && user.roleKey === ROLE_KEYS.EMPLOYEE) {
    employee = await prisma.employee.findFirst({
      where: { email: { equals: user.email, mode: "insensitive" }, status: "ACTIVE" },
    });
    if (employee && !employee.userId) {
      await prisma.employee.update({ where: { id: employee.id }, data: { userId: user.id } }).catch(() => undefined);
    }
  }
  return employee;
}

function cleanText(value: unknown, label: string, max = 500) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new ApiError(400, `${label} is invalid`, "invalid");
  const result = value.trim();
  if (result.length > max) throw new ApiError(400, `${label} is too long`, "invalid");
  return result || null;
}

export const GET = withApi(async () => {
  const user = await requireApiUser();
  if (!hasPermission(user, PERMISSIONS.EMPLOYEE_SELF) && user.roleKey !== ROLE_KEYS.EMPLOYEE && !user.employeeId) {
    return NextResponse.json({ data: null });
  }
  const base = await findLinkedEmployee(user);
  if (!base) return NextResponse.json({ data: null });

  const [employee, documents, salaryRecords] = await Promise.all([
    prisma.employee.findUnique({
      where: { id: base.id },
      select: {
        id: true,
        employeeNumber: true,
        name: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        address: true,
        salaryType: true,
        fixedSalaryCents: true,
        hourlyRateCents: true,
        paymentMethod: true,
        secondaryPaymentMethod: true,
        bankName: true,
        bankAccountLast4: true,
        zelleDetailsEncrypted: true,
        employmentStartDate: true,
        status: true,
        store: { select: { id: true, name: true } },
        storeAssignments: {
          where: { effectiveTo: null },
          include: { store: { select: { id: true, name: true } } },
        },
        bankVerification: { select: { status: true, verifiedAt: true } },
      },
    }),
    prisma.employeeDocument.findMany({
      where: { employeeId: base.id },
      select: { id: true, type: true, fileName: true, sizeBytes: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    }),
    prisma.salaryRecord.findMany({
      where: { employeeId: base.id, status: { not: "CANCELLED" } },
      select: {
        id: true,
        periodYear: true,
        periodMonth: true,
        periodIndex: true,
        dueDate: true,
        netSalaryCents: true,
        status: true,
        store: { select: { name: true } },
        payable: { select: { paidCents: true, totalAmountCents: true, verifiedCents: true, cashVerifiedCents: true } },
      },
      orderBy: [{ periodYear: "desc" }, { periodMonth: "desc" }, { periodIndex: "desc" }],
      take: 24,
    }),
  ]);

  if (!employee) return NextResponse.json({ data: null });
  const { zelleDetailsEncrypted, ...rest } = employee;
  return NextResponse.json({
    data: {
      employee: {
        ...rest,
        hasZelleDetails: Boolean(zelleDetailsEncrypted),
        stores: [
          ...(employee.store ? [employee.store] : []),
          ...employee.storeAssignments.map((a) => a.store),
        ].filter((s, idx, arr) => arr.findIndex((x) => x.id === s.id) === idx),
      },
      documents,
      salaryRecords,
    },
  });
});

export const PATCH = withApi(async (req: NextRequest) => {
  const user = await requireApiUser();
  if (!hasPermission(user, PERMISSIONS.EMPLOYEE_SELF) && user.roleKey !== ROLE_KEYS.EMPLOYEE && !user.employeeId) {
    throw new ApiError(403, "You do not have an employee profile linked to this account", "forbidden");
  }
  const base = await findLinkedEmployee(user);
  if (!base) throw new ApiError(404, "No employee record is linked to your login", "not_found");
  if (base.status !== "ACTIVE") throw new ApiError(409, "This employee profile is not active", "inactive_employee");

  const input = await readJson<Record<string, unknown>>(req);
  const email = Object.hasOwn(input, "email") ? cleanText(input.email, "Email", 160) : base.email;
  const phone = Object.hasOwn(input, "phone") ? cleanText(input.phone, "Phone", 50) : base.phone;
  const address = Object.hasOwn(input, "address") ? cleanText(input.address, "Address", 500) : base.address;
  if (!email || !/^\S+@\S+\.\S+$/.test(email)) throw new ApiError(400, "Enter a valid email address", "invalid_email");
  if (!phone) throw new ApiError(400, "Phone is required", "required_phone");
  if (!address) throw new ApiError(400, "Address is required", "required_address");

  const paymentMethod = input.paymentMethod === undefined ? base.paymentMethod : cleanText(input.paymentMethod, "Payment method", 40);
  if (!paymentMethod || !["CHECK", "ACH", "ZELLE", "CREDIT_CARD", "DEBIT_CARD", "WIRE", "CASH", "ONLINE", "OTHER"].includes(paymentMethod)) {
    throw new ApiError(400, "Choose a valid payment method", "invalid");
  }
  const secondaryPaymentMethod = input.secondaryPaymentMethod === undefined
    ? base.secondaryPaymentMethod
    : cleanText(input.secondaryPaymentMethod, "Secondary payment method", 40);
  if (secondaryPaymentMethod && !["CHECK", "ACH", "ZELLE", "CREDIT_CARD", "DEBIT_CARD", "WIRE", "CASH", "ONLINE", "OTHER"].includes(secondaryPaymentMethod)) {
    throw new ApiError(400, "Choose a valid secondary payment method", "invalid");
  }
  if (secondaryPaymentMethod && secondaryPaymentMethod === paymentMethod) {
    throw new ApiError(400, "Primary and secondary payment methods must be different", "invalid");
  }
  const submittedBankName = Object.hasOwn(input, "bankName") ? cleanText(input.bankName, "Bank name", 120) : base.bankName;
  const bankNameChanged = submittedBankName !== base.bankName;
  const bankDetailsSubmitted = Object.hasOwn(input, "bankAccount") || Object.hasOwn(input, "bankRouting") || bankNameChanged;

  const updated = await prisma.$transaction(async (tx) => {
    if (bankDetailsSubmitted) {
      const proofCount = await tx.employeeDocument.count({ where: { employeeId: base.id, type: "BANK_PROOF" } });
      if (proofCount === 0) {
        throw new ApiError(400, "Upload a bank verification document before submitting bank details", "bank_proof_required");
      }
    }
    const next = await tx.employee.update({
      where: { id: base.id },
      data: {
        email,
        phone,
        address,
        paymentMethod: paymentMethod as never,
        secondaryPaymentMethod: secondaryPaymentMethod as never,
        bankName: submittedBankName,
        ...privateEmployeeFields(base.employeeNumber, input, base),
      },
    });
    const selectedMethods = [paymentMethod, secondaryPaymentMethod].filter(Boolean);
    if ((selectedMethods.includes("ACH") || selectedMethods.includes("WIRE")) && (!next.bankName || !next.bankAccountEncrypted || !next.bankRoutingEncrypted)) {
      throw new ApiError(400, "Enter the bank name, account number, and routing number for bank payments", "bank_details_required");
    }
    if (selectedMethods.includes("ZELLE") && !next.zelleDetailsEncrypted) {
      throw new ApiError(400, "Enter your Zelle email address or mobile number", "zelle_details_required");
    }
    if (bankDetailsSubmitted) {
      await tx.employeeBankVerification.upsert({
        where: { employeeId: base.id },
        create: { employeeId: base.id, status: "PENDING_DEPOSIT" },
        update: {
          status: "PENDING_DEPOSIT",
          sentAmountCents: null,
          submittedAmountCents: null,
          attemptCount: 0,
          initiatedAt: null,
          verifiedAt: null,
        },
      });
    }
    await writeAudit({
      userId: user.id,
      userEmail: user.email,
      action: "EMPLOYEE_SELF_PROFILE_UPDATED",
      entityType: "Employee",
      entityId: base.id,
      before: safeEmployeeAudit(base),
      after: safeEmployeeAudit(next),
    }, tx);
    return next;
  });

  return NextResponse.json({ data: { id: updated.id, bankAccountLast4: updated.bankAccountLast4 } });
});
