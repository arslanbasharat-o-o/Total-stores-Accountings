import { NextResponse, type NextRequest } from "next/server";
import { ApiError, requireApiUser, searchParams, withApi } from "@/lib/api";
import { canAccessCompany, hasAnyPayablePermission, hasPermission } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { listEmployees, listStores, listVendors } from "@/server/services/masterData";
import { listManagedUsers } from "@/server/services/users";

export const runtime = "nodejs";

export interface AssistantMentionItem {
  name: string;
  handle: string;
  kind: "Store" | "Employee" | "Vendor" | "Team";
}

function toHandle(raw: string): string {
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 28);
  return slug || "item";
}

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser();
  const { companyId } = searchParams(req);
  if (!companyId) throw new ApiError(400, "Choose a workspace", "invalid");
  if (!canAccessCompany(user, companyId)) {
    throw new ApiError(403, "You do not have access to this workspace", "company_forbidden");
  }

  const mentions: AssistantMentionItem[] = [];
  const seenHandles = new Set<string>();

  const pushUnique = (name: string, kind: AssistantMentionItem["kind"]) => {
    const base = toHandle(name);
    let handle = base;
    let suffix = 2;
    while (seenHandles.has(handle)) {
      handle = `${base}_${suffix++}`;
    }
    seenHandles.add(handle);
    mentions.push({ name, handle, kind });
  };

  if (hasPermission(user, PERMISSIONS.STORE_VIEW) || hasPermission(user, PERMISSIONS.SUPPLY_VIEW)) {
    const stores = await listStores(user, companyId);
    for (const store of stores.slice(0, 15)) pushUnique(store.name, "Store");
  }
  if (hasPermission(user, PERMISSIONS.EMPLOYEE_VIEW)) {
    const employees = await listEmployees(user, { companyId, status: "ACTIVE" });
    for (const emp of employees.slice(0, 12)) pushUnique(emp.name, "Employee");
  }
  if (hasAnyPayablePermission(user, "view")) {
    const vendors = await listVendors(user, { companyId, activeOnly: true });
    for (const vendor of vendors.slice(0, 10)) pushUnique(vendor.name, "Vendor");
  }
  if (hasPermission(user, PERMISSIONS.USER_VIEW)) {
    const { users } = await listManagedUsers(user, companyId);
    for (const u of users.slice(0, 10)) pushUnique(u.name, "Team");
  }

  return NextResponse.json({ data: { mentions } }, { headers: { "Cache-Control": "private, no-store" } });
});
