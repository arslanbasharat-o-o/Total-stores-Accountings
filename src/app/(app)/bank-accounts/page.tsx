"use client";

import * as React from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { Plus } from "lucide-react";
import { api, formatApiError, queryString } from "@/lib/client";
import { centsToMajorString, parseAmountToCents } from "@/lib/money";
import { PERMISSIONS } from "@/lib/constants";
import { hasPermission } from "@/lib/auth/access";
import { useApp } from "@/components/providers";
import { FilterBar, FilterDivider, FilterPanel, FilterSearch } from "@/components/filter-panel";
import { StateStoreFilter, type StoreFilterOption } from "@/components/state-store-filter";
import { stateCode } from "@/lib/us-states";
import {
  Alert,
  Button,
  Card,
  DataTable,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  Field,
  Input,
  LoadingBar,
  LoadingBlock,
  Modal,
  PageHeader,
  RowActions,
  Select,
  StatCard,
  StatusBadge,
  TableSkeleton,
  Textarea,
  toast,
} from "@/components/ui";

interface BankAccountRow {
  id: string;
  institution: string;
  nickname: string;
  type: "CHECKING" | "SAVINGS" | "CREDIT_CARD" | "DEBIT_CARD" | "OTHER";
  maskedNumber: string;
  last4: string;
  currency: string;
  openingBalanceCents: number | null;
  storeId: string | null;
  store: { id: string; name: string } | null;
  notes: string | null;
  active: boolean;
  _count: {
    statements: number;
    transactions: number;
    payments: number;
  };
}

interface AccountFormState {
  nickname: string;
  institution: string;
  last4: string;
  type: BankAccountRow["type"];
  storeId: string;
  openingBalance: string;
  notes: string;
  active: boolean;
}

const ACCOUNT_TYPES: { value: BankAccountRow["type"]; label: string }[] = [
  { value: "CHECKING", label: "Checking" },
  { value: "SAVINGS", label: "Savings" },
  { value: "CREDIT_CARD", label: "Credit card" },
  { value: "DEBIT_CARD", label: "Debit card" },
  { value: "OTHER", label: "Other" },
];

const TYPE_LABELS: Record<string, string> = Object.fromEntries(
  ACCOUNT_TYPES.map((item) => [item.value, item.label]),
);

function emptyForm(): AccountFormState {
  return {
    nickname: "",
    institution: "",
    last4: "",
    type: "CHECKING",
    storeId: "",
    openingBalance: "",
    notes: "",
    active: true,
  };
}

function formFromRow(row: BankAccountRow): AccountFormState {
  return {
    nickname: row.nickname,
    institution: row.institution,
    last4: row.last4,
    type: row.type,
    storeId: row.storeId ?? "",
    openingBalance: row.openingBalanceCents === null ? "" : centsToMajorString(row.openingBalanceCents),
    notes: row.notes ?? "",
    active: row.active,
  };
}

