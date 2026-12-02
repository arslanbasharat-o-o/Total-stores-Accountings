"use client";

import * as React from "react";
import { api, formatApiError } from "@/lib/client";
import { useApp } from "@/components/providers";
import { PERMISSION_GROUPS } from "@/lib/constants";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  Field,
  Input,
  PageHeader,
  toast,
} from "@/components/ui";

function permissionLabel(key: string): string {
  const [resource, action] = key.split(".");
  const resources: Record<string, string> = {
    company: "companies",
    store: "stores",
    employee: "employees",
    vendor: "vendors",
    category: "categories",
    recurring: "recurring expenses",
    payable: "payables",
    salary: "salaries",
    payment: "payments",
    bankaccount: "statement sources",
    statement: "bank statements",
    reconciliation: "reconciliation",
    exception: "exceptions",
    report: "reports",
    audit: "audit history",
    user: "users",
    settings: "settings",
    period: "accounting periods",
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

export default function ProfilePage() {
  const { user } = useApp();

  const [currentPassword, setCurrentPassword] = React.useState("");
  const [newPassword, setNewPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [success, setSuccess] = React.useState<string | null>(null);

  const validate = (): string | null => {
    if (!currentPassword) return "Enter your current password";
    if (newPassword.length < 12) return "New password must be at least 12 characters long";
    if (!/[A-Z]/.test(newPassword)) return "New password must include an uppercase letter";
    if (!/[a-z]/.test(newPassword)) return "New password must include a lowercase letter";
    if (!/[0-9]/.test(newPassword)) return "New password must include a number";
    if (!/[^A-Za-z0-9]/.test(newPassword)) return "New password must include a symbol";
    if (newPassword !== confirm) return "New passwords do not match";
    if (newPassword === currentPassword) return "Choose a password different from your current one";
    return null;
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const validationError = validate();
    if (validationError) {
      setError(validationError);
      setSuccess(null);
      return;
    }
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await api.post("/api/auth/change-password", { currentPassword, newPassword });
      setCurrentPassword("");
      setNewPassword("");
      setConfirm("");
      setSuccess("Password updated and active sessions signed out");
    } catch (err) {
      const msg = formatApiError(err);
      setError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  const groupedPermissions = Object.entries(PERMISSION_GROUPS).map(([groupKey, group]) => ({
    key: groupKey,
    label: group.label,
    permissions: group.permissions.filter((permission) => user.permissions.includes(permission)),
  }));

  return (
    <div>
      <PageHeader title="Profile" />

      {user.mustChangePassword && (
        <Alert tone="warning" className="mb-4" title="Password change required">
          Set a new password below before continuing
        </Alert>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <Card>
          <CardHeader title="Account" />
          <div className="space-y-4 p-5">
            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-primary/15 text-lg font-medium text-primary">
                {user.name
                  .split(" ")
                  .map((part) => part.charAt(0))
                  .slice(0, 2)
                  .join("")
                  .toUpperCase()}
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-foreground">{user.name}</p>
                <p className="truncate text-xs text-muted-foreground">{user.email}</p>
              </div>
            </div>

            <dl className="space-y-2 text-sm">
              <div className="flex items-center justify-between gap-3 border-t border-border pt-2">
                <dt className="text-muted-foreground">Role</dt>
                <dd>
                  <Badge tone="blue">{user.roleName}</Badge>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-border pt-2">
                <dt className="text-muted-foreground">Status</dt>
                <dd className="flex gap-2">
                  <Badge tone="blue">Active</Badge>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-border pt-2">
                <dt className="text-muted-foreground">Store access</dt>
                <dd className="text-xs text-foreground tabular-nums">
                  {user.storeIds.length === 0 ? "All stores" : `${user.storeIds.length} ${user.storeIds.length === 1 ? "store" : "stores"}`}
                </dd>
              </div>
            </dl>
          </div>
        </Card>

        <Card>
          <CardHeader title="Change password" />
          <form onSubmit={submit} className="space-y-4 p-5">
            {error && <Alert tone="error">{error}</Alert>}
            {success && <Alert tone="success">{success}</Alert>}
            <Field label="Current password">
              <Input
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(event) => {
                  setCurrentPassword(event.target.value);
                  setSuccess(null);
                }}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="New password">
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(event) => {
                    setNewPassword(event.target.value);
                    setSuccess(null);
                  }}
                />
              </Field>
              <Field label="Confirm new password">
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(event) => {
                    setConfirm(event.target.value);
                    setSuccess(null);
                  }}
                />
              </Field>
            </div>
            <div className="flex justify-end">
              <Button type="submit" loading={busy} success={Boolean(success)} successLabel="Password updated" disabled={!currentPassword || !newPassword || !confirm}>
                Update password
              </Button>
            </div>
          </form>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader title="Permissions" />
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
    </div>
  );
}
