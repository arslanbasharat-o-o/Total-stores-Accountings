import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { createEmployee, updateEmployee } from "@/server/services/masterData";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";

let fixture: BaseFixture;

beforeEach(async () => {
  await resetDb();
  fixture = await seedBase();
});

describe("employee name updates", () => {
  it("splits an explicit full-name update for an existing employee", async () => {
    const created = await createEmployee(fixture.users.admin.auth, {
      firstName: "Taylor",
      lastName: "Original",
      storeId: fixture.storeA.id,
    });

    await updateEmployee(fixture.users.admin.auth, created.id, { name: "Taylor Updated" });

    const employee = await prisma.employee.findUniqueOrThrow({ where: { id: created.id } });
    expect(employee).toMatchObject({
      name: "Taylor Updated",
      firstName: "Taylor",
      lastName: "Updated",
    });
  });
});
