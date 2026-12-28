"use client";

import * as React from "react";
import { Plus, Shield } from "lucide-react";
import { requiresStoreAssignment } from "@/lib/auth/access";
import { ROLE_KEYS } from "@/lib/constants";
import type { ColumnPermissionsMap, TableColumnGroup } from "@/lib/table-columns";
import { FilterBar, FilterDivider, FilterPanel, FilterSearch } from "@/components/filter-panel";
import {
  Alert,
  Button,
  Card,
  CardHeader,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  EmptyState,
  Field,
  Input,
  LoadingBlock,
  Modal,
  RowActions,
  Select,
  StatusBadge,
  TabNav,
  Table,
  Td,
  Th,
  toast,
} from "@/components/ui";
import {
  PermissionAndColumnEditor,
  RoleEditorModal,
  type PermissionGroupDef,
  type RoleRecord,
} from "@/components/settings/role-editor-modal";
import { api, formatApiError, queryString } from "@/lib/client";
import { useApp } from "@/components/providers";

interface PermissionOverrides {
  allow?: string[];
  deny?: string[];
}

interface ManagedUser {
  id: string;
  name: string;
  email: string;
  username: string | null;
  isActive: boolean;
  mustChangePassword: boolean;
  twoFactorEnabled: boolean;
  permissionOverrides: PermissionOverrides | null;
  columnOverrides: ColumnPermissionsMap | null;
  lastLoginAt: string | null;
  createdAt: string;
  role: { id: string; key: string; name: string; description: string | null; isSystem: boolean };
  stores: { id: string; name: string }[];
  employee: { id: string; name: string; employeeNumber: string } | null;
}

interface StoreOption {
  id: string;
  name: string;
}

interface EmployeeOption {
  id: string;
  name: string;
  employeeNumber: string;
  email: string | null;
  userId: string | null;
  storeIds: string[];
}

interface UserListResponse {
  users: ManagedUser[];
  stores: StoreOption[];
  roles: RoleRecord[];
  employees: EmployeeOption[];
  permissionGroups: PermissionGroupDef[];
  columnCatalog: TableColumnGroup[];
}

interface UserForm {
  name: string;
  email: string;
  username: string;
  roleKey: string;
  isActive: boolean;
  storeIds: string[];
  temporaryPassword: string;
  employeeId: string;
  useCustomOverrides: boolean;
  customPermissions: string[];
  customColumns: ColumnPermissionsMap | null;
}

const EMPTY_FORM: UserForm = {
  name: "",
  email: "",
  username: "",
  roleKey: "ACCOUNTANT",
  isActive: true,
  storeIds: [],
  temporaryPassword: "",
  employeeId: "",
  useCustomOverrides: false,
  customPermissions: [],
  customColumns: null,
};

