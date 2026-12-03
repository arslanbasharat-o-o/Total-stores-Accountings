import { PERMISSION_GROUPS } from "@/lib/constants";
import { Badge, Card, CardHeader } from "@/components/ui";

function permissionLabel(key: string): string {
  const [resource, action] = key.split(".");
  const resources: Record<string, string> = {
    company: "companies",
    store: "stores",
    employee: "employees",
    vendor: "vendors",
    category: "categories",
    recurring: "regular bills",
    payable: "bills",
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
  };

  if (resource && action && resources[resource] && actions[action]) {
    return `${actions[action]} ${resources[resource]}`;
  }
  return key.replaceAll(".", " ").replaceAll("_", " ");
}

export function AccessSummary({ permissions }: { permissions: readonly string[] }) {
  const groupedPermissions = Object.entries(PERMISSION_GROUPS).map(([groupKey, group]) => ({
    key: groupKey,
    label: group.label,
    permissions: group.permissions.filter((permission) => permissions.includes(permission)),
  }));

  return (
      <Card>
        <CardHeader title="Your permissions" />
        <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
          {groupedPermissions.map((group) => (
            <div key={group.key}>
              <p className="mb-2 text-xs font-medium text-muted-foreground">{group.label}</p>
              {group.permissions.length === 0 ? (
                <p className="text-xs text-muted-foreground">No access</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {group.permissions.map((permission) => (
                    <Badge key={permission}>{permissionLabel(permission)}</Badge>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </Card>
  );
}
