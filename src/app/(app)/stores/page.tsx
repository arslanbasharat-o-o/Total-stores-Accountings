"use client";

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Plus, Search } from "lucide-react";
import { api, formatApiError } from "@/lib/client";
import { toDateInput } from "@/lib/dates";
import { hasPermission } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { EMAIL_ERROR, OPTIONAL_EMAIL_HINT, isValidEmail } from "@/lib/validation";
import { useApp } from "@/components/providers";
import { SpreadsheetImportButton } from "@/components/imports/spreadsheet-import-button";
import { normalizeUSState, US_STATES } from "@/lib/us-states";
import {
  Alert,
  Button,
  Card,
  DataTable,
  DatePicker,
  Field,
  Input,
  LoadingBlock,
  Modal,
  PageHeader,
  Select,
  StatusBadge,
  Textarea,
  toast,
} from "@/components/ui";

interface StoreRow {
  id: string;
  name: string;
  storeNumber: string | null;
  addressLine1: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
  status: string;
  currency: string;
  phone: string | null;
  email: string | null;
  managerName: string | null;
  manager?: { name: string } | null;
  openingDate: string | null;
  notes: string | null;
  _count: { employees: number; payables: number };
}

interface StoreFormState {
  name: string;
  storeNumber: string;
  addressLine1: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  phone: string;
  email: string;
  status: string;
  currency: string;
  openingDate: string;
  notes: string;
}

const STORE_STATUSES = ["ACTIVE", "INACTIVE", "CLOSED"];

function emptyForm(currency: string): StoreFormState {
  return {
    name: "",
    storeNumber: "",
    addressLine1: "",
    city: "",
    state: "",
    postalCode: "",
    country: "",
    phone: "",
    email: "",
    status: "ACTIVE",
    currency,
    openingDate: "",
    notes: "",
  };
}

function formFromRow(row: StoreRow): StoreFormState {
  return {
    name: row.name,
    storeNumber: row.storeNumber ?? "",
    addressLine1: row.addressLine1 ?? "",
    city: row.city ?? "",
    state: normalizeUSState(row.state ?? ""),
    postalCode: row.postalCode ?? "",
    country: row.country ?? "",
    phone: row.phone ?? "",
    email: row.email ?? "",
    status: row.status,
    currency: row.currency ?? "USD",
    openingDate: toDateInput(row.openingDate),
    notes: row.notes ?? "",
  };
}

