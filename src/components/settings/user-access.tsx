"use client";

import { requiresStoreAssignment } from "@/lib/auth/access";

import * as React from "react";
import { Plus } from "lucide-react";
import { FilterBar, FilterDivider, FilterPanel, FilterSearch } from "@/components/filter-panel";
import { Alert, Button, Card, CardHeader, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, EmptyState, Field, Input, LoadingBlock, Modal, RowActions, Select, StatusBadge, Table, Td, Th, toast } from "@/components/ui";
import { RoleAccessPreview } from "@/components/settings/access-summary";
import { api, formatApiError, queryString } from "@/lib/client";
import { useApp } from "@/components/providers";

interface ManagedUser {
  id: string;
  name: string;
  email: string;
  username: string | null;
  isActive: boolean;
  mustChangePassword: boolean;
  twoFactorEnabled: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  role: { key: string; name: string; description: string | null };
  stores: { id: string; name: string }[];
}

interface StoreOption { id: string; name: string }
interface RoleOption { key: string; name: string; description: string }
interface UserListResponse { users: ManagedUser[]; stores: StoreOption[]; roles: RoleOption[] }

interface UserForm {
  name: string;
  email: string;
  username: string;
  roleKey: string;
  isActive: boolean;
  storeIds: string[];
  temporaryPassword: string;
}