function formatLastLogin(value: string | null) {
  if (!value) return "Never";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function effectivePermissionsForRoleAndOverrides(
  role: RoleRecord | undefined,
  overrides: PermissionOverrides | null,
): string[] {
  const base = new Set(role?.permissions ?? []);
  for (const p of overrides?.allow ?? []) base.add(p);
  for (const p of overrides?.deny ?? []) base.delete(p);
  return [...base];
}

export function UserAccessPanel({ canManage }: { canManage: boolean }) {
  const { companyId, user: currentUser, refreshKey } = useApp();
  const [view, setView] = React.useState<"users" | "roles">("users");
  const [data, setData] = React.useState<UserListResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");
  const [showInactive, setShowInactive] = React.useState(false);

  const [modalOpen, setModalOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<ManagedUser | null>(null);
  const [form, setForm] = React.useState<UserForm>(EMPTY_FORM);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  const [roleModalOpen, setRoleModalOpen] = React.useState(false);
  const [editingRole, setEditingRole] = React.useState<RoleRecord | null>(null);

  const load = React.useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    try {
      const response = await api.get<UserListResponse>(`/api/users${queryString({ companyId })}`);
      setData(response);
      setError(null);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  React.useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const roleByKey = React.useMemo(() => {
    const map = new Map<string, RoleRecord>();
    for (const r of data?.roles ?? []) map.set(r.key, r);
    return map;
  }, [data?.roles]);

  const openCreate = () => {
    const firstRole = data?.roles.find((role) => role.key === "ACCOUNTANT") ?? data?.roles[0];
    setEditing(null);
    setForm({
      ...EMPTY_FORM,
      roleKey: firstRole?.key ?? "",
      customPermissions: firstRole?.permissions ?? [],
      customColumns: firstRole?.allowedColumns ?? null,
    });
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (target: ManagedUser) => {
    const role = roleByKey.get(target.role.key);
    const hasCustom = Boolean(target.permissionOverrides || target.columnOverrides);
    setEditing(target);
    setForm({
      name: target.name,
      email: target.email,
      username: target.username ?? "",
      roleKey: target.role.key,
      isActive: target.isActive,
      storeIds: target.stores.map((store) => store.id),
      temporaryPassword: "",
      employeeId: target.employee?.id ?? "",
      useCustomOverrides: hasCustom,
      customPermissions: effectivePermissionsForRoleAndOverrides(role, target.permissionOverrides),
      customColumns: target.columnOverrides ?? role?.allowedColumns ?? null,
    });
    setFormError(null);
    setModalOpen(true);
  };

  const updateForm = <K extends keyof UserForm>(key: K, value: UserForm[K]) => {
    setForm((current) => {
      const next = { ...current, [key]: value };
      if (key === "roleKey" && typeof value === "string") {
        const nextRole = roleByKey.get(value);
        if (!current.useCustomOverrides && nextRole) {
          next.customPermissions = nextRole.permissions;
          next.customColumns = nextRole.allowedColumns;
        }
      }
      if (key === "employeeId" && typeof value === "string" && value) {
        const emp = data?.employees.find((e) => e.id === value);
        if (emp) {
          if (!editing && !current.name.trim()) next.name = emp.name;
          if (!editing && !current.email.trim() && emp.email) next.email = emp.email;
          if (emp.storeIds.length && current.storeIds.length === 0) {
            next.storeIds = emp.storeIds;
          }
        }
      }
      return next;
    });
    setFormError(null);
  };

  const toggleStore = (storeId: string) => {
    setForm((current) => ({
      ...current,
      storeIds: current.storeIds.includes(storeId)
        ? current.storeIds.filter((id) => id !== storeId)
        : [...current.storeIds, storeId],
    }));
    setFormError(null);
  };

  const buildOverridesPayload = () => {
    if (!form.useCustomOverrides) {
      return { permissionOverrides: null, columnOverrides: null };
    }
    const role = roleByKey.get(form.roleKey);
    const roleSet = new Set(role?.permissions ?? []);
    const customSet = new Set(form.customPermissions);
    const allow = form.customPermissions.filter((p) => !roleSet.has(p));
    const deny = [...roleSet].filter((p) => !customSet.has(p));
    const permissionOverrides = allow.length || deny.length ? { allow, deny } : null;
    const roleColsJson = JSON.stringify(role?.allowedColumns ?? null);
    const customColsJson = JSON.stringify(form.customColumns ?? null);
    const columnOverrides = roleColsJson === customColsJson ? null : form.customColumns;
    return { permissionOverrides, columnOverrides };
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!companyId) return;
    if (!editing && form.temporaryPassword.length < 12) {
      setFormError("Set a temporary password with at least 12 characters.");
      return;
    }
    if (form.roleKey && requiresStoreAssignment(form.roleKey) && form.storeIds.length === 0) {
      setFormError("Select at least one store for this role.");
      return;
    }

    setSaving(true);
    setFormError(null);
    const { permissionOverrides, columnOverrides } = buildOverridesPayload();
    try {
      if (editing) {
        await api.patch(`/api/users/${editing.id}`, {
          companyId,
          roleKey: form.roleKey,
          isActive: form.isActive,
          storeIds: form.storeIds,
          employeeId: form.employeeId || null,
          permissionOverrides,
          columnOverrides,
          ...(form.temporaryPassword ? { temporaryPassword: form.temporaryPassword } : {}),
        });
        toast.success("User access updated");
      } else {
        await api.post("/api/users", {
          companyId,
          name: form.name,
          email: form.email,
          username: form.username,
          roleKey: form.roleKey,
          storeIds: form.storeIds,
          employeeId: form.employeeId || null,
          permissionOverrides,
          columnOverrides,
          temporaryPassword: form.temporaryPassword,
        });
        toast.success("User created");
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setFormError(formatApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const deleteRole = async (role: RoleRecord) => {
    if (!window.confirm(`Delete custom role "${role.name}"?`)) return;
    try {
      await api.del(`/api/roles/${role.id}`);
      toast.success("Custom role deleted");
      await load();
    } catch (err) {
      toast.error(formatApiError(err));
    }
  };

  if (loading && !data) return <LoadingBlock />;
  if (!data) return <Alert tone="error">{error ?? "Unable to load users."}</Alert>;

  const allUsers = data.users;
  const activeCount = allUsers.filter((item) => item.isActive).length;
  const twoFactorCount = allUsers.filter((item) => item.twoFactorEnabled).length;
  const resetRequiredCount = allUsers.filter((item) => item.mustChangePassword).length;

  const q = search.trim().toLowerCase();
  const users = allUsers.filter((item) => {
    if (!showInactive && !item.isActive) return false;
    if (!q) return true;
    return [
      item.name,
      item.email,
      item.username ?? "",
      item.role.name,
      item.employee?.name ?? "",
      ...item.stores.map((store) => store.name),
    ]
      .join(" ")
      .toLowerCase()
      .includes(q);
  });

  const hasFilters = Boolean(search || showInactive);
  const clearFilters = () => {
    setSearch("");
    setShowInactive(false);
  };

  const availableEmployees = (data.employees ?? []).filter(
    (emp) => !emp.userId || emp.userId === editing?.id,
  );

  return (
    <div className="space-y-4">
      {error && <Alert tone="error">{error}</Alert>}

      <TabNav
        tabs={[
          { key: "users", label: "Users", count: allUsers.length },
          { key: "roles", label: "Roles & columns", count: data.roles.length },
        ]}
        active={view}
        onChange={(k) => setView(k as "users" | "roles")}
      />

      {view === "users" ? (
        <Card className="overflow-hidden">
          <CardHeader
            title="Users & access"
            action={
              canManage ? (
                <Button size="sm" onClick={openCreate}>
                  <Plus className="size-4" strokeWidth={1.75} /> Add user
                </Button>
              ) : undefined
            }
          />

          <div className="grid grid-cols-2 gap-3 border-b border-border bg-muted/20 px-5 py-3 sm:grid-cols-4">
            <div>
              <p className="text-xs text-muted-foreground">Total users</p>
              <p className="mt-0.5 text-sm font-medium text-foreground tabular-nums">{allUsers.length}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Active</p>
              <p className="mt-0.5 text-sm font-medium text-foreground tabular-nums">{activeCount}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">2FA enabled</p>
              <p className="mt-0.5 text-sm font-medium text-foreground tabular-nums">{twoFactorCount}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Reset required</p>
              <p className="mt-0.5 text-sm font-medium text-foreground tabular-nums">{resetRequiredCount}</p>
            </div>
          </div>

          <Table
            sheetTitle="Users & access"
            className="min-w-[1020px]"
            empty={
              users.length === 0 ? (
                <EmptyState
                  title={hasFilters ? "No users match these filters" : "No users yet"}
                  action={
                    hasFilters ? (
                      <Button variant="secondary" size="sm" onClick={clearFilters}>
                        Clear filters
                      </Button>
                    ) : canManage ? (
                      <Button size="sm" onClick={openCreate}>
                        <Plus className="size-4" /> Add user
                      </Button>
                    ) : undefined
                  }
                />
              ) : undefined
            }
            toolbar={
              <FilterBar active={hasFilters} onClear={clearFilters}>
                <FilterSearch value={search} onChange={setSearch} placeholder="Search users" ariaLabel="Search users" />
                <FilterDivider />
                <FilterPanel active={showInactive} onClear={() => setShowInactive(false)}>
                  <label className="flex min-h-10 cursor-pointer items-center gap-2 px-1 text-sm text-foreground">
                    <input
                      type="checkbox"
                      checked={showInactive}
                      onChange={(event) => setShowInactive(event.target.checked)}
                      className="size-4 rounded border-border accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                    Show inactive users
                  </label>
                </FilterPanel>
              </FilterBar>
            }
          >
            <thead>
              <tr>
                <Th>Name</Th>
                <Th>Email</Th>
                <Th>Username</Th>
                <Th>Role</Th>
                <Th>Employee link</Th>
                <Th>2FA</Th>
                <Th>Password</Th>
                <Th>Store access</Th>
                <Th>Last sign-in</Th>
                <Th>Status</Th>
                {canManage && <Th align="right" className="w-16">Actions</Th>}
              </tr>
            </thead>
            {users.length > 0 && (
              <tbody>
                {users.map((item) => {
                  const isSelf = item.id === currentUser.id;
                  const hasCustom = Boolean(item.permissionOverrides || item.columnOverrides);
                  return (
                    <tr key={item.id} className="hover:bg-muted/40">
                      <Td className="whitespace-nowrap font-medium text-foreground">{item.name}</Td>
                      <Td className="whitespace-nowrap text-xs text-muted-foreground">{item.email}</Td>
                      <Td className="whitespace-nowrap text-xs text-muted-foreground">{item.username || "—"}</Td>
                      <Td className="whitespace-nowrap text-xs text-foreground">
                        {item.role.name}
                        {hasCustom && <span className="ml-1.5 text-primary">· Custom</span>}
                      </Td>
                      <Td className="whitespace-nowrap text-xs text-muted-foreground">{item.employee?.name ?? "—"}</Td>
                      <Td className="whitespace-nowrap text-xs text-muted-foreground">{item.twoFactorEnabled ? "On" : "Off"}</Td>
                      <Td className="whitespace-nowrap text-xs text-muted-foreground">
                        {item.mustChangePassword ? "Reset required" : "Set"}
                      </Td>
                      <Td>
                        <span className="block max-w-[200px] truncate text-xs text-muted-foreground">
                          {item.stores.length ? item.stores.map((store) => store.name).join(", ") : "All stores"}
                        </span>
                      </Td>
                      <Td className="whitespace-nowrap text-xs text-muted-foreground">{formatLastLogin(item.lastLoginAt)}</Td>
                      <Td><StatusBadge status={item.isActive ? "ACTIVE" : "INACTIVE"} /></Td>
                      {canManage && (
                        <Td align="right">
                          <RowActions label={`Open actions for ${item.name}`}>
                            <DropdownMenuLabel>Access actions</DropdownMenuLabel>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onSelect={() => openEdit(item)} disabled={isSelf}>
                              {isSelf ? "Edit your access from Profile" : "Edit user access"}
                            </DropdownMenuItem>
                          </RowActions>
                        </Td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            )}
          </Table>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <CardHeader
            title="Roles & column permissions"
            action={
              canManage ? (
                <Button
                  size="sm"
                  onClick={() => {
                    setEditingRole(null);
                    setRoleModalOpen(true);
                  }}
                >
                  <Plus className="size-4" strokeWidth={1.75} /> New custom role
                </Button>
              ) : undefined
            }
          />
          <Table>
            <thead>
              <tr>
                <Th>Role</Th>
                <Th>Type</Th>
                <Th align="right">Users</Th>
                <Th align="right">Permissions</Th>
                <Th>Column rules</Th>
                {canManage && <Th align="right" className="w-16">Actions</Th>}
              </tr>
            </thead>
            <tbody>
              {data.roles.map((role) => {
                const isDeveloper = role.key === ROLE_KEYS.SUPER_ADMIN;
                const restrictedTables = role.allowedColumns ? Object.keys(role.allowedColumns).length : 0;
                return (
                  <tr key={role.id} className="hover:bg-muted/40">
                    <Td>
                      <div className="font-medium text-foreground">{role.name}</div>
                      {role.description && <div className="mt-0.5 text-xs text-muted-foreground">{role.description}</div>}
                    </Td>
                    <Td className="whitespace-nowrap text-xs text-muted-foreground">
                      {role.isSystem ? "System" : "Custom"}
                    </Td>
                    <Td align="right" className="tabular-nums text-xs">{role.userCount}</Td>
                    <Td align="right" className="tabular-nums text-xs">
                      {isDeveloper ? "All" : role.permissions.length}
                    </Td>
                    <Td className="whitespace-nowrap text-xs text-muted-foreground">
                      {restrictedTables > 0 ? `${restrictedTables} table${restrictedTables === 1 ? "" : "s"} restricted` : "All columns"}
                    </Td>
                    {canManage && (
                      <Td align="right">
                        {isDeveloper ? (
                          <span className="text-xs text-muted-foreground">Protected</span>
                        ) : (
                          <RowActions label={`Open actions for ${role.name}`}>
                            <DropdownMenuLabel>Role actions</DropdownMenuLabel>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              onSelect={() => {
                                setEditingRole(role);
                                setRoleModalOpen(true);
                              }}
                            >
                              Edit permissions & columns
                            </DropdownMenuItem>
                            {!role.isSystem && (
                              <DropdownMenuItem
                                disabled={role.userCount > 0}
                                onSelect={() => void deleteRole(role)}
                                className="text-danger focus:bg-destructive/10 focus:text-danger"
                              >
                                {role.userCount > 0 ? "Reassign users to delete" : "Delete custom role"}
                              </DropdownMenuItem>
                            )}
                          </RowActions>
                        )}
                      </Td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </Card>
      )}

      <Modal
        open={modalOpen}
        onClose={() => !saving && setModalOpen(false)}
        title={editing ? `Edit access · ${editing.name}` : "Add user"}
        width="xl"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setModalOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" form="user-access-form" size="sm" loading={saving}>
              {editing ? "Save access" : "Add user"}
            </Button>
          </>
        }
      >
        <form id="user-access-form" onSubmit={save} className="space-y-4">
          {formError && <Alert tone="error">{formError}</Alert>}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Role">
              <Select value={form.roleKey} onChange={(event) => updateForm("roleKey", event.target.value)}>
                {(data.roles ?? []).map((role) => (
                  <option key={role.key} value={role.key}>
                    {role.name}{role.isSystem ? "" : " (Custom)"}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Link employee profile" hint="Optional · lets user manage own details & cash">
              <Select value={form.employeeId} onChange={(event) => updateForm("employeeId", event.target.value)}>
                <option value="">No employee link</option>
                {availableEmployees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name} ({emp.employeeNumber})
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          {editing ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name"><Input value={form.name} disabled /></Field>
              <Field label="Email"><Input value={form.email} disabled /></Field>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name"><Input autoComplete="name" required maxLength={120} value={form.name} onChange={(event) => updateForm("name", event.target.value)} /></Field>
              <Field label="Email"><Input type="email" autoComplete="email" required maxLength={254} value={form.email} onChange={(event) => updateForm("email", event.target.value)} /></Field>
              <Field label="Username" hint="Optional">
                <Input autoComplete="username" maxLength={32} value={form.username} onChange={(event) => updateForm("username", event.target.value)} />
              </Field>
              <Field label="Temporary password" hint="Minimum 12 characters">
                <Input type="password" autoComplete="new-password" minLength={12} maxLength={256} required={!editing} value={form.temporaryPassword} onChange={(event) => updateForm("temporaryPassword", event.target.value)} />
              </Field>
            </div>
          )}

          {editing && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="New temporary password" hint="Leave blank to keep current">
                <Input type="password" autoComplete="new-password" minLength={12} maxLength={256} value={form.temporaryPassword} onChange={(event) => updateForm("temporaryPassword", event.target.value)} />
              </Field>
              <Field label="Account status">
                <Select value={form.isActive ? "active" : "inactive"} onChange={(event) => updateForm("isActive", event.target.value === "active")}>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </Select>
              </Field>
            </div>
          )}

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-foreground">Store access</legend>
            <p className="text-xs text-muted-foreground">
              {form.roleKey && requiresStoreAssignment(form.roleKey) ? "Select at least one store." : "Leave unchecked for all stores."}
            </p>
            {data.stores.length ? (
              <div className="max-h-40 divide-y divide-border/60 overflow-y-auto rounded-lg border border-border px-3">
                {data.stores.map((store) => (
                  <label key={store.id} className="flex min-h-9 cursor-pointer items-center gap-3 py-1.5 text-sm hover:text-foreground">
                    <input
                      type="checkbox"
                      checked={form.storeIds.includes(store.id)}
                      onChange={() => toggleStore(store.id)}
                      className="size-4 shrink-0 rounded border-border accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                    <span>{store.name}</span>
                  </label>
                ))}
              </div>
            ) : (
              <p className="rounded-lg border border-border px-3 py-3 text-sm text-muted-foreground">No active stores.</p>
            )}
          </fieldset>

          {form.roleKey !== ROLE_KEYS.SUPER_ADMIN && (
            <div className="rounded-lg border border-border p-3 space-y-3">
              <label className="flex cursor-pointer items-center justify-between gap-3 text-sm font-medium text-foreground">
                <span className="inline-flex items-center gap-2">
                  <Shield className="size-4 text-muted-foreground" strokeWidth={1.5} />
                  Customize permissions & visible columns for this user
                </span>
                <input
                  type="checkbox"
                  checked={form.useCustomOverrides}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    const role = roleByKey.get(form.roleKey);
                    setForm((prev) => ({
                      ...prev,
                      useCustomOverrides: checked,
                      customPermissions: checked && !prev.customPermissions.length ? role?.permissions ?? [] : prev.customPermissions,
                      customColumns: checked && prev.customColumns === null ? role?.allowedColumns ?? null : prev.customColumns,
                    }));
                  }}
                  className="size-4 rounded border-border accent-primary"
                />
              </label>
              {form.useCustomOverrides && (
                <PermissionAndColumnEditor
                  permissionGroups={data.permissionGroups}
                  columnCatalog={data.columnCatalog}
                  selectedPermissions={form.customPermissions}
                  onPermissionsChange={(next) => setForm((prev) => ({ ...prev, customPermissions: next }))}
                  allowedColumns={form.customColumns}
                  onColumnsChange={(next) => setForm((prev) => ({ ...prev, customColumns: next }))}
                />
              )}
            </div>
          )}
        </form>
      </Modal>

      <RoleEditorModal
        open={roleModalOpen}
        onClose={() => setRoleModalOpen(false)}
        role={editingRole}
        permissionGroups={data.permissionGroups}
        columnCatalog={data.columnCatalog}
        onSaved={() => void load()}
      />
    </div>
  );
}