export default function StoresPage() {
  const { companyId, user } = useApp();
  const canManage = hasPermission(user, PERMISSIONS.STORE_MANAGE);

  const [rows, setRows] = React.useState<StoreRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [success, setSuccess] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState("");

  const [open, setOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<StoreRow | null>(null);
  const [form, setForm] = React.useState<StoreFormState>(() => emptyForm("USD"));
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [emailError, setEmailError] = React.useState<string | null>(null);
  const [emailAttempted, setEmailAttempted] = React.useState(false);
  const emailRef = React.useRef<HTMLInputElement>(null);
  const [defaultCurrency, setDefaultCurrency] = React.useState("USD");

  const load = React.useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    try {
      setRows(await api.get<StoreRow[]>(`/api/stores?companyId=${companyId}`));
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
    if (!companyId) return;
    api.get<{ currency: string }>(`/api/settings/defaults?companyId=${companyId}`)
      .then((defaults) => setDefaultCurrency(defaults.currency))
      .catch(() => undefined);
  }, [companyId]);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm(defaultCurrency));
    setFormError(null);
    setEmailError(null);
    setEmailAttempted(false);
    setOpen(true);
  };

  const openEdit = (row: StoreRow) => {
    setEditing(row);
    setForm(formFromRow(row));
    setFormError(null);
    setEmailError(null);
    setEmailAttempted(false);
    setOpen(true);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!companyId) return;
    setFormError(null);
    setEmailAttempted(true);
    if (form.email.trim() && !isValidEmail(form.email)) {
      setEmailError(EMAIL_ERROR);
      emailRef.current?.focus();
      return;
    }
    if (!form.state.trim()) {
      setFormError("State is required.");
      return;
    }
    setEmailError(null);
    setSaving(true);
    setFormError(null);
    setSuccess(null);
    try {
      const payload = {
        companyId,
        name: form.name.trim(),
        storeNumber: form.storeNumber.trim() || null,
        addressLine1: form.addressLine1.trim(),
        city: form.city.trim(),
        state: form.state.trim(),
        postalCode: form.postalCode.trim(),
        country: form.country.trim(),
        phone: form.phone.trim(),
        email: form.email.trim(),
        status: form.status,
        currency: form.currency.trim() || "USD",
        openingDate: form.openingDate || null,
        notes: form.notes.trim(),
      };
      if (editing) {
        await api.patch(`/api/stores/${editing.id}`, payload);
        setSuccess(`${payload.name} updated.`);
        toast.success(`${payload.name} updated`);
      } else {
        await api.post("/api/stores", payload);
        setSuccess(`${payload.name} created.`);
        toast.success(`${payload.name} created`);
      }
      setOpen(false);
      await load();
    } catch (err) {
      const msg = formatApiError(err);
      setFormError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  if (!companyId) return <LoadingBlock />;

  const filtered = rows.filter((row) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      row.name.toLowerCase().includes(q) ||
      (row.storeNumber ?? "").toLowerCase().includes(q) ||
      (row.city ?? "").toLowerCase().includes(q) ||
      (row.state ?? "").toLowerCase().includes(q)
    );
  });

  const columns: ColumnDef<StoreRow, unknown>[] = [
    {
      accessorKey: "storeNumber",
      header: "Store #",
      cell: ({ row }) => (
        <span className="text-xs text-muted-foreground tabular-nums">
          {row.original.storeNumber || "-"}
        </span>
      ),
    },
    {
      accessorKey: "name",
      header: "Name",
      cell: ({ row }) => <span className="font-medium text-foreground">{row.original.name}</span>,
    },
    {
      accessorKey: "city",
      header: "City",
      cell: ({ row }) => row.original.city || "-",
    },
    {
      accessorKey: "state",
      header: "State",
      cell: ({ row }) => row.original.state || "-",
    },
    {
      id: "manager",
      accessorFn: (r) => r.managerName ?? r.manager?.name ?? "",
      header: "Manager",
      cell: ({ row }) => row.original.managerName ?? row.original.manager?.name ?? "-",
    },
    {
      id: "employees",
      accessorFn: (r) => r._count.employees,
      header: "Employees",
      meta: { align: "right" },
      cell: ({ row }) => row.original._count.employees,
    },
    {
      id: "payables",
      accessorFn: (r) => r._count.payables,
      header: "Bills",
      meta: { align: "right" },
      cell: ({ row }) => row.original._count.payables,
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => <StatusBadge status={row.original.status} />,
    },
    {
      id: "actions",
      header: "Actions",
      enableSorting: false,
      enableHiding: false,
      meta: { align: "right" },
      cell: ({ row }) =>
        canManage ? (
          <Button variant="secondary" size="sm" onClick={() => openEdit(row.original)}>
            Edit
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">-</span>
        ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Stores"
        actions={
          canManage ? (
            <div className="flex flex-wrap items-center gap-2">
              <SpreadsheetImportButton entity="stores" companyId={companyId} onDone={load} />
              <Button onClick={openCreate}>
                <Plus className="h-4 w-4" strokeWidth={1.5} /> New store
              </Button>
            </div>
          ) : null
        }
      />

      {error && <Alert tone="error" className="mb-4">{error}</Alert>}
      {success && <Alert tone="success" className="mb-4">{success}</Alert>}

      <Card className="overflow-hidden">
        {loading ? (
          <LoadingBlock />
        ) : (
          <DataTable
            ariaLabel="Stores"
            data={filtered}
            columns={columns}
            emptyTitle={rows.length === 0 ? "No stores yet" : "No matches"}
            emptyAction={rows.length === 0 && canManage ? <Button onClick={openCreate}>New store</Button> : rows.length > 0 && query ? <Button variant="secondary" onClick={() => setQuery("")}>Clear search</Button> : undefined}
            toolbar={
              <>
                <div className="relative w-64">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} />
                  <Input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search stores"
                    aria-label="Search stores"
                    className="h-10 pl-9 text-sm"
                  />
                </div>
                <span className="text-xs text-muted-foreground tabular-nums">{filtered.length} stores</span>
              </>
            }
          />
        )}
      </Card>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? `Edit ${editing.name}` : "New store"}
        width="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" form="store-form" loading={saving}>
              {editing ? "Save changes" : "Create store"}
            </Button>
          </>
        }
      >
        <form id="store-form" onSubmit={submit} noValidate className="space-y-4">
          {formError && <Alert tone="error">{formError}</Alert>}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-4 sm:col-span-2 sm:grid-cols-3">
              <Field label="Store name">
                <Input
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  required
                />
              </Field>
              <Field label="Store # / Vikpay" hint="Optional">
                <Input
                  value={form.storeNumber}
                  onChange={(event) => setForm({ ...form, storeNumber: event.target.value })}
                />
              </Field>
              <Field label="Status">
                <Select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}>
                  {STORE_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {status}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label="Address line 1" className="sm:col-span-2">
              <Input value={form.addressLine1} onChange={(event) => setForm({ ...form, addressLine1: event.target.value })} />
            </Field>
            <Field label="City">
              <Input value={form.city} onChange={(event) => setForm({ ...form, city: event.target.value })} />
            </Field>
            <Field label="State" hint="Choose the state where this store is located.">
              <Select required value={form.state} onChange={(event) => setForm({ ...form, state: event.target.value })}>
                <option value="">Select a state</option>
                {US_STATES.map(([code, name]) => <option key={code} value={code}>{code} · {name}</option>)}
              </Select>
            </Field>
            <Field label="Postal code">
              <Input value={form.postalCode} onChange={(event) => setForm({ ...form, postalCode: event.target.value })} />
            </Field>
            <Field label="Country">
              <Input value={form.country} onChange={(event) => setForm({ ...form, country: event.target.value })} />
            </Field>
            <Field label="Phone">
              <Input value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} />
            </Field>
            <Field label="Email" hint={OPTIONAL_EMAIL_HINT} error={emailError ?? undefined}>
              <Input
                ref={emailRef}
                type="email"
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={form.email}
                onChange={(event) => {
                  const value = event.target.value;
                  setForm({ ...form, email: value });
                  if (emailAttempted) setEmailError(value.trim() && !isValidEmail(value) ? EMAIL_ERROR : null);
                }}
              />
            </Field>
            <Field label="Currency">
              <Input value={form.currency} onChange={(event) => setForm({ ...form, currency: event.target.value })} />
            </Field>
            <Field label="Opening date">
              <DatePicker value={form.openingDate} onChange={(val) => setForm({ ...form, openingDate: val })} allowClear />
            </Field>
            <Field label="Notes" className="sm:col-span-2">
              <Textarea value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} />
            </Field>
          </div>
        </form>
      </Modal>
    </div>
  );
}