const EMPTY_FORM: UserForm = {
  name: "",
  email: "",
  username: "",
  roleKey: "ACCOUNTANT",
  isActive: true,
  storeIds: [],
  temporaryPassword: "",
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

export function UserAccessPanel({ canManage }: { canManage: boolean }) {
  const { companyId, user: currentUser, refreshKey } = useApp();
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

  React.useEffect(() => { void load(); }, [load, refreshKey]);

  const openCreate = () => {
    const firstRole = data?.roles.find((role) => role.key === "ACCOUNTANT")?.key ?? data?.roles[0]?.key ?? "";
    setEditing(null);
    setForm({ ...EMPTY_FORM, roleKey: firstRole });
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (target: ManagedUser) => {
    setEditing(target);
    setForm({
      name: target.name,
      email: target.email,
      username: target.username ?? "",
      roleKey: target.role.key,
      isActive: target.isActive,
      storeIds: target.stores.map((store) => store.id),
      temporaryPassword: "",
    });
    setFormError(null);
    setModalOpen(true);
  };

  const updateForm = <K extends keyof UserForm>(key: K, value: UserForm[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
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

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!companyId) return;
    if (!editing && form.temporaryPassword.length < 12) {
      setFormError("Set a temporary password with at least 12 characters.");
      return;
    }
    if (form.roleKey && requiresStoreAssignment(form.roleKey as import("@/lib/constants").RoleKey) && form.storeIds.length === 0) {
      setFormError("Select at least one store for a store manager.");
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      if (editing) {
        const changes = {
          companyId,
          roleKey: form.roleKey,
          isActive: form.isActive,
          storeIds: form.storeIds,
          ...(form.temporaryPassword ? { temporaryPassword: form.temporaryPassword } : {}),
        };
        await api.patch(`/api/users/${editing.id}`, changes);
        toast.success("User access updated");
      } else {
        await api.post("/api/users", {
          companyId,
          name: form.name,
          email: form.email,
          username: form.username || undefined,
          roleKey: form.roleKey,
          storeIds: form.storeIds,
          temporaryPassword: form.temporaryPassword,
        });
        toast.success("User added");
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setFormError(formatApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const allUsers = data?.users ?? [];
  const activeCount = allUsers.filter((item) => item.isActive).length;
  const twoFactorCount = allUsers.filter((item) => item.twoFactorEnabled).length;
  const resetRequiredCount = allUsers.filter((item) => item.mustChangePassword).length;

  const users = allUsers.filter((item) => {
    if (!showInactive && !item.isActive) return false;
    const query = search.trim().toLowerCase();
    return !query || [item.name, item.email, item.username ?? "", item.role.name].some((value) => value.toLowerCase().includes(query));
  });

  const hasFilters = Boolean(search || showInactive);
  const clearFilters = () => {
    setSearch("");
    setShowInactive(false);
  };

  if (loading && !data) return <LoadingBlock />;
  if (!data) return <Alert tone="error">{error ?? "User access could not be loaded."}</Alert>;

  return (
    <div className="space-y-4">
      {error && <Alert tone="error">{error}</Alert>}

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
          className="min-w-[960px]"
          toolbar={
            <FilterBar active={hasFilters} onClear={clearFilters}>
              <FilterSearch
                value={search}
                onChange={setSearch}
                placeholder="Search users"
                ariaLabel="Search users"
              />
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
              <Th>2FA</Th>
              <Th>Password</Th>
              <Th>Store access</Th>
              <Th>Last sign-in</Th>
              <Th>Status</Th>
              {canManage && <Th align="right" className="w-16">Actions</Th>}
            </tr>
          </thead>
          <tbody>
            {users.length === 0 ? (
              <tr>
                <td colSpan={canManage ? 10 : 9} className="p-0">
                  <EmptyState
                    title={hasFilters ? "No users match these filters" : "No users yet"}
                    action={
                      hasFilters ? (
                        <Button variant="secondary" size="sm" onClick={clearFilters}>Clear filters</Button>
                      ) : canManage ? (
                        <Button size="sm" onClick={openCreate}><Plus className="size-4" /> Add user</Button>
                      ) : undefined
                    }
                  />
                </td>
              </tr>
            ) : users.map((item) => {
                const isSelf = item.id === currentUser.id;
                return (
                  <tr key={item.id} className="transition-colors hover:bg-muted/30">
                    <Td className="whitespace-nowrap font-medium text-foreground">
                      {item.name}
                      {isSelf && <span className="ml-2 text-xs font-normal text-muted-foreground">You</span>}
                    </Td>
                    <Td className="whitespace-nowrap text-xs text-muted-foreground">{item.email}</Td>
                    <Td className="whitespace-nowrap text-xs text-muted-foreground">{item.username || "—"}</Td>
                    <Td className="whitespace-nowrap text-sm">{item.role.name}</Td>
                    <Td>
                      {item.twoFactorEnabled ? (
                        <StatusBadge status="ACTIVE" label="On" />
                      ) : (
                        <span className="text-xs text-muted-foreground">Off</span>
                      )}
                    </Td>
                    <Td>
                      {item.mustChangePassword ? (
                        <StatusBadge status="PENDING" label="Reset required" />
                      ) : (
                        <span className="text-xs text-muted-foreground">Current</span>
                      )}
                    </Td>
                    <Td className="max-w-52">
                      <span className="line-clamp-2 text-sm text-muted-foreground">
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
        </Table>
      </Card>

      <Modal
        open={modalOpen}
        onClose={() => !saving && setModalOpen(false)}
        title={editing ? `Edit access · ${editing.name}` : "Add user"}
        width="lg"
        footer={(
          <>
            <Button variant="ghost" size="sm" onClick={() => setModalOpen(false)} disabled={saving}>Cancel</Button>
            <Button type="submit" form="user-access-form" size="sm" loading={saving}>
              {editing ? "Save access" : "Add user"}
            </Button>
          </>
        )}
      >
        <form id="user-access-form" onSubmit={save} className="space-y-4">
          {formError && <Alert tone="error">{formError}</Alert>}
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
            <Field label="New temporary password" hint="Leave blank to keep current">
              <Input type="password" autoComplete="new-password" minLength={12} maxLength={256} value={form.temporaryPassword} onChange={(event) => updateForm("temporaryPassword", event.target.value)} />
            </Field>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Role">
              <Select value={form.roleKey} onChange={(event) => updateForm("roleKey", event.target.value)}>
                {(data.roles ?? []).map((role) => <option key={role.key} value={role.key}>{role.name}</option>)}
              </Select>
            </Field>
            {editing && (
              <Field label="Account status">
                <Select value={form.isActive ? "active" : "inactive"} onChange={(event) => updateForm("isActive", event.target.value === "active")}>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </Select>
              </Field>
            )}
          </div>

          {form.roleKey && <RoleAccessPreview roleKey={form.roleKey} />}

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-foreground">Store access</legend>
            <p className="text-xs text-muted-foreground">
              {form.roleKey && requiresStoreAssignment(form.roleKey as import("@/lib/constants").RoleKey) ? "Select at least one store." : "Leave unchecked for all stores."}
            </p>
            {data.stores.length ? (
              <div className="max-h-48 divide-y divide-border/60 overflow-y-auto rounded-lg border border-border px-3">
                {data.stores.map((store) => (
                  <label key={store.id} className="flex min-h-10 cursor-pointer items-center gap-3 py-2 text-sm hover:text-foreground">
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
        </form>
      </Modal>
    </div>
  );
}