export default function BankAccountsPage() {
  const { companyId, user, refreshKey } = useApp();
  const canManage = hasPermission(user, PERMISSIONS.BANKACCOUNT_MANAGE);
  const canViewStatements = hasPermission(user, PERMISSIONS.STATEMENT_VIEW);

  const [rows, setRows] = React.useState<BankAccountRow[]>([]);
  const [stores, setStores] = React.useState<StoreFilterOption[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [search, setSearch] = React.useState("");
  const [storeState, setStoreState] = React.useState("");
  const [storeId, setStoreId] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("");

  const [modalOpen, setModalOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<BankAccountRow | null>(null);
  const [form, setForm] = React.useState<AccountFormState>(emptyForm);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (!companyId) return;
    api
      .get<StoreFilterOption[]>(`/api/stores${queryString({ companyId })}`)
      .then(setStores)
      .catch(() => setStores([]));
  }, [companyId]);

  const load = React.useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    try {
      const list = await api.get<BankAccountRow[]>(`/api/bank-accounts${queryString({ companyId })}`);
      setRows(list);
      setError(null);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    if (refreshKey > 0) void load();
  }, [refreshKey, load]);

  if (!companyId) return <LoadingBlock />;

  const storeStateMap = new Map(stores.map((s) => [s.id, stateCode(s.state)]));
  const q = search.trim().toLowerCase();
  const filteredRows = rows.filter((row) => {
    if (storeId && row.storeId !== storeId) return false;
    if (storeState && !storeId && (!row.storeId || storeStateMap.get(row.storeId) !== storeState)) return false;
    if (statusFilter === "ACTIVE" && !row.active) return false;
    if (statusFilter === "INACTIVE" && row.active) return false;
    if (!q) return true;
    return (
      row.nickname.toLowerCase().includes(q) ||
      row.institution.toLowerCase().includes(q) ||
      row.last4.toLowerCase().includes(q) ||
      (row.store?.name ?? "").toLowerCase().includes(q)
    );
  });

  const hasFilters = Boolean(search || storeState || storeId || statusFilter);
  const clearFilters = () => {
    setSearch("");
    setStoreState("");
    setStoreId("");
    setStatusFilter("");
  };

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm());
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (row: BankAccountRow) => {
    setEditing(row);
    setForm(formFromRow(row));
    setFormError(null);
    setModalOpen(true);
  };

  const closeModal = () => {
    if (saving) return;
    setModalOpen(false);
    setFormError(null);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!companyId || saving) return;
    setFormError(null);

    if (!form.nickname.trim() || !form.institution.trim()) {
      setFormError("Account name and bank institution are required.");
      return;
    }
    const last4 = form.last4.trim();
    if (!/^\d{4}$/.test(last4)) {
      setFormError("Last four digits must be exactly 4 numbers.");
      return;
    }

    let openingBalanceCents: number | null = null;
    if (form.openingBalance.trim()) {
      try {
        openingBalanceCents = parseAmountToCents(form.openingBalance);
      } catch (err) {
        setFormError(formatApiError(err));
        return;
      }
    }

    setSaving(true);
    try {
      const payload = {
        nickname: form.nickname.trim(),
        institution: form.institution.trim(),
        last4,
        type: form.type,
        storeId: form.storeId || null,
        openingBalanceCents,
        notes: form.notes.trim() || null,
      };
      if (editing) {
        await api.patch(`/api/bank-accounts/${editing.id}`, { ...payload, active: form.active });
        toast.success(`Updated ${payload.nickname}`);
      } else {
        await api.post("/api/bank-accounts", { companyId, ...payload });
        toast.success(`Added ${payload.nickname}`);
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      const msg = formatApiError(err);
      setFormError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const activeCount = rows.filter((row) => row.active).length;
  const statementCount = rows.reduce((sum, row) => sum + row._count.statements, 0);
  const paymentCount = rows.reduce((sum, row) => sum + row._count.payments, 0);

  const columns: ColumnDef<BankAccountRow, unknown>[] = [
    {
      accessorKey: "nickname",
      header: "Account",
      cell: ({ row }) => (
        <span className="whitespace-nowrap font-medium text-foreground">{row.original.nickname}</span>
      ),
    },
    {
      accessorKey: "institution",
      header: "Bank",
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-xs text-muted-foreground">{row.original.institution}</span>
      ),
    },
    {
      accessorKey: "last4",
      header: "Account #",
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
          ••••{row.original.last4}
        </span>
      ),
    },
    {
      accessorKey: "type",
      header: "Type",
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-xs text-muted-foreground">
          {TYPE_LABELS[row.original.type] ?? row.original.type}
        </span>
      ),
    },
    {
      id: "store",
      accessorFn: (r) => r.store?.name ?? "All stores",
      header: "Store",
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-xs text-muted-foreground">
          {row.original.store?.name ?? "All stores"}
        </span>
      ),
    },
    {
      id: "statements",
      accessorFn: (r) => r._count.statements,
      header: "Statements",
      meta: { align: "right" },
      cell: ({ row }) => row.original._count.statements,
    },
    {
      accessorKey: "active",
      header: "Status",
      cell: ({ row }) => <StatusBadge status={row.original.active ? "ACTIVE" : "INACTIVE"} />,
    },
    {
      id: "actions",
      header: "Actions",
      enableSorting: false,
      enableHiding: false,
      meta: { align: "right", width: "4rem" },
      cell: ({ row }) =>
        canViewStatements || canManage ? (
          <RowActions label={`Open actions for ${row.original.nickname}`}>
            <DropdownMenuLabel>Bank account actions</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {canViewStatements && (
              <DropdownMenuItem asChild>
                <Link href={`/bank-statements?bankAccountId=${encodeURIComponent(row.original.id)}`}>View statements</Link>
              </DropdownMenuItem>
            )}
            {canManage && <DropdownMenuItem onSelect={() => openEdit(row.original)}>Edit account</DropdownMenuItem>}
          </RowActions>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Bank accounts"
        actions={
          canManage ? (
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" strokeWidth={1.5} /> Add bank account
            </Button>
          ) : undefined
        }
      />

      {error && (
        <Alert tone="error" className="mb-4">
          {error}
        </Alert>
      )}

      <div className="ui-kpi-grid mb-6 grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatCard
          label="Bank accounts"
          value={rows.length}
          active={!statusFilter}
          onClick={() => setStatusFilter("")}
        />
        <StatCard
          label="Active"
          value={activeCount}
          tone="success"
          active={statusFilter === "ACTIVE"}
          onClick={() => setStatusFilter((cur) => (cur === "ACTIVE" ? "" : "ACTIVE"))}
        />
        <StatCard label="Statements" value={statementCount} href="/bank-statements" />
        <StatCard label="Payments recorded" value={paymentCount} href="/payments?tab=recorded" />
      </div>

      <Card className="overflow-hidden">
        <LoadingBar active={loading && rows.length > 0} />
        {loading && rows.length === 0 ? (
          <TableSkeleton rows={5} columns={6} />
        ) : (
          <DataTable
            tableKey="bank_accounts"
            ariaLabel="Bank accounts"
            data={filteredRows}
            columns={columns}
            stickyHeader
            stickyFirstColumn
            emptyTitle={hasFilters ? "No bank accounts match these filters" : "No bank accounts yet"}
            emptyAction={
              hasFilters ? (
                <Button variant="secondary" onClick={clearFilters}>
                  Clear filters
                </Button>
              ) : canManage ? (
                <Button onClick={openCreate}>Add bank account</Button>
              ) : undefined
            }
            toolbar={
              <FilterBar active={hasFilters} onClear={clearFilters}>
                <FilterSearch
                  value={search}
                  onChange={setSearch}
                  placeholder="Search accounts"
                  ariaLabel="Search bank accounts"
                />
                <FilterDivider />
                <StateStoreFilter
                  stores={stores}
                  state={storeState}
                  storeId={storeId}
                  onStateChange={setStoreState}
                  onStoreChange={setStoreId}
                />
                <FilterDivider />
                <FilterPanel active={Boolean(statusFilter)} onClear={() => setStatusFilter("")}>
                  <Select
                    value={statusFilter}
                    onChange={(event) => setStatusFilter(event.target.value)}
                    className="h-10 w-auto text-sm"
                    aria-label="Filter by status"
                  >
                    <option value="">All statuses</option>
                    <option value="ACTIVE">Active</option>
                    <option value="INACTIVE">Inactive</option>
                  </Select>
                </FilterPanel>
              </FilterBar>
            }
          />
        )}
      </Card>

      <Modal
        open={modalOpen}
        onClose={closeModal}
        title={editing ? "Edit bank account" : "Add bank account"}
        width="lg"
        footer={
          <>
            <Button variant="secondary" onClick={closeModal} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" form="bank-account-form" loading={saving} disabled={saving}>
              {editing ? "Save changes" : "Add bank account"}
            </Button>
          </>
        }
      >
        <form id="bank-account-form" onSubmit={submit} className="space-y-4">
          {formError && <Alert tone="error">{formError}</Alert>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Account name">
              <Input
                value={form.nickname}
                onChange={(event) => setForm((f) => ({ ...f, nickname: event.target.value }))}
                placeholder="e.g. Main Operating"
                required
              />
            </Field>
            <Field label="Bank institution">
              <Input
                value={form.institution}
                onChange={(event) => setForm((f) => ({ ...f, institution: event.target.value }))}
                placeholder="e.g. Chase"
                required
              />
            </Field>
            <Field label="Last 4 digits">
              <Input
                value={form.last4}
                onChange={(event) => setForm((f) => ({ ...f, last4: event.target.value.replace(/\D/g, "").slice(0, 4) }))}
                placeholder="1234"
                inputMode="numeric"
                maxLength={4}
                required
              />
            </Field>
            <Field label="Account type">
              <Select
                value={form.type}
                onChange={(event) => setForm((f) => ({ ...f, type: event.target.value as BankAccountRow["type"] }))}
              >
                {ACCOUNT_TYPES.map((type) => (
                  <option key={type.value} value={type.value}>
                    {type.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Store">
              <Select
                value={form.storeId}
                onChange={(event) => setForm((f) => ({ ...f, storeId: event.target.value }))}
              >
                <option value="">All stores (company account)</option>
                {stores.map((store) => (
                  <option key={store.id} value={store.id}>
                    {store.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Opening balance">
              <Input
                value={form.openingBalance}
                onChange={(event) => setForm((f) => ({ ...f, openingBalance: event.target.value }))}
                placeholder="0.00"
                inputMode="decimal"
              />
            </Field>
          </div>
          <Field label="Notes">
            <Textarea
              value={form.notes}
              onChange={(event) => setForm((f) => ({ ...f, notes: event.target.value }))}
            />
          </Field>
          {editing && (
            <label className="flex items-center gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(event) => setForm((f) => ({ ...f, active: event.target.checked }))}
                className="size-5 shrink-0 rounded border-border bg-input shadow-neu-inset accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              Active
            </label>
          )}
        </form>
      </Modal>
    </div>
  );
}
