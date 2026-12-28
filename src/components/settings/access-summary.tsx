import {
  PERMISSION_GROUPS,
  ROLE_DEFAULT_PERMISSIONS,
  ROLE_DEFINITIONS,
  type RoleKey,
} from "@/lib/constants";
import { requiresStoreAssignment } from "@/lib/auth/access";
import { Card, CardHeader } from "@/components/ui";

function permissionLabel(key: string): string {
  const parts = key.split(".");
  const resources: Record<string, string> = {
    company: "companies",
    store: "stores",
    employee: "employees",
    vendor: "vendors",
    category: "categories",
    recurring: "recurring schedules",
    payable: "expenses",
    salary: "salaries",
    payment: "payments",
    bankaccount: "bank accounts",
    statement: "bank statements",
    reconciliation: "bank matching",
    exception: "items to review",
    report: "reports",
    audit: "activity history",
    user: "users",
    settings: "settings",
    period: "billing months",
    notification: "notifications",
    attachment: "attachments",
    supply: "store supplies",
  };
  const actions: Record<string, string> = {
    view: "View",
    manage: "Manage",
    create: "Create",
    edit: "Edit",
    cancel: "Cancel",
    approve: "Approve",
    import: "Import",
    reverse: "Reverse",
    run: "Run",
    upload: "Upload",
    export: "Export",
    close: "Close",
    reopen: "Reopen",
    download: "Download",
    order: "Order",
  };

  if (key === "store.details.manage") return "Manage private store details";
  if (key === "employee.sensitive.manage") return "Manage private employee details";

  if (parts.length === 3) {
    const [resource, detail, action] = parts;
    if (resource && detail && action && resources[resource] && actions[action]) {
      return `${actions[action]} ${detail.replaceAll("_", " ")} ${resources[resource]}`;
    }
  }

  const [resource, action] = parts;
  if (resource && action && resources[resource] && actions[action]) {
    return `${actions[action]} ${resources[resource]}`;
  }
  return key.replaceAll(".", " ").replaceAll("_", " ");
}

function summarizeGroup(permissions: readonly string[], groupPermissions: readonly string[]) {
  const matched = groupPermissions.filter((permission) => permissions.includes(permission));
  if (matched.length === 0) return { label: "No access", all: false, count: 0 };
  if (matched.length === groupPermissions.length) return { label: "Full access", all: true, count: matched.length };
  return {
    label: matched.map(permissionLabel).join(" · "),
    all: false,
    count: matched.length,
  };
}

export function AccessSummary({
  permissions,
  title = "Your permissions",
}: {
  permissions: readonly string[];
  title?: string;
}) {
  const groupedPermissions = Object.entries(PERMISSION_GROUPS).map(([groupKey, group]) => ({
    key: groupKey,
    label: group.label,
    summary: summarizeGroup(permissions, group.permissions),
  }));

  return (
    <Card className="overflow-hidden">
      <CardHeader title={title} />
      <dl className="divide-y divide-border">
        {groupedPermissions.map((group) => (
          <div key={group.key} className="grid gap-1 px-4 py-3 sm:grid-cols-[170px_1fr] sm:items-baseline sm:gap-4">
            <dt className="text-xs font-medium text-muted-foreground">{group.label}</dt>
            <dd className="text-xs leading-relaxed text-foreground">
              {group.summary.count === 0 ? (
                <span className="text-muted-foreground">No access</span>
              ) : (
                group.summary.label
              )}
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

export function RoleAccessPreview({ roleKey }: { roleKey: string }) {
  const definition = ROLE_DEFINITIONS.find((role) => role.key === roleKey);
  const permissions = ROLE_DEFAULT_PERMISSIONS[roleKey as RoleKey] ?? [];
  const scoped = requiresStoreAssignment(roleKey as RoleKey);

  return (
    <div className="rounded-lg border border-border bg-muted/20 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
        <div>
          <p className="text-xs font-medium text-foreground">
            {definition?.name ?? roleKey} permissions
          </p>
          {definition?.description && (
            <p className="mt-0.5 text-xs text-muted-foreground">{definition.description}</p>
          )}
        </div>
        <span className="text-xs text-muted-foreground">
          {scoped ? "Assigned stores only" : "All stores"}
        </span>
      </div>
      <dl className="mt-2.5 grid gap-2 sm:grid-cols-2">
        {Object.entries(PERMISSION_GROUPS).map(([groupKey, group]) => {
          const summary = summarizeGroup(permissions, group.permissions);
          return (
            <div key={groupKey} className="rounded-md border border-border/70 bg-card px-2.5 py-2">
              <dt className="text-xs font-medium text-foreground">{group.label}</dt>
              <dd className="mt-0.5 text-xs leading-snug text-muted-foreground">
                {summary.label}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}
