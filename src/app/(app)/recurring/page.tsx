"use client";

import { FilterBar, FilterDivider, FilterPanel, FilterSearch } from "@/components/filter-panel";
import { StateStoreFilter } from "@/components/state-store-filter";
import { stateCode } from "@/lib/us-states";
import * as React from "react";
import { api, formatApiError, queryString } from "@/lib/client";
import { useApp } from "@/components/providers";
import { SpreadsheetImportButton } from "@/components/imports/spreadsheet-import-button";
import { PeriodPicker, usePeriod } from "@/components/period-picker";
import { hasPermission } from "@/lib/auth/access";
import { PERMISSIONS, PAYMENT_METHOD_LABELS } from "@/lib/constants";
import { centsToMajorString, parseAmountToCents } from "@/lib/money";
import { formatDate, toDateInput } from "@/lib/dates";
import {
  Alert,
  Button,
  Card,
  CardHeader,
  DatePicker,
  EmptyState,
  Field,
  Input,
  LoadingBlock,
  Modal,
  Money,
  PageHeader,
  Select,
  StatusBadge,
  Table,
  Td,
  Textarea,
  Th,
  toast,
} from "@/components/ui";

interface StoreOption {
  id: string;
  name: string;
  state?: string | null;
}

interface CategoryOption {
  id: string;
  name: string;
  code: string;
}

interface VendorOption {
  id: string;
  name: string;
  code: string;
}

interface BankAccountOption {
  id: string;
  nickname: string;
  institution: string;
  last4: string;
}

interface RecurringTemplate {
  id: string;
  name: string;
  expenseType: string;
  defaultAmountCents: number | null;
  frequency: string;
  dueDay: number;
  startDate: string;
  endDate: string | null;
  paymentMethod: string | null;
  accountReference: string | null;
  expectedDescription: string | null;
  notes: string | null;
  active: boolean;
  store: { id: string; name: string; state?: string | null; };
  category: { id: string; name: string; code: string; };
  vendor: { id: string; name: string; } | null;
  bankAccount: { id: string; nickname: string; last4: string; } | null;
}

interface GenerateResult {
  created: number;
  skippedExisting: number;
  skippedInactive: number;
  templatesProcessed: number;
}

const EXPENSE_TYPES: { value: string; label: string; }[] = [
  { value: "FIXED", label: "Fixed" },
  { value: "VARIABLE", label: "Varies" },
  { value: "ONE_TIME", label: "One-time" },
];

const FREQUENCIES: { value: string; label: string; }[] = [
  { value: "MONTHLY", label: "Monthly" },
  { value: "QUARTERLY", label: "Every 3 months" },
  { value: "SEMI_ANNUAL", label: "Every 6 months" },
  { value: "ANNUAL", label: "Yearly" },
  { value: "WEEKLY", label: "Weekly" },
];

const FREQUENCY_LABELS: Record<string, string> = Object.fromEntries(
  FREQUENCIES.map((f) => [f.value, f.label]),
);
const EXPENSE_TYPE_LABELS: Record<string, string> = Object.fromEntries(
  EXPENSE_TYPES.map((t) => [t.value, t.label]),
);

interface FormState {
  storeId: string;
  categoryId: string;
  vendorId: string;
  bankAccountId: string;
  name: string;
  expenseType: string;
  defaultAmount: string;
  frequency: string;
  dueDay: string;
  startDate: string;
  endDate: string;
  paymentMethod: string;
  accountReference: string;
  expectedDescription: string;
  notes: string;
  active: boolean;
}

function emptyForm(storeId = ""): FormState {
  return {
    storeId,
    categoryId: "",
    vendorId: "",
    bankAccountId: "",
    name: "",
    expenseType: "FIXED",
    defaultAmount: "",
    frequency: "MONTHLY",
    dueDay: "10",
    startDate: toDateInput(new Date()),
    endDate: "",
    paymentMethod: "",
    accountReference: "",
    expectedDescription: "",
    notes: "",
    active: true,
  };
}

