import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { ROLE_DEFAULT_PERMISSIONS } from "@/lib/constants";
import { toDateInput } from "@/lib/dates";
import { recordManualPayment } from "@/server/services/manual-payment";
import { updatePayment, verifyCashPayment } from "@/server/services/payments";
import { createSupplyItem, getSupplies, placeSupplyOrder, setSupplyItemActive, updateSupplyItem, updateSupplyOrder } from "@/server/services/supplies";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";

let fixture: BaseFixture;

beforeEach(async () => {
  await resetDb();
  fixture = await seedBase();
});

describe("Store supply orders", () => {
  it("lets the shared requester order across its workspace and handles retries", async () => {
    const { companyId, storeA, storeB, users } = fixture;
    const admin = users.admin.auth;
    const requester = {
      ...users.storeManager.auth,
      roleKey: "SUPPLY_REQUESTER" as const,
      permissions: ROLE_DEFAULT_PERMISSIONS.SUPPLY_REQUESTER,
      storeIds: [storeA.id],
    };
    const item = await createSupplyItem(admin, companyId, "Water", "Bottled drinking water for store use");
    const lines = [{ itemId: item.id, quantity: 30 }];
    const storeBRequestId = randomUUID();
    const storeARequestId = randomUUID();

    const storeBOrder = await placeSupplyOrder(requester, companyId, storeB.id, lines, storeBRequestId);
    expect(storeBOrder.storeId).toBe(storeB.id);
    expect((await getSupplies(requester, { companyId, storeId: storeB.id })).stores.map((store) => store.id)).toContain(storeB.id);

    const first = await placeSupplyOrder(requester, companyId, storeA.id, lines, storeARequestId);
    await expect(placeSupplyOrder(requester, companyId, storeA.id, lines, storeARequestId)).resolves.toMatchObject({ id: first.id });
    await expect(updateSupplyOrder(requester, companyId, first.id, "FULFILLED")).rejects.toMatchObject({ status: 403 });

    await prisma.supplyOrder.update({
      where: { id: first.id },
      data: { createdAt: new Date(Date.now() - 30 * 86_400_000) },
    });
    await updateSupplyOrder(admin, companyId, first.id, "FULFILLED");
    const today = await placeSupplyOrder(requester, companyId, storeA.id, lines, randomUUID());
    const cancelled = await placeSupplyOrder(requester, companyId, storeA.id, lines, randomUUID());
    await updateSupplyOrder(admin, companyId, cancelled.id, "CANCELLED");
    const result = await getSupplies(requester, { companyId, storeId: storeA.id, day: toDateInput(today.createdAt) });
    expect(result.stores.map((store) => store.id)).toEqual(expect.arrayContaining([storeA.id, storeB.id]));
    expect(result.report.map((row) => row.storeId)).toEqual([storeA.id]);
    expect(result.orders).toHaveLength(3);
    expect(result.report).toEqual([expect.objectContaining({ dayRequested: 1, monthRequested: 1, historyDays: 31, next30: 2, next60: 4 })]);
  });

  it("archives a supply from new orders while preserving its order history", async () => {
    const { companyId, storeA, users } = fixture;
    const item = await createSupplyItem(users.admin.auth, companyId, "Paper towels", "Absorbent paper towels for cleaning and spills");
    const order = await placeSupplyOrder(users.admin.auth, companyId, storeA.id, [{ itemId: item.id, quantity: 2 }], randomUUID());

    await setSupplyItemActive(users.admin.auth, companyId, item.id, false);

    const adminView = await getSupplies(users.admin.auth, { companyId, day: toDateInput(new Date()) });
    expect(adminView.items).toContainEqual(expect.objectContaining({ id: item.id, active: false }));
    expect(adminView.orders.find((entry) => entry.id === order.id)?.lines).toContainEqual(
      expect.objectContaining({ itemId: item.id, quantity: 1 }),
    );

    const requester = {
      ...users.storeManager.auth,
      roleKey: "SUPPLY_REQUESTER" as const,
      permissions: ROLE_DEFAULT_PERMISSIONS.SUPPLY_REQUESTER,
      storeIds: [storeA.id],
    };
    expect((await getSupplies(requester, { companyId })).items.some((entry) => entry.id === item.id)).toBe(false);
    await expect(placeSupplyOrder(users.admin.auth, companyId, storeA.id, [{ itemId: item.id }], randomUUID()))
      .rejects.toMatchObject({ code: "invalid_item" });

    await setSupplyItemActive(users.admin.auth, companyId, item.id, true);
    expect((await getSupplies(requester, { companyId })).items).toContainEqual(expect.objectContaining({ id: item.id, active: true }));
  });
});

