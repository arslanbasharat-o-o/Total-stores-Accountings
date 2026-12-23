import { describe, expect, it } from "vitest";
import type { AuthUser } from "@/lib/auth/access";
import { canViewColumn } from "@/lib/auth/access";
import { ROLE_KEYS } from "@/lib/constants";
import { sanitizeColumnPermissions, TABLE_COLUMN_CATALOG } from "@/lib/table-columns";

describe("salary table column permissions", () => {
  it("keeps Difference available to role editors", () => {
    const salaryColumns = TABLE_COLUMN_CATALOG.find((group) => group.key === "salaries")?.columns;

    expect(salaryColumns?.some((column) => column.id === "Difference")).toBe(true);
  });

  it("accepts Difference in explicit salary column allowlists", () => {
    expect(sanitizeColumnPermissions({ salaries: ["Net payable", "Difference", "Unknown"] })).toEqual({
      salaries: ["Net payable", "Difference"],
    });
  });

  it("shows Difference only when an explicit salary allowlist grants it", () => {
    const user: AuthUser = {
      id: "user-1",
      email: "user@example.com",
      name: "User",
      roleKey: ROLE_KEYS.STORE_MANAGER,
      roleName: "Store manager",
      permissions: [],
      allowedColumns: { salaries: ["Net payable"] },
      storeIds: [],
      companyIds: [],
      mustChangePassword: false,
      twoFactorEnabled: false,
    };

    expect(canViewColumn(user, "salaries", "Difference")).toBe(false);
    expect(canViewColumn({ ...user, allowedColumns: { salaries: ["Difference"] } }, "salaries", "Difference")).toBe(true);
  });
});
