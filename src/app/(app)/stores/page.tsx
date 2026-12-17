"use client";

import { FilterBar, FilterDivider, FilterPanel, FilterSearch } from "@/components/filter-panel";
import { StateStoreFilter } from "@/components/state-store-filter";
import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Plus, ShieldCheck } from "lucide-react";
import { api, formatApiError } from "@/lib/client";
import { verifyStoreAddressFields } from "@/lib/address";
import { toDateInput } from "@/lib/dates";
import { hasPermission } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { EMAIL_ERROR, OPTIONAL_EMAIL_HINT, isValidEmail } from "@/lib/validation";
import { useApp } from "@/components/providers";
import { SpreadsheetImportButton } from "@/components/imports/spreadsheet-import-button";
import { StoreEmployeesHoverCell, type StoreActiveEmployeeItem } from "@/components/store-assignments-cell";
import { normalizeUSState, stateCode, US_STATES } from "@/lib/us-states";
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

interface StoreRow {
  id: string;
  name: string;
  storeNumber: string | null;
  addressLine1: string | null;
  addressLine2?: string | null;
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
  closingDate: string | null;
  notes: string | null;
  _count: { employees: number; payables: number };
  activeEmployees?: StoreActiveEmployeeItem[];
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
  closingDate: string;
  notes: string;
  businessDetails: StoreBusinessDetailsForm;
}

interface StoreBusinessDetailsForm {
  taxId: string;
  paymentProvider: string;
  paymentProviderAccount: string;
  operatingBankName: string;
  operatingBankAccount: string;
  operatingBankRouting: string;
  landlordContact: string;
  landlordInfo: string;
  landlordPayee: string;
  landlordBankName: string;
  landlordBankAccount: string;
  landlordBankRouting: string;
  rentAmount: string;
  securityProvider: string;
  securityAccount: string;
  electricityProvider: string;
  electricityAccount: string;
  electricityLogin: string;
  internetProvider: string;
  internetAccount: string;
  internetUsername: string;
  internetPassword: string;
  spectrumAccount: string;
  spectrumPassword: string;
  gasAccount: string;
  b2bAccountId: string;
  progressiveAccount: string;
  networkIp: string;
  networkDns: string;
  networkNetmask: string;
  networkGateway: string;
  intercomPin: string;
  notes: string;
}

const STORE_STATUS_OPTIONS = [
  { value: "ACTIVE", label: "Active" },
  { value: "INACTIVE", label: "Inactive" },
  { value: "CLOSED", label: "Closed" },
];
const EMPTY_BUSINESS_DETAILS: StoreBusinessDetailsForm = {
  taxId: "",
  paymentProvider: "",
  paymentProviderAccount: "",
  operatingBankName: "",
  operatingBankAccount: "",
  operatingBankRouting: "",
  landlordContact: "",
  landlordInfo: "",
  landlordPayee: "",
  landlordBankName: "",
  landlordBankAccount: "",
  landlordBankRouting: "",
  rentAmount: "",
  securityProvider: "",
  securityAccount: "",
  electricityProvider: "",
  electricityAccount: "",
  electricityLogin: "",
  internetProvider: "",
  internetAccount: "",
  internetUsername: "",
  internetPassword: "",
  spectrumAccount: "",
  spectrumPassword: "",
  gasAccount: "",
  b2bAccountId: "",
  progressiveAccount: "",
  networkIp: "",
  networkDns: "",
  networkNetmask: "",
  networkGateway: "",
  intercomPin: "",
  notes: "",
};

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
    closingDate: "",
    notes: "",
    businessDetails: { ...EMPTY_BUSINESS_DETAILS },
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
    closingDate: toDateInput(row.closingDate),
    notes: row.notes ?? "",
    businessDetails: { ...EMPTY_BUSINESS_DETAILS },
  };
}