describe("Manual payments", () => {
  const proof = {
    fileName: "payment.pdf", mimeType: "application/pdf", sizeBytes: 50,
    storedPath: "test/payment.pdf", sha256: "a".repeat(64),
  };

  it("creates a paid expense and links its proof in one transaction", async () => {
    const { companyId, storeA, categories, users, bankAccountId } = fixture;
    const expense = { companyId, storeId: storeA.id, categoryId: categories.RENT, description: "Rent paid in person" };
    const input = { payableIds: [], paymentDate: new Date(), amountCents: 25_000, method: "ACH" as const, bankAccountId };
    const result = await recordManualPayment(users.admin.auth, input, { expense, proof });
    const recorded = await prisma.payment.findUniqueOrThrow({
      where: { id: result.id },
      include: { allocations: { include: { payable: true } }, attachments: true },
    });

    expect(recorded.allocations[0].payable).toMatchObject({ storeId: storeA.id, description: expense.description, paymentStatus: "PAID", verifiedCents: 0 });
    expect(recorded.attachments).toEqual([expect.objectContaining({ fileName: proof.fileName, paymentId: result.id })]);
    await expect(recordManualPayment(users.admin.auth, input, { expense, proof })).rejects.toMatchObject({ code: "duplicate_payment" });
    expect(await prisma.payable.count()).toBe(1);
    expect(await prisma.attachment.count()).toBe(1);
  });

  it("leaves no expense or proof when the bank account belongs to another store", async () => {
    const { companyId, storeA, storeB, categories, users, bankAccountId } = fixture;
    await prisma.bankAccount.update({ where: { id: bankAccountId }, data: { storeId: storeB.id } });
    await expect(recordManualPayment(users.admin.auth, {
      payableIds: [], paymentDate: new Date(), amountCents: 25_000, method: "ACH", bankAccountId,
    }, {
      expense: { companyId, storeId: storeA.id, categoryId: categories.RENT, description: "Rent" }, proof,
    })).rejects.toMatchObject({ code: "wrong_store_account" });

    expect(await prisma.payable.count()).toBe(0);
    expect(await prisma.payment.count()).toBe(0);
    expect(await prisma.attachment.count()).toBe(0);
  });

  it("edits unconfirmed payment details and supply items, while blocking verified payment edits", async () => {
    const { companyId, storeA, categories, users } = fixture;
    const item = await createSupplyItem(users.admin.auth, companyId, "Paper cups", "Disposable paper cups");
    const renamed = await updateSupplyItem(users.admin.auth, companyId, item.id, "Hot cups", "Hot cups for coffee service");
    expect(renamed).toMatchObject({ id: item.id, name: "Hot cups", description: "Hot cups for coffee service" });

    const payment = await recordManualPayment(
      users.admin.auth,
      { payableIds: [], paymentDate: new Date("2026-12-01T18:00:00.000Z"), amountCents: 15_000, method: "CASH", memo: "Initial" },
      { expense: { companyId, storeId: storeA.id, categoryId: categories.OTHER, description: "Supplies cash" } },
    );
    const allocation = await prisma.paymentAllocation.findFirstOrThrow({ where: { paymentId: payment.id } });

    const edited = await updatePayment(users.admin.auth, payment.id, {
      method: "CHECK",
      checkNumber: "1055",
      memo: "Corrected check #",
      amountCents: 12_000,
      allocations: [{ payableId: allocation.payableId, amountCents: 12_000 }],
    });
    expect(edited).toMatchObject({ method: "CHECK", checkNumber: "1055", memo: "Corrected check #", amountCents: 12_000 });
    expect(await prisma.payable.findUniqueOrThrow({ where: { id: allocation.payableId } })).toMatchObject({ paidCents: 12_000, paymentStatus: "PARTIALLY_PAID" });

    await updatePayment(users.admin.auth, payment.id, { method: "CASH", memo: "Paid cash" });
    await updatePayment(users.accountant.auth, payment.id, { memo: "Accountant correction" });
    await verifyCashPayment(users.finance.auth, payment.id, "Signed petty cash receipt");
    await expect(updatePayment(users.admin.auth, payment.id, { memo: "Blocked" })).rejects.toMatchObject({ code: "verified" });
  });
});
