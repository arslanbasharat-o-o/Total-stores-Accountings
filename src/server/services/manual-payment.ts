import { prisma } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { type AuthUser } from "@/lib/auth/access";
import { createPayable } from "@/server/services/payables";
import { recordPayment, type RecordPaymentInput } from "@/server/services/payments";
import { mergeStoreBusinessDetails } from "@/server/services/store-business-profile";
import { resolveDateBounds, toDateInput } from "@/lib/dates";
import { PAYMENT_DETAIL_FIELDS } from "@/lib/imports";

export interface PaymentProof {
  fileName: string;
  storedPath: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
}

export async function recordManualPayment(user: AuthUser, input: RecordPaymentInput, options: {
  expense?: { companyId: string; storeId: string; categoryId: string; description: string };
  storeDetails?: { storeId: string; values: Record<string, unknown> };
  proof?: PaymentProof;
}) {
  return prisma.$transaction(async (tx) => {
    let payment = input;
    if (options.expense) {
      const { companyId, storeId, categoryId, description } = options.expense;
      const amountCents = input.amountCents;
      if (input.payableIds.length || input.allocations?.length || !amountCents) {
        throw new ApiError(400, "Enter an amount and choose either existing bills or a new expense", "invalid_payment");
      }
      const date = toDateInput(input.paymentDate);
      const bounds = resolveDateBounds(date, date);
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${JSON.stringify(["manual-expense", storeId, categoryId, description.toLowerCase(), date, amountCents, input.method])})) IS NOT NULL AS locked`;
      const recentDuplicate = await tx.payment.findFirst({
        where: {
          companyId, amountCents, paymentDate: { gte: bounds.from, lte: bounds.to }, method: input.method,
          state: { notIn: ["FAILED", "REVERSED"] },
          allocations: { some: { payable: { storeId, categoryId, description: { equals: description, mode: "insensitive" } } } },
        },
        select: { id: true },
      });
      if (recentDuplicate && !input.overrideDuplicate) throw new ApiError(409, "A matching payment already exists for this expense", "duplicate_payment");
      const payable = await createPayable(user, {
        companyId, storeId, categoryId, description, amountCents,
        source: "ONE_TIME", dueDate: input.paymentDate,
        billingYear: Number(date.slice(0, 4)), billingMonth: Number(date.slice(5, 7)),
      }, tx);
      payment = { ...input, payableIds: [payable.id] };
    }
    if (options.storeDetails) {
      const { storeId, values } = options.storeDetails;
      const allowed = new Set(PAYMENT_DETAIL_FIELDS.filter(({ key }) => key !== "storeAddress").map(({ key }) => key));
      if (!values || typeof values !== "object" || Array.isArray(values) || Object.keys(values).some((key) => !allowed.has(key))) {
        throw new ApiError(400, "Enter valid store and landlord details", "invalid_store_details");
      }
      const selected = await tx.payable.findMany({ where: { id: { in: payment.payableIds } }, select: { storeId: true, companyId: true } });
      if (!selected.length || selected.some((payable) => payable.storeId !== storeId)) {
        throw new ApiError(400, "The store address must match the selected bills", "wrong_store");
      }
      const source = typeof values.operatingBankAccount === "string" ? values.operatingBankAccount.trim() : "";
      await mergeStoreBusinessDetails(user, storeId, values, { transaction: tx, registerOperatingAccount: Boolean(source) });
      if (!input.bankAccountId && input.method !== "CASH" && /^\d[\d -]*$/.test(source)) {
        const last4 = source.replace(/\D/g, "").slice(-4);
        const accounts = await tx.bankAccount.findMany({ where: { companyId: selected[0].companyId, storeId, last4, active: true }, take: 2, select: { id: true } });
        if (accounts.length === 1) payment = { ...payment, bankAccountId: accounts[0].id };
      }
    }
    const result = await recordPayment(user, payment, tx);
    if (options.proof) await tx.attachment.create({
      data: { ...options.proof, entityType: "Payment", entityId: result.id, paymentId: result.id, uploadedById: user.id },
    });
    return result;
  });
}