export default function StoresPage() {
  const { companyId, user, refreshKey } = useApp();
  const canManage = hasPermission(user, PERMISSIONS.STORE_MANAGE);
  const canManageDetails = hasPermission(user, PERMISSIONS.STORE_DETAILS_MANAGE);

  const [rows, setRows] = React.useState<StoreRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [success, setSuccess] = React.useState<string | null>(null);
  const [stateFilter, setStateFilter] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("");
  const [missingIdOnly, setMissingIdOnly] = React.useState(false);
  const [query, setQuery] = React.useState("");

  const [open, setOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<StoreRow | null>(null);
  const [archiveTarget, setArchiveTarget] = React.useState<StoreRow | null>(null);
  const [form, setForm] = React.useState<StoreFormState>(() => emptyForm("USD"));
  const [saving, setSaving] = React.useState(false);
  const [archiving, setArchiving] = React.useState(false);
  const [verifying, setVerifying] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [emailError, setEmailError] = React.useState<string | null>(null);
  const [emailAttempted, setEmailAttempted] = React.useState(false);
  const emailRef = React.useRef<HTMLInputElement>(null);
  const [defaultCurrency, setDefaultCurrency] = React.useState("USD");
  const detailRequest = React.useRef(0);
  const [businessDetails, setBusinessDetails] = React.useState<"loading" | "ready" | "unavailable">("unavailable");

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
    if (refreshKey > 0) void load();
  }, [refreshKey, load]);

  React.useEffect(() => {
    if (!companyId) return;
    api.get<{ currency: string }>(`/api/settings/defaults?companyId=${companyId}`)
      .then((defaults) => setDefaultCurrency(defaults.currency))
      .catch(() => undefined);
  }, [companyId]);

  const closeStore = () => {
    detailRequest.current += 1;
    setOpen(false);
  };

  const openCreate = () => {
    detailRequest.current += 1;
    setEditing(null);
    setForm(emptyForm(defaultCurrency));
    setBusinessDetails("ready");
    setFormError(null);
    setEmailError(null);
    setEmailAttempted(false);
    setOpen(true);
  };

  const openEdit = async (row: StoreRow) => {
    const requestId = ++detailRequest.current;
    setEditing(row);
    setForm(formFromRow(row));
    setFormError(null);
    setEmailError(null);
    setEmailAttempted(false);
    setBusinessDetails(canManageDetails ? "loading" : "ready");
    setOpen(true);
    if (canManageDetails) {
      try {
        const details = await api.get<StoreBusinessDetailsForm>("/api/stores/" + row.id + "/details");
        if (requestId !== detailRequest.current) return;
        setForm((current) => ({ ...current, businessDetails: details }));
        setBusinessDetails("ready");
      } catch (err) {
        if (requestId !== detailRequest.current) return;
        setBusinessDetails("unavailable");
        setFormError("Private store details could not be loaded. " + formatApiError(err) + " You can save the store profile without changing those details.");
      }
    }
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
        closingDate: form.status === "CLOSED" ? form.closingDate || toDateInput(new Date()) : null,
        notes: form.notes.trim(),
        ...(canManageDetails && (businessDetails === "ready" || !editing) ? { businessDetails: form.businessDetails } : {}),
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

  const archiveStore = async () => {
    if (!archiveTarget || archiving) return;
    setArchiving(true);
    setError(null);
    try {
      await api.patch(`/api/stores/${archiveTarget.id}`, {
        status: "CLOSED",
        closingDate: toDateInput(new Date()),
      });
      toast.success(`${archiveTarget.name} closed`);
      setArchiveTarget(null);
      await load();
    } catch (err) {
      const message = formatApiError(err);
      setError(message);
      toast.error(message);
    } finally {
      setArchiving(false);
    }
  };

  const setBusinessDetail = (field: keyof StoreBusinessDetailsForm, value: string) => {
    setForm((current) => ({
      ...current,
      businessDetails: { ...current.businessDetails, [field]: value },
    }));
  };

  if (!companyId) return <LoadingBlock />;

  const filtered = rows.filter((row) => {
    if (stateFilter && stateCode(row.state) !== stateFilter) return false;
    if (statusFilter && row.status !== statusFilter) return false;
    if (missingIdOnly && row.storeNumber) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      row.name.toLowerCase().includes(q) ||
      (row.storeNumber ?? "").toLowerCase().includes(q) ||
      (row.addressLine1 ?? "").toLowerCase().includes(q) ||
      (row.city ?? "").toLowerCase().includes(q) ||
      (row.state ?? "").toLowerCase().includes(q)
    );
  });
  const hasFilters = Boolean(query || stateFilter || statusFilter || missingIdOnly);
  const clearFilters = () => {
    setQuery("");
    setStateFilter("");
    setStatusFilter("");
    setMissingIdOnly(false);
  };

  const columns: ColumnDef<StoreRow, unknown>[] = [
    {
      id: "storeNumber",
      accessorFn: (r) => r.storeNumber ?? "",
      header: "Store ID",
      cell: ({ row }) => (
        <span className="text-xs text-muted-foreground tabular-nums">
          {row.original.storeNumber || "Missing ID"}
        </span>
      ),
    },
    {
      accessorKey: "name",
      header: "Name",
      cell: ({ row }) => <span className="font-medium text-foreground">{row.original.name}</span>,
    },
    {
      id: "city",
      accessorFn: (r) => r.city ?? "",
      header: "City",
      cell: ({ row }) => row.original.city || "—",
    },
    {
      id: "state",
      accessorFn: (r) => r.state ?? "",
      header: "State",
      cell: ({ row }) => row.original.state || "—",
    },
    {
      id: "addressLine1",
      accessorFn: (r) => r.addressLine1 ?? "",
      header: "Address",
      cell: ({ row }) => {
        const line = [row.original.addressLine1, row.original.addressLine2].filter(Boolean).join(", ");
        const check = verifyStoreAddressFields(row.original);
        return (
          <div className="space-y-0.5">
            <span>{line || "—"}</span>
            {!check.verified && (
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className="size-1.5 rounded-full bg-warning" aria-hidden="true" />
                Missing {check.issues.join(", ")}
              </span>
            )}
          </div>
        );
      },
    },
    {
      id: "postalCode",
      accessorFn: (r) => r.postalCode ?? "",
      header: "ZIP",
      cell: ({ row }) => <span className="text-xs tabular-nums">{row.original.postalCode || "—"}</span>,
    },
    {
      id: "employees",
      accessorFn: (r) => r._count.employees,
      header: "Employees",
      meta: { align: "right" },
      cell: ({ row }) => (
        <StoreEmployeesHoverCell
          count={row.original._count.employees}
          employees={row.original.activeEmployees ?? []}
          storeName={row.original.name}
        />
      ),
    },
    {
      id: "payables",
      accessorFn: (r) => r._count.payables,
      header: "Expenses",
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
      meta: { align: "right", width: "4rem" },
      cell: ({ row }) =>
        canManage ? (
          <RowActions label={`Open actions for ${row.original.name}`}>
            <DropdownMenuLabel>Store actions</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => openEdit(row.original)}>Edit store</DropdownMenuItem>
          {row.original.status !== "CLOSED" && (
            <DropdownMenuItem
              onSelect={() => setArchiveTarget(row.original)}
              className="text-danger focus:bg-destructive/10 focus:text-danger"
            >
              Close store
            </DropdownMenuItem>
          )}
          </RowActions>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
  ];

  const verifyAddresses = async () => {
    if (!companyId || verifying) return;
    setVerifying(true);
    setError(null);
    setSuccess(null);
    try {
      const result = await api.post<{ total: number; updated: number; verifiedCount: number; needsReview: { id: string; name: string; issues: string[] }[] }>(
        "/api/stores/verify-addresses",
        { companyId },
      );
      await load();
      const summary = `Verified ${result.verifiedCount} of ${result.total} store addresses${result.updated ? ` · fixed ${result.updated}` : ""}${result.needsReview.length ? ` · ${result.needsReview.length} need review` : ""}`;
      setSuccess(summary);
      toast.success(summary);
    } catch (err) {
      const msg = formatApiError(err);
      setError(msg);
      toast.error(msg);
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Stores"
        actions={
          canManage || canManageDetails ? (
            <div className="flex flex-wrap items-center gap-2">
              <SpreadsheetImportButton
                entity={canManage ? "stores" : "storeDetails"}
                includePrivateStoreDetails={canManageDetails}
                companyId={companyId}
                onDone={load}
              />
              {canManage && (
                <Button variant="secondary" onClick={verifyAddresses} loading={verifying} loadingLabel="Verifying…" disabled={rows.length === 0}>
                  <ShieldCheck className="h-4 w-4" strokeWidth={1.5} /> Verify addresses
                </Button>
              )}
              {canManage && (
                <Button onClick={openCreate}>
                  <Plus className="h-4 w-4" strokeWidth={1.5} /> New store
                </Button>
              )}
            </div>
          ) : null
        }
      />

      {error && <Alert tone="error" className="mb-4">{error}</Alert>}
      {success && <Alert tone="success" className="mb-4">{success}</Alert>}

      <div className="ui-kpi-grid mb-6 grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatCard
          label="Total stores"
          value={rows.length}
          active={!statusFilter && !missingIdOnly}
          onClick={() => {
            setStatusFilter("");
            setMissingIdOnly(false);
          }}
        />
        <StatCard
          label="Active"
          value={rows.filter((r) => r.status === "ACTIVE").length}
          tone="success"
          active={statusFilter === "ACTIVE" && !missingIdOnly}
          onClick={() => {
            setMissingIdOnly(false);
            setStatusFilter((cur) => (cur === "ACTIVE" ? "" : "ACTIVE"));
          }}
        />
        <StatCard
          label="Missing Store ID"
          value={rows.filter((r) => !r.storeNumber).length}
          tone={rows.some((r) => !r.storeNumber) ? "warning" : "default"}
          active={missingIdOnly}
          onClick={() => setMissingIdOnly((cur) => !cur)}
        />
        <StatCard
          label="Active employees"
          value={rows.reduce((sum, r) => sum + r._count.employees, 0)}
          href="/employees"
        />
      </div>

      <Card className="overflow-hidden">
        <LoadingBar active={loading && rows.length > 0} />
        {loading && rows.length === 0 ? (
          <TableSkeleton rows={6} columns={7} />
        ) : (
          <DataTable
            tableKey="stores"
            ariaLabel="Stores"
            data={filtered}
            columns={columns}
            stickyFirstColumn
            emptyTitle={rows.length === 0 ? "No stores yet" : "No stores match these filters"}
            emptyAction={
              rows.length === 0 && canManage ? (
                <Button onClick={openCreate}>New store</Button>
              ) : hasFilters ? (
                <Button variant="secondary" onClick={clearFilters}>
                  Clear filters
                </Button>
              ) : undefined
            }
            toolbar={
              <>
                <FilterBar active={hasFilters} onClear={clearFilters}>
                  <FilterSearch
                    value={query}
                    onChange={setQuery}
                    placeholder="Search stores"
                    ariaLabel="Search stores"
                  />
                  <FilterDivider />
                  <StateStoreFilter
                    stores={rows}
                    state={stateFilter}
                    storeId=""
                    onStateChange={setStateFilter}
                    onStoreChange={() => undefined}
                    showStore={false}
                  />
                  <FilterDivider />
                  <FilterPanel
                    active={Boolean(statusFilter || missingIdOnly)}
                    onClear={() => {
                      setStatusFilter("");
                      setMissingIdOnly(false);
                    }}
                  >
                    <Select
                      value={statusFilter}
                      onChange={(event) => setStatusFilter(event.target.value)}
                      className="h-10 w-auto text-sm"
                      aria-label="Filter by store status"
                    >
                      <option value="">All statuses</option>
                      <option value="ACTIVE">Active</option>
                      <option value="INACTIVE">Inactive</option>
                      <option value="CLOSED">Closed</option>
                    </Select>
                    <label className="flex min-h-10 cursor-pointer items-center gap-2 px-1 text-sm">
                      <input type="checkbox" checked={missingIdOnly} onChange={(event) => setMissingIdOnly(event.target.checked)} className="size-4 rounded border-border accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
                      Missing Store ID
                    </label>
                  </FilterPanel>
                </FilterBar>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {filtered.length} {filtered.length === 1 ? "store" : "stores"}
                </span>
              </>
            }
          />
        )}
      </Card>

      <Modal
        open={open}
        onClose={closeStore}
        title={editing ? `Edit ${editing.name}` : "New store"}
        width="lg"
        footer={
          <>
            <Button variant="secondary" onClick={closeStore} disabled={saving}>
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
              <Field label="Store ID" hint="Optional">
                <Input
                  value={form.storeNumber}
                  onChange={(event) => setForm({ ...form, storeNumber: event.target.value })}
                />
              </Field>
              <Field label="Status">
                <Select
                  value={form.status}
                  onChange={(event) => {
                    const status = event.target.value;
                    setForm((current) => ({
                      ...current,
                      status,
                      closingDate: status === "CLOSED"
                        ? current.closingDate || toDateInput(new Date())
                        : "",
                    }));
                  }}
                >
                  {STORE_STATUS_OPTIONS.map((status) => (
                    <option key={status.value} value={status.value}>
                      {status.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Opening date" hint="Defaults to when this store was added">
                <Input
                  type="date"
                  value={form.openingDate}
                  onChange={(event) => setForm({ ...form, openingDate: event.target.value })}
                />
              </Field>
              {form.status === "CLOSED" && (
                <Field label="Closing date">
                  <Input
                    type="date"
                    value={form.closingDate}
                    onChange={(event) => setForm({ ...form, closingDate: event.target.value })}
                  />
                </Field>
              )}
            </div>
            <Field label="Address line 1" className="sm:col-span-2">
              <Input value={form.addressLine1} onChange={(event) => setForm({ ...form, addressLine1: event.target.value })} />
            </Field>
            <Field label="City">
              <Input value={form.city} onChange={(event) => setForm({ ...form, city: event.target.value })} />
            </Field>
            <Field label="State">
              <Select value={form.state} onChange={(event) => setForm({ ...form, state: event.target.value })}>
                <option value="">Select a state if known</option>
                {US_STATES.map(([code, name]) => <option key={code} value={code}>{code} · {name}</option>)}
              </Select>
            </Field>
            <Field label="Postal code">
              <Input value={form.postalCode} onChange={(event) => setForm({ ...form, postalCode: event.target.value })} />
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
            <Field label="Notes" className="sm:col-span-2">
              <Textarea value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} />
            </Field>
          </div>
          {canManageDetails && (
            <section className="space-y-4 border-t border-border pt-4">
              <h3 className="text-sm font-medium text-foreground">Bank, landlord and service details</h3>
              {businessDetails === "ready" ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="EIN">
                    <Input autoComplete="off" value={form.businessDetails.taxId} onChange={(event) => setBusinessDetail("taxId", event.target.value)} />
                  </Field>
                  <Field label="Payment provider">
                    <Input value={form.businessDetails.paymentProvider} onChange={(event) => setBusinessDetail("paymentProvider", event.target.value)} />
                  </Field>
                  <Field label="Provider account ID">
                    <Input autoComplete="off" value={form.businessDetails.paymentProviderAccount} onChange={(event) => setBusinessDetail("paymentProviderAccount", event.target.value)} />
                  </Field>
                  <Field label="Store bank name">
                    <Input value={form.businessDetails.operatingBankName} onChange={(event) => setBusinessDetail("operatingBankName", event.target.value)} />
                  </Field>
                  <Field label="Store bank account">
                    <Input autoComplete="off" value={form.businessDetails.operatingBankAccount} onChange={(event) => setBusinessDetail("operatingBankAccount", event.target.value)} />
                  </Field>
                  <Field label="Store bank routing">
                    <Input autoComplete="off" value={form.businessDetails.operatingBankRouting} onChange={(event) => setBusinessDetail("operatingBankRouting", event.target.value)} />
                  </Field>
                  <Field label="Landlord / company name">
                    <Input value={form.businessDetails.landlordPayee} onChange={(event) => setBusinessDetail("landlordPayee", event.target.value)} />
                  </Field>
                  <Field label="Landlord contact">
                    <Input value={form.businessDetails.landlordContact} onChange={(event) => setBusinessDetail("landlordContact", event.target.value)} />
                  </Field>
                  <Field label="Landlord info" className="sm:col-span-2">
                    <Textarea value={form.businessDetails.landlordInfo} onChange={(event) => setBusinessDetail("landlordInfo", event.target.value)} />
                  </Field>
                  <Field label="Landlord bank name">
                    <Input value={form.businessDetails.landlordBankName} onChange={(event) => setBusinessDetail("landlordBankName", event.target.value)} />
                  </Field>
                  <Field label="Landlord bank account">
                    <Input autoComplete="off" value={form.businessDetails.landlordBankAccount} onChange={(event) => setBusinessDetail("landlordBankAccount", event.target.value)} />
                  </Field>
                  <Field label="Landlord bank routing">
                    <Input autoComplete="off" value={form.businessDetails.landlordBankRouting} onChange={(event) => setBusinessDetail("landlordBankRouting", event.target.value)} />
                  </Field>
                  <Field label="Monthly rent">
                    <Input inputMode="decimal" value={form.businessDetails.rentAmount} onChange={(event) => setBusinessDetail("rentAmount", event.target.value)} />
                  </Field>
                  <Field label="Security provider">
                    <Input value={form.businessDetails.securityProvider} onChange={(event) => setBusinessDetail("securityProvider", event.target.value)} />
                  </Field>
                  <Field label="Security / ADT account">
                    <Input autoComplete="off" value={form.businessDetails.securityAccount} onChange={(event) => setBusinessDetail("securityAccount", event.target.value)} />
                  </Field>
                  <Field label="Electricity provider">
                    <Input value={form.businessDetails.electricityProvider} onChange={(event) => setBusinessDetail("electricityProvider", event.target.value)} />
                  </Field>
                  <Field label="Electricity account">
                    <Input autoComplete="off" value={form.businessDetails.electricityAccount} onChange={(event) => setBusinessDetail("electricityAccount", event.target.value)} />
                  </Field>
                  <Field label="Electricity login">
                    <Input autoComplete="off" value={form.businessDetails.electricityLogin} onChange={(event) => setBusinessDetail("electricityLogin", event.target.value)} />
                  </Field>
                  <Field label="Internet provider">
                    <Input value={form.businessDetails.internetProvider} onChange={(event) => setBusinessDetail("internetProvider", event.target.value)} />
                  </Field>
                  <Field label="Internet account">
                    <Input autoComplete="off" value={form.businessDetails.internetAccount} onChange={(event) => setBusinessDetail("internetAccount", event.target.value)} />
                  </Field>
                  <Field label="Internet username">
                    <Input autoComplete="off" value={form.businessDetails.internetUsername} onChange={(event) => setBusinessDetail("internetUsername", event.target.value)} />
                  </Field>
                  <Field label="Internet password">
                    <Input autoComplete="off" value={form.businessDetails.internetPassword} onChange={(event) => setBusinessDetail("internetPassword", event.target.value)} />
                  </Field>
                  <Field label="Spectrum account">
                    <Input autoComplete="off" value={form.businessDetails.spectrumAccount} onChange={(event) => setBusinessDetail("spectrumAccount", event.target.value)} />
                  </Field>
                  <Field label="Spectrum password">
                    <Input autoComplete="off" value={form.businessDetails.spectrumPassword} onChange={(event) => setBusinessDetail("spectrumPassword", event.target.value)} />
                  </Field>
                  <Field label="Gas account">
                    <Input autoComplete="off" value={form.businessDetails.gasAccount} onChange={(event) => setBusinessDetail("gasAccount", event.target.value)} />
                  </Field>
                  <Field label="B2B account access ID">
                    <Input autoComplete="off" value={form.businessDetails.b2bAccountId} onChange={(event) => setBusinessDetail("b2bAccountId", event.target.value)} />
                  </Field>
                  <Field label="Progressive account">
                    <Input autoComplete="off" value={form.businessDetails.progressiveAccount} onChange={(event) => setBusinessDetail("progressiveAccount", event.target.value)} />
                  </Field>
                  <Field label="IP address">
                    <Input autoComplete="off" value={form.businessDetails.networkIp} onChange={(event) => setBusinessDetail("networkIp", event.target.value)} />
                  </Field>
                  <Field label="DNS">
                    <Input autoComplete="off" value={form.businessDetails.networkDns} onChange={(event) => setBusinessDetail("networkDns", event.target.value)} />
                  </Field>
                  <Field label="Netmask">
                    <Input autoComplete="off" value={form.businessDetails.networkNetmask} onChange={(event) => setBusinessDetail("networkNetmask", event.target.value)} />
                  </Field>
                  <Field label="Gateway">
                    <Input autoComplete="off" value={form.businessDetails.networkGateway} onChange={(event) => setBusinessDetail("networkGateway", event.target.value)} />
                  </Field>
                  <Field label="Intercom PIN">
                    <Input autoComplete="off" value={form.businessDetails.intercomPin} onChange={(event) => setBusinessDetail("intercomPin", event.target.value)} />
                  </Field>
                  <Field label="Private notes" className="sm:col-span-2">
                    <Textarea value={form.businessDetails.notes} onChange={(event) => setBusinessDetail("notes", event.target.value)} />
                  </Field>
                </div>
              ) : businessDetails === "loading" ? (
                <p role="status" className="text-sm text-muted-foreground">Loading private details…</p>
              ) : (
                <Alert tone="warning">Private details could not be loaded. Saving this form will leave them unchanged.</Alert>
              )}
            </section>
          )}
        </form>
      </Modal>

      <Modal
        open={Boolean(archiveTarget)}
        onClose={() => !archiving && setArchiveTarget(null)}
        title={`Close ${archiveTarget?.name ?? "store"}?`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setArchiveTarget(null)} disabled={archiving}>
              Keep store
            </Button>
            <Button
              variant="danger"
              onClick={() => void archiveStore()}
              loading={archiving}
              loadingLabel="Closing…"
            >
              Close store
            </Button>
          </>
        }
      >
        <p className="text-sm leading-6 text-muted-foreground">
          Historical salary, expense, and supply records stay available. The store stops getting new monthly entry rows after its closing month.
        </p>
      </Modal>
    </div>
  );
}