function formFromTemplate(t: RecurringTemplate): FormState {
  return {
    storeId: t.store.id,
    categoryId: t.category.id,
    vendorId: t.vendor?.id ?? "",
    bankAccountId: t.bankAccount?.id ?? "",
    name: t.name,
    expenseType: t.expenseType,
    defaultAmount: t.defaultAmountCents === null ? "" : centsToMajorString(t.defaultAmountCents),
    frequency: t.frequency,
    dueDay: String(t.dueDay),
    startDate: toDateInput(t.startDate),
    endDate: t.endDate ? toDateInput(t.endDate) : "",
    paymentMethod: t.paymentMethod ?? "",
    accountReference: t.accountReference ?? "",
    expectedDescription: t.expectedDescription ?? "",
    notes: t.notes ?? "",
    active: t.active,
  };
}

export default function RecurringPage() {
  const { companyId, user, refreshKey } = useApp();
  const canManage = hasPermission(user, PERMISSIONS.RECURRING_MANAGE);

  const [stores, setStores] = React.useState<StoreOption[]>([]);
  const [categories, setCategories] = React.useState<CategoryOption[]>([]);
  const [vendors, setVendors] = React.useState<VendorOption[]>([]);
  const [bankAccounts, setBankAccounts] = React.useState<BankAccountOption[]>([]);

  const [storeState, setStoreState] = React.useState("");
  const [storeId, setStoreId] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("");
  const [rows, setRows] = React.useState<RecurringTemplate[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [modalOpen, setModalOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<RecurringTemplate | null>(null);
  const [form, setForm] = React.useState<FormState>(emptyForm());
  const [formError, setFormError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  const [genPeriod, setGenPeriod] = usePeriod();
  const [genLoading, setGenLoading] = React.useState(false);
  const [genError, setGenError] = React.useState<string | null>(null);
  const [genResult, setGenResult] = React.useState<GenerateResult | null>(null);

  // Load option lists when the company changes.
  React.useEffect(() => {
    if (!companyId) return;
    Promise.all([
      api.get<StoreOption[]>(`/api/stores?companyId=${companyId}`).catch(() => []),
      api.get<CategoryOption[]>("/api/categories").catch(() => []),
      api.get<VendorOption[]>(`/api/vendors?companyId=${companyId}`).catch(() => []),
      api.get<BankAccountOption[]>(`/api/bank-accounts?companyId=${companyId}`).catch(() => []),
    ])
      .then(([s, c, v, b]) => {
        setStores(s);
        setCategories(c);
        setVendors(v);
        setBankAccounts(b);
      })
      .catch(() => undefined);
  }, [companyId]);

  const load = React.useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    try {
      const url = `/api/recurring${queryString({ companyId, storeId: storeId || undefined })}`;
      setRows(await api.get<RecurringTemplate[]>(url));
      setError(null);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [companyId, storeId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    if (refreshKey > 0) void load();
  }, [refreshKey, load]);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm(storeId));
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (template: RecurringTemplate) => {
    setEditing(template);
    setForm(formFromTemplate(template));
    setFormError(null);
    setModalOpen(true);
  };

  const closeModal = () => {
    setModalOpen(false);
    setSaving(false);
    setFormError(null);
  };

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!companyId) return;
    setFormError(null);

    if (!form.name.trim()) {
      setFormError("Bill name is required.");
      return;
    }
    if (!editing && (!form.storeId || !form.categoryId)) {
      setFormError("Store and category are required.");
      return;
    }
    const dueDay = Number(form.dueDay);
    if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) {
      setFormError("Due day must be a whole number between 1 and 31.");
      return;
    }
    if (!form.startDate) {
      setFormError("Start date is required.");
      return;
    }

    let amount: number | null = null;
    try {
      amount = form.defaultAmount.trim() ? parseAmountToCents(form.defaultAmount) : null;
    } catch (err) {
      setFormError(formatApiError(err));
      return;
    }

    const payload: Record<string, unknown> = {
      name: form.name.trim(),
      vendorId: form.vendorId || null,
      expenseType: form.expenseType,
      defaultAmountCents: amount,
      frequency: form.frequency,
      dueDay,
      startDate: form.startDate,
      endDate: form.endDate || null,
      paymentMethod: form.paymentMethod || null,
      bankAccountId: form.bankAccountId || null,
      accountReference: form.accountReference.trim() || null,
      expectedDescription: form.expectedDescription.trim() || null,
      notes: form.notes.trim() || null,
    };

    setSaving(true);
    try {
      if (editing) {
        payload.active = form.active;
        await api.patch<RecurringTemplate>(`/api/recurring/${editing.id}`, payload);
        toast.success(`Updated ${payload.name}`);
      } else {
        payload.companyId = companyId;
        payload.storeId = form.storeId;
        payload.categoryId = form.categoryId;
        await api.post<RecurringTemplate>("/api/recurring", payload);
        toast.success(`Added ${payload.name}`);
      }
      closeModal();
      await load();
    } catch (err) {
      const msg = formatApiError(err);
      setFormError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const generate = async () => {
    if (!companyId) return;
    setGenLoading(true);
    setGenError(null);
    setGenResult(null);
    try {
      const result = await api.post<GenerateResult>("/api/payables/generate", {
        companyId,
        year: genPeriod.year,
        month: genPeriod.month,
        dryRun: false,
      });
      setGenResult(result);
      await load();
    } catch (err) {
      const msg = formatApiError(err);
      setGenError(msg);
      toast.error(msg);
    } finally {
      setGenLoading(false);
    }
  };

  if (loading && rows.length === 0 && !error) {
    return <LoadingBlock label="Loading regular bills..." />;
  }
  if (!companyId) return <Alert tone="warning">This account is not linked to a company.</Alert>;

  const q = search.trim().toLowerCase();
  const filteredRows = rows.filter((row) => {
    if (storeState && !storeId && stateCode(row.store.state) !== storeState) return false;
    if (statusFilter === "ACTIVE" && !row.active) return false;
    if (statusFilter === "PAUSED" && row.active) return false;
    if (!q) return true;
    return (
      row.name.toLowerCase().includes(q) ||
      row.store.name.toLowerCase().includes(q) ||
      row.category.name.toLowerCase().includes(q) ||
      (row.vendor?.name ?? "").toLowerCase().includes(q) ||
      (row.expectedDescription ?? "").toLowerCase().includes(q)
    );
  });
  const hasFilters = Boolean(search || storeState || storeId || statusFilter);
  const clearFilters = () => {
    setSearch("");
    setStoreState("");
    setStoreId("");
    setStatusFilter("");
  };

  return (
    <div>
      <PageHeader
        title="Regular bills"
        actions={
          canManage ? (
            <div className="flex flex-wrap items-center gap-2">
              <SpreadsheetImportButton entity="recurring" companyId={companyId} onDone={load} />
              <Button onClick={openCreate}>New regular bill</Button>
            </div>
          ) : undefined
        }
      />

      {error && (
        <Alert tone="error" className="mb-4">
          {error}
        </Alert>
      )}

      {canManage && (
        <Card className="mb-5">
          <div className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div className="min-w-48 flex-1">
              <p className="text-sm font-medium">Create bills for month</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <PeriodPicker year={genPeriod.year} month={genPeriod.month} onChange={setGenPeriod} allowRange={false} compact />
              <Button onClick={generate} loading={genLoading} disabled={genLoading} success={Boolean(genResult)} successLabel="Bills created">Create bills</Button>
            </div>
          </div>
          {genError && <div className="border-t border-border px-5 py-3 text-sm text-danger">{genError}</div>}
          {genResult && (
            <div className="grid grid-cols-2 gap-4 border-t border-border px-5 py-3 sm:grid-cols-4">
              <div>
                <p className="text-xs font-medium text-muted-foreground">Created</p>
                <p className="mt-1 text-lg font-medium tabular-nums text-success">{genResult.created}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Already exist</p>
                <p className="mt-1 text-lg font-medium tabular-nums text-foreground">{genResult.skippedExisting}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Paused</p>
                <p className="mt-1 text-lg font-medium tabular-nums text-foreground">{genResult.skippedInactive}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Checked</p>
                <p className="mt-1 text-lg font-medium tabular-nums text-foreground">{genResult.templatesProcessed}</p>
              </div>
            </div>
          )}
        </Card>
      )}

      <Card className="overflow-hidden">
        <CardHeader title="All regular bills" />
        <div className="border-b border-border px-5 py-3">
          <FilterBar active={hasFilters} onClear={clearFilters}>
            <FilterSearch
              value={search}
              onChange={setSearch}
              placeholder="Search regular bills"
              ariaLabel="Search regular bills"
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
                aria-label="Filter by bill status"
              >
                <option value="">All statuses</option>
                <option value="ACTIVE">Active</option>
                <option value="PAUSED">Paused</option>
              </Select>
            </FilterPanel>
          </FilterBar>
        </div>
        {filteredRows.length === 0 ? (
          <EmptyState
            title={hasFilters ? "No regular bills match these filters" : "No regular bills"}
            action={
              hasFilters ? (
                <Button variant="secondary" onClick={clearFilters}>
                  Clear filters
                </Button>
              ) : canManage ? (
                <Button onClick={openCreate}>
                  New regular bill
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Store</Th>
                <Th>Name</Th>
                <Th>Notes</Th>
                <Th>Category</Th>
                <Th>Vendor</Th>
                <Th>Type</Th>
                <Th>Repeats</Th>
                <Th align="right">Amount</Th>
                <Th align="right">Due day</Th>
                <Th>Status</Th>
                <Th>Edit</Th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((row) => (
                <tr key={row.id} className="hover:bg-muted/40">
                  <Td>
                    <span className="whitespace-nowrap text-xs font-medium text-foreground">{row.store.name}</span>
                  </Td>
                  <Td className="whitespace-nowrap font-medium text-foreground">{row.name}</Td>
                  <Td className="max-w-[220px] text-xs text-muted-foreground">
                    {row.expectedDescription ? (
                      <span className="line-clamp-2 break-words hyphens-auto text-pretty">{row.expectedDescription}</span>
                    ) : (
                      "-"
                    )}
                  </Td>
                  <Td>{row.category.name}</Td>
                  <Td>{row.vendor?.name ?? "-"}</Td>
                  <Td>{EXPENSE_TYPE_LABELS[row.expenseType] ?? row.expenseType}</Td>
                  <Td>{FREQUENCY_LABELS[row.frequency] ?? row.frequency}</Td>
                  <Td align="right">
                    {row.defaultAmountCents === null ? (
                      <span className="text-muted-foreground">Open amount</span>
                    ) : (
                      <Money cents={row.defaultAmountCents} />
                    )}
                  </Td>
                  <Td align="right">{row.dueDay}</Td>
                  <Td>
                    <StatusBadge status={row.active ? "ACTIVE" : "PAUSED"} />
                  </Td>
                  <Td>
                    {canManage ? (
                      <Button variant="secondary" size="sm" onClick={() => openEdit(row)}>
                        Edit
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">-</span>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Modal
        open={modalOpen}
        onClose={closeModal}
        title={editing ? "Edit regular bill" : "New regular bill"}
        width="lg"
        footer={
          <>
            <Button variant="secondary" onClick={closeModal} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" form="recurring-form" loading={saving} disabled={saving}>
              {editing ? "Save changes" : "Add regular bill"}
            </Button>
          </>
        }
      >
        <form id="recurring-form" onSubmit={submit} className="space-y-4">
          {formError && <Alert tone="error">{formError}</Alert>}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Store" hint={editing ? "Locked" : undefined}>
              <Select
                value={form.storeId}
                onChange={(event) => update("storeId", event.target.value)}
                disabled={Boolean(editing)}
                required
              >
                <option value="">Select a store</option>
                {stores.map((store) => (
                  <option key={store.id} value={store.id}>
                    {store.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Category" hint={editing ? "Locked" : undefined}>
              <Select
                value={form.categoryId}
                onChange={(event) => update("categoryId", event.target.value)}
                disabled={Boolean(editing)}
                required
              >
                <option value="">Select a category</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Bill name">
              <Input
                value={form.name}
                onChange={(event) => update("name", event.target.value)}
                placeholder="e.g. Monthly rent"
                required
              />
            </Field>
            <Field label="Vendor">
              <Select
                value={form.vendorId}
                onChange={(event) => update("vendorId", event.target.value)}
              >
                <option value="">No vendor</option>
                {vendors.map((vendor) => (
                  <option key={vendor.id} value={vendor.id}>
                    {vendor.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Type">
              <Select value={form.expenseType} onChange={(event) => update("expenseType", event.target.value)}>
                {EXPENSE_TYPES.map((type) => (
                  <option key={type.value} value={type.value}>
                    {type.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Amount" hint="Optional · open amount if blank">
              <Input
                value={form.defaultAmount}
                onChange={(event) => update("defaultAmount", event.target.value)}
                inputMode="decimal"
                placeholder="0.00"
              />
            </Field>
            <Field label="Repeats">
              <Select value={form.frequency} onChange={(event) => update("frequency", event.target.value)}>
                {FREQUENCIES.map((frequency) => (
                  <option key={frequency.value} value={frequency.value}>
                    {frequency.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Due day" hint="Day 1–31">
              <Input
                type="number"
                min={1}
                max={31}
                value={form.dueDay}
                onChange={(event) => update("dueDay", event.target.value)}
                required
              />
            </Field>
            <Field label="Start date">
              <DatePicker
                value={form.startDate}
                onChange={(val) => update("startDate", val)}
                required
              />
            </Field>
            <Field label="End date">
              <DatePicker
                value={form.endDate}
                onChange={(val) => update("endDate", val)}
                allowClear
              />
            </Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Payment method">
              <Select
                value={form.paymentMethod}
                onChange={(event) => update("paymentMethod", event.target.value)}
              >
                <option value="">Not specified</option>
                {Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Bank account" hint="Optional">
              <Select
                value={form.bankAccountId}
                onChange={(event) => update("bankAccountId", event.target.value)}
              >
                <option value="">Not specified</option>
                {bankAccounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.nickname} ••••{account.last4}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Account number" hint="Optional">
              <Input
                value={form.accountReference}
                onChange={(event) => update("accountReference", event.target.value)}
                placeholder="Vendor / utility account number"
              />
            </Field>
            <Field label="Bank description" hint="Optional">
              <Input
                value={form.expectedDescription}
                onChange={(event) => update("expectedDescription", event.target.value)}
              />
            </Field>
          </div>

          <Field label="Notes" hint="Optional">
            <Textarea value={form.notes} onChange={(event) => update("notes", event.target.value)} />
          </Field>

          {editing && (
            <label className="flex items-center gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(event) => update("active", event.target.checked)}
                className="size-5 shrink-0 rounded border-border bg-input shadow-neu-inset accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              Active (include when creating bills)
            </label>
          )}

          {editing && (
            <p className="text-xs text-muted-foreground">
              Starts {formatDate(editing.startDate)}
              {editing.endDate ? ` · Ends ${formatDate(editing.endDate)}` : ""}
            </p>
          )}
        </form>
      </Modal>
    </div>
  );
}
