import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { createCategory } from "@/server/services/masterData";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";

let fixture: BaseFixture;

beforeEach(async () => {
  await resetDb();
  fixture = await seedBase();
});

describe("Expense categories", () => {
  it("creates an admin-managed category for a new expense tab", async () => {
    const category = await createCategory(fixture.users.admin.auth, { name: "Store meals" });

    expect(category).toMatchObject({ name: "Store meals", isSystem: false, active: true });
    expect(category.code).toBe("STORE_MEALS");
    expect(await prisma.expenseCategory.findUnique({ where: { code: "STORE_MEALS" } })).not.toBeNull();
  });

  it("rejects duplicate category names and users without category management", async () => {
    await expect(createCategory(fixture.users.admin.auth, { name: "Rent" })).rejects.toMatchObject({ code: "duplicate_category" });
    await expect(createCategory(fixture.users.accountant.auth, { name: "Store meals" })).rejects.toMatchObject({ code: "forbidden" });
  });
});
