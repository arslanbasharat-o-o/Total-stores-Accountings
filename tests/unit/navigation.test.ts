import { describe, expect, it } from "vitest";
import { hasPermission, type AuthUser } from "@/lib/auth/access";
import { PERMISSIONS, ROLE_DEFAULT_PERMISSIONS, ROLE_KEYS } from "@/lib/constants";
import { APP_NAVIGATION_SECTIONS } from "@/lib/navigation";

function userWithRole(roleKey: AuthUser["roleKey"]): AuthUser {
  return {
    id: `user-${roleKey}`,
    email: `${roleKey.toLowerCase()}@example.com`,
    name: roleKey,
    roleKey,
    roleName: roleKey,
    permissions: ROLE_DEFAULT_PERMISSIONS[roleKey],
    storeIds: [],
    companyIds: ["comp-1"],
    mustChangePassword: false,
    twoFactorEnabled: false,
  };
}

function visibleHrefs(user: AuthUser) {
  return APP_NAVIGATION_SECTIONS.flatMap((section) =>
    section.items
      .filter((item) => !item.permission || hasPermission(user, item.permission))
      .map((item) => item.href),
  );
}

describe("App navigation", () => {
  it("exposes Store supplies under Store operations gated by supply.view", () => {
    const operations = APP_NAVIGATION_SECTIONS.find((section) => section.title === "Store operations");
    const suppliesItem = operations?.items.find((item) => item.href === "/supplies");
    expect(suppliesItem).toMatchObject({
      href: "/supplies",
      label: "Store supplies",
      permission: PERMISSIONS.SUPPLY_VIEW,
    });
  });

  it("shows Store supplies to admins, store managers, and store supply users, and hides it from accountants", () => {
    expect(visibleHrefs(userWithRole(ROLE_KEYS.FINANCE_MANAGER))).toContain("/supplies");
    expect(visibleHrefs(userWithRole(ROLE_KEYS.STORE_MANAGER))).toContain("/supplies");
    expect(visibleHrefs(userWithRole(ROLE_KEYS.SUPPLY_REQUESTER))).toEqual(["/supplies"]);
    expect(visibleHrefs(userWithRole(ROLE_KEYS.EMPLOYEE))).toEqual(["/cash"]);
    expect(visibleHrefs(userWithRole(ROLE_KEYS.ACCOUNTANT))).not.toContain("/supplies");
  });
});
