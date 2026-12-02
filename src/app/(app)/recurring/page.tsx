"use client";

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
  Badge,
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
  Table,
  Td,
  Textarea,
  Th,
  toast,
} from "@/components/ui";

interface StoreOption {
  id: string;
  name: string;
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
  store: { id: string; name: string; };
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
  { value: "VARIABLE", label: "Variable" },
  { value: "ONE_TIME", label: "One-time" },
];

const FREQUENCIES: { value: string; label: string; }[] = [
  { value: "MONTHLY", label: "Monthly" },
  { value: "QUARTERLY", label: "Quarterly" },
  { value: "SEMI_ANNUAL", label: "Semi-annual" },
  { value: "ANNUAL", label: "Annual" },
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
  const { companyId, user } = useApp();
  const canManage = hasPermission(user, PERMISSIONS.RECURRING_MANAGE);

  const [stores, setStores] = React.useState<StoreOption[]>([]);
  const [categories, setCategories] = React.useState<CategoryOption[]>([]);
  const [vendors, setVendors] = React.useState<VendorOption[]>([]);
  const [bankAccounts, setBankAccounts] = React.useState<BankAccountOption[]>([]);

  const [storeId, setStoreId] = React.useState("");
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
      setFormError("Template name is required.");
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
        toast.success(`Template ${payload.name} updated`);
      } else {
        payload.companyId = companyId;
        payload.storeId = form.storeId;
        payload.categoryId = form.categoryId;
        await api.post<RecurringTemplate>("/api/recurring", payload);
        toast.success(`Template ${payload.name} created`);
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
    return <LoadingBlock label="Loading recurring expenses..." />;
  }
  if (!companyId) return <Alert tone="warning">This account is not linked to a company.</Alert>;

  return (
    <div>
      <PageHeader
        title="Recurring expenses"
        actions={
          canManage ? (
            <div className="flex flex-wrap items-center gap-2">
              <SpreadsheetImportButton entity="recurring" companyId={companyId} onDone={load} />
              <Button onClick={openCreate}>New template</Button>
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
          <div className="flex flex-wrap items-center justify-between gap-4 p-4 sm:px-5">
            <div className="min-w-48 flex-1">
              <p className="text-sm font-medium">Create bills from templates</p>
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
                <p className="text-xs font-medium text-muted-foreground">Already there</p>
                <p className="mt-1 text-lg font-medium tabular-nums text-foreground">{genResult.skippedExisting}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Inactive skipped</p>
                <p className="mt-1 text-lg font-medium tabular-nums text-foreground">{genResult.skippedInactive}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Templates processed</p>
                <p className="mt-1 text-lg font-medium tabular-nums text-foreground">{genResult.templatesProcessed}</p>
              </div>
            </div>
          )}
        </Card>
      )}

      <Card>
        <CardHeader title="Templates" action={
          <Select value={storeId} onChange={(event) => setStoreId(event.target.value)} className="h-10 w-auto text-sm" aria-label="Filter templates by store">
            <option value="">All stores</option>
            {stores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
          </Select>
        } />
        {rows.length === 0 ? (
          <EmptyState
            title="No recurring templates"
            description={canManage ? "Create a template for a regular bill. You can use it to create bills each month." : "Ask an administrator to create a recurring bill template."}
            action={
              canManage ? (
                <Button onClick={openCreate}>
                  New template
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Store</Th>
                <Th>Template</Th>
                <Th>Category</Th>
                <Th>Vendor</Th>
                <Th>Type</Th>
                <Th>Frequency</Th>
                <Th align="right">Default amount</Th>
                <Th align="right">Due day</Th>
                <Th>Active</Th>
                <Th>Edit</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="hover:bg-muted/40">
                  <Td>
                    <span className="text-xs font-medium text-foreground">{row.store.name}</span>
                  </Td>
                  <Td>
                    <span className="text-foreground">{row.name}</span>
                    {row.expectedDescription && (
                      <p className="line-clamp-2 max-w-[220px] break-words hyphens-auto text-pretty text-xs text-muted-foreground">{row.expectedDescription}</p>
                    )}
                  </Td>
                  <Td>{row.category.name}</Td>
                  <Td>{row.vendor?.name ?? "-"}</Td>
                  <Td>{EXPENSE_TYPE_LABELS[row.expenseType] ?? row.expenseType}</Td>
                  <Td>{FREQUENCY_LABELS[row.frequency] ?? row.frequency}</Td>
                  <Td align="right">
                    {row.defaultAmountCents === null ? (
                      <span className="text-muted-foreground">Variable</span>
                    ) : (
                      <Money cents={row.defaultAmountCents} />
                    )}
                  </Td>
                  <Td align="right">{row.dueDay}</Td>
                  <Td>
                    <Badge tone={row.active ? "blue" : "neutral"}>{row.active ? "Active" : "Inactive"}</Badge>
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
        title={editing ? "Edit recurring template" : "New recurring template"}
        width="lg"
        footer={
          <>
            <Button variant="secondary" onClick={closeModal} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" form="recurring-form" loading={saving} disabled={saving}>
              {editing ? "Save changes" : "Create template"}
            </Button>
          </>
        }
      >
        <form id="recurring-form" onSubmit={submit} className="space-y-4">
          {formError && <Alert tone="error">{formError}</Alert>}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Store" hint={editing ? "The store cannot be changed after this template is created." : undefined}>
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
            <Field label="Category" hint={editing ? "The category cannot be changed after this template is created." : undefined}>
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
            <Field label="Template name">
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
            <Field label="Expense type">
              <Select value={form.expenseType} onChange={(event) => update("expenseType", event.target.value)}>
                {EXPENSE_TYPES.map((type) => (
                  <option key={type.value} value={type.value}>
                    {type.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Default amount" hint="Leave blank for variable amounts.">
              <Input
                value={form.defaultAmount}
                onChange={(event) => update("defaultAmount", event.target.value)}
                inputMode="decimal"
                placeholder="0.00"
              />
            </Field>
            <Field label="Frequency">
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
            <Field label="Due day" hint="Day of the month (1–31).">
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
            <Field label="Statement source" hint="Optional. This helps match payments when statements are uploaded.">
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
            <Field label="Account reference" hint="Optional.">
              <Input
                value={form.accountReference}
                onChange={(event) => update("accountReference", event.target.value)}
                placeholder="Vendor / utility account number"
              />
            </Field>
            <Field label="Expected description" hint="Optional: used for matching.">
              <Input
                value={form.expectedDescription}
                onChange={(event) => update("expectedDescription", event.target.value)}
              />
            </Field>
          </div>

          <Field label="Notes" hint="Optional.">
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
              Template is active and will generate payables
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
