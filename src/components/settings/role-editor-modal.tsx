"use client";

import * as React from "react";
import { Alert, Button, Field, Input, Modal, toast } from "@/components/ui";
import { api, formatApiError } from "@/lib/client";
import type { ColumnPermissionsMap, TableColumnGroup } from "@/lib/table-columns";

export interface RoleRecord {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissions: string[];
  allowedColumns: ColumnPermissionsMap | null;
  userCount: number;
}

export interface PermissionGroupDef {
  key: string;
  label: string;
  permissions: string[];
}

function formatPermissionLabel(key: string): string {
  const parts = key.split(".");
  if (parts[0] === "payable" && parts.length === 3) {
    return `${parts[1].charAt(0).toUpperCase() + parts[1].slice(1)} · ${parts[2]}`;
  }
  return key.replaceAll(".", " · ");
}

export function PermissionAndColumnEditor({
  permissionGroups,
  columnCatalog,
  selectedPermissions,
  onPermissionsChange,
  allowedColumns,
  onColumnsChange,
}: {
  permissionGroups: PermissionGroupDef[];
  columnCatalog: TableColumnGroup[];
  selectedPermissions: string[];
  onPermissionsChange: (next: string[]) => void;
  allowedColumns: ColumnPermissionsMap | null;
  onColumnsChange: (next: ColumnPermissionsMap | null) => void;
}) {
  const selectedSet = React.useMemo(() => new Set(selectedPermissions), [selectedPermissions]);
  const [section, setSection] = React.useState<"permissions" | "columns">("permissions");

  const togglePermission = (perm: string) => {
    const next = selectedSet.has(perm)
      ? selectedPermissions.filter((p) => p !== perm)
      : [...selectedPermissions, perm];
    onPermissionsChange(next);
  };

  const toggleGroup = (perms: string[], enable: boolean) => {
    const next = new Set(selectedPermissions);
    for (const p of perms) {
      if (enable) next.add(p);
      else next.delete(p);
    }
    onPermissionsChange([...next]);
  };

  const isColumnEnabled = (tableKey: string, columnId: string) => {
    const list = allowedColumns?.[tableKey];
    if (!list) return true;
    return list.includes(columnId);
  };

  const toggleColumn = (group: TableColumnGroup, columnId: string) => {
    const currentList = allowedColumns?.[group.key] ?? group.columns.map((c) => c.id);
    const nextList = currentList.includes(columnId)
      ? currentList.filter((id) => id !== columnId)
      : [...currentList, columnId];
    const nextMap: ColumnPermissionsMap = { ...(allowedColumns ?? {}) };
    if (nextList.length === group.columns.length) {
      delete nextMap[group.key];
    } else {
      nextMap[group.key] = nextList;
    }
    onColumnsChange(Object.keys(nextMap).length ? nextMap : null);
  };

  const setTableColumnsAll = (group: TableColumnGroup, enableAll: boolean) => {
    const nextMap: ColumnPermissionsMap = { ...(allowedColumns ?? {}) };
    if (enableAll) delete nextMap[group.key];
    else nextMap[group.key] = [];
    onColumnsChange(Object.keys(nextMap).length ? nextMap : null);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 border-b border-border pb-2">
        <button
          type="button"
          onClick={() => setSection("permissions")}
          className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
            section === "permissions" ? "bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          Page & action permissions ({selectedPermissions.length})
        </button>
        <button
          type="button"
          onClick={() => setSection("columns")}
          className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
            section === "columns" ? "bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          Table column visibility ({allowedColumns ? `${Object.keys(allowedColumns).length} restricted` : "All allowed"})
        </button>
      </div>

      {section === "permissions" ? (
        <div className="max-h-72 space-y-3 overflow-y-auto pr-1">
          {permissionGroups.map((group) => {
            const checkedCount = group.permissions.filter((p) => selectedSet.has(p)).length;
            const allChecked = checkedCount === group.permissions.length;
            return (
              <div key={group.key} className="rounded-lg border border-border p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-foreground">
                    {group.label} <span className="text-muted-foreground tabular-nums">({checkedCount}/{group.permissions.length})</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.permissions, !allChecked)}
                    className="text-xs font-medium text-primary hover:underline"
                  >
                    {allChecked ? "Clear all" : "Select all"}
                  </button>
                </div>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {group.permissions.map((perm) => (
                    <label key={perm} className="flex min-h-8 cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs hover:bg-muted/40">
                      <input
                        type="checkbox"
                        checked={selectedSet.has(perm)}
                        onChange={() => togglePermission(perm)}
                        className="size-4 shrink-0 rounded border-border accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      />
                      <span className="truncate text-foreground" title={perm}>{formatPermissionLabel(perm)}</span>
                    </label>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="max-h-72 space-y-3 overflow-y-auto pr-1">
          {columnCatalog.map((group) => {
            const activeCount = group.columns.filter((c) => isColumnEnabled(group.key, c.id)).length;
            const allActive = activeCount === group.columns.length;
            return (
              <div key={group.key} className="rounded-lg border border-border p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-foreground">
                    {group.label} <span className="text-muted-foreground tabular-nums">({activeCount}/{group.columns.length})</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => setTableColumnsAll(group, !allActive)}
                    className="text-xs font-medium text-primary hover:underline"
                  >
                    {allActive ? "Uncheck all" : "Allow all"}
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {group.columns.map((col) => (
                    <label
                      key={col.id}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border/70 bg-muted/20 px-2 py-1 text-xs hover:bg-muted/50"
                    >
                      <input
                        type="checkbox"
                        checked={isColumnEnabled(group.key, col.id)}
                        onChange={() => toggleColumn(group, col.id)}
                        className="size-3.5 shrink-0 rounded border-border accent-primary"
                      />
                      <span className="text-foreground">{col.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function RoleEditorModal({
  open,
  onClose,
  role,
  permissionGroups,
  columnCatalog,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  role: RoleRecord | null;
  permissionGroups: PermissionGroupDef[];
  columnCatalog: TableColumnGroup[];
  onSaved: () => void;
}) {
  const [name, setName] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [permissions, setPermissions] = React.useState<string[]>([]);
  const [allowedColumns, setAllowedColumns] = React.useState<ColumnPermissionsMap | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setName(role?.name ?? "");
    setDescription(role?.description ?? "");
    setPermissions(role?.permissions ?? []);
    setAllowedColumns(role?.allowedColumns ?? null);
    setError(null);
  }, [open, role]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (role) {
        await api.patch(`/api/roles/${role.id}`, {
          ...(role.isSystem ? {} : { name }),
          description,
          permissions,
          allowedColumns,
        });
        toast.success(`Updated role ${role.isSystem ? role.name : name}`);
      } else {
        await api.post("/api/roles", {
          name,
          description,
          permissions,
          allowedColumns,
        });
        toast.success("Custom role created");
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => !saving && onClose()}
      title={role ? `Edit role · ${role.name}` : "New custom role"}
      width="xl"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" form="role-editor-form" size="sm" loading={saving}>
            {role ? "Save role" : "Create role"}
          </Button>
        </>
      }
    >
      <form id="role-editor-form" onSubmit={submit} className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Role name">
            <Input
              required
              maxLength={80}
              disabled={Boolean(role?.isSystem)}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Rent Coordinator"
            />
          </Field>
          <Field label="Description" hint="Optional">
            <Input
              maxLength={300}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What users in this role can do"
            />
          </Field>
        </div>

        <PermissionAndColumnEditor
          permissionGroups={permissionGroups}
          columnCatalog={columnCatalog}
          selectedPermissions={permissions}
          onPermissionsChange={setPermissions}
          allowedColumns={allowedColumns}
          onColumnsChange={setAllowedColumns}
        />
      </form>
    </Modal>
  );
}
