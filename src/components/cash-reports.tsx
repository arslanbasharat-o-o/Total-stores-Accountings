"use client";

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { api, formatApiError } from "@/lib/client";
import { centsToMajorString, formatCents } from "@/lib/money";
import { toDateInput } from "@/lib/dates";
import { Copy, Link2, Plus, RefreshCw } from "lucide-react";
import { FILTER_PILL_CONTROL_CLASS, FilterBar, FilterDivider } from "@/components/filter-panel";
import { Alert, Button, Card, DataTable, Field, Input, LoadingBar, Modal, PageHeader, Select, StatCard, StatusBadge, TableSkeleton, Textarea, toast } from "@/components/ui";
import { cn } from "@/lib/utils";

type Report = { id: string; storeId: string; store: { name: string }; date: string; cashCents: number; adnanCents: number; employeeCents: number; expenseCents: number; countedCents: number | null; notes: string; pickedUpAt: string | null; pickedUpBy: string | null; updatedBy: string; version: number };
type Data = { stores: { id: string; name: string; status: string }[]; reports: Report[] };
const balance = (r: Report) => r.cashCents - r.adnanCents - r.employeeCents - r.expenseCents;
const moneyFields = [["cash", "Cash received"], ["adnan", "Adnan cash"], ["employee", "Employee cash / loans"], ["expense", "Expenses"], ["counted", "Actual cash count"]] as const;
const fresh = () => ({ storeId: "", date: toDateInput(new Date()), cash: "0.00", adnan: "0.00", employee: "0.00", expense: "0.00", counted: "", notes: "", version: 0 });

interface PortalEmployeeLink {
  id: string;
  employeeNumber: string;
  name: string;
  email: string | null;
  storeNames: string[];
  activeLink: { id: string; expiresAt: string; persistent: boolean; createdAt: string } | null;
}

export function CashReports({ endpoint, companyId, title, canEdit = true, canPickup = false, canManageLinks = false, employee = false }: { endpoint: string; companyId?: string; title?: string; canEdit?: boolean; canPickup?: boolean; canManageLinks?: boolean; employee?: boolean }) {
  const [data, setData] = React.useState<Data | null>(null);
  const [month, setMonth] = React.useState(() => toDateInput(new Date()).slice(0, 7));
  const [storeId, setStoreId] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [error, setError] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [dialog, setDialog] = React.useState(false);
  const [form, setForm] = React.useState(fresh);
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState("");
  const [pickup, setPickup] = React.useState<{ row: Report; action: "pickup" | "reopen" } | null>(null);
  const [reason, setReason] = React.useState("");
  const [linksModalOpen, setLinksModalOpen] = React.useState(false);
  const [portalEmployees, setPortalEmployees] = React.useState<PortalEmployeeLink[]>([]);
  const [linksLoading, setLinksLoading] = React.useState(false);
  const [linkGeneratingId, setLinkGeneratingId] = React.useState<string | null>(null);
  const [generatedUrls, setGeneratedUrls] = React.useState<Record<string, string>>({});
  const loadPortalLinks = React.useCallback(async () => {
    if (!companyId || !canManageLinks) return;
    setLinksLoading(true);
    try {
      const list = await api.get<PortalEmployeeLink[]>(`/api/cash/portal-links?companyId=${encodeURIComponent(companyId)}`);
      setPortalEmployees(list);
    } catch (err) {
      toast.error(formatApiError(err));
    } finally {
      setLinksLoading(false);
    }
  }, [companyId, canManageLinks]);
  const generatePortalLink = async (employeeId: string) => {
    setLinkGeneratingId(employeeId);
    try {
      const res = await api.post<{ url: string; expiresAt: string }>("/api/cash/portal-links", { employeeId });
      setGeneratedUrls((prev) => ({ ...prev, [employeeId]: res.url }));
      await navigator.clipboard.writeText(res.url).catch(() => undefined);
      toast.success("Portal link created and copied");
      await loadPortalLinks();
    } catch (err) {
      toast.error(formatApiError(err));
    } finally {
      setLinkGeneratingId(null);
    }
  };
  const load = React.useCallback(async () => {
    setLoading(true);
    try { setData(await api.get<Data>(`${endpoint}?${new URLSearchParams({ month, ...(companyId ? { companyId } : {}) })}`)); setError(""); }
    catch (err) { setError(formatApiError(err)); }
    finally { setLoading(false); }
  }, [endpoint, companyId, month]);
  React.useEffect(() => { void load(); }, [load]);
  React.useEffect(() => {
    // A link left open across month-end moves to the new report window.
    if (!employee) return;
    let current = toDateInput(new Date()).slice(0, 7);
    const timer = setInterval(() => { const next = toDateInput(new Date()).slice(0, 7); if (next !== current) { current = next; setMonth(next); } }, 60_000);
    return () => clearInterval(timer);
  }, [employee]);
  const reports = data?.reports.filter(r => (!storeId || r.storeId === storeId) && (!status || (status === "picked" ? r.pickedUpAt : !r.pickedUpAt))) ?? [];
  const edit = (r?: Report) => {
    setForm(r ? { storeId: r.storeId, date: r.date, cash: centsToMajorString(r.cashCents), adnan: centsToMajorString(r.adnanCents), employee: centsToMajorString(r.employeeCents), expense: centsToMajorString(r.expenseCents), counted: r.countedCents === null ? "" : centsToMajorString(r.countedCents), notes: r.notes, version: r.version } : { ...fresh(), storeId: storeId || (data?.stores.length === 1 ? data.stores[0].id : "") });
    setFormError(""); setDialog(true);
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); if (saving) return; setSaving(true); setFormError("");
    try { await api.post(endpoint, { ...form, companyId }); setDialog(false); toast.success("Cash report saved"); await load(); }
    catch (err) { setFormError(formatApiError(err)); } finally { setSaving(false); }
  };
  const columns: ColumnDef<Report, unknown>[] = [
    { id: "store", header: "Store", accessorFn: r => r.store.name, cell: ({ row }) => <span className="block min-w-28">{row.original.store.name}</span> },
    { accessorKey: "date", header: "Date", cell: ({ row }) => <span className="whitespace-nowrap">{row.original.date}</span> },
    ...([['cashCents', 'Cash'], ['adnanCents', 'Adnan cash'], ['employeeCents', 'Employee cash'], ['expenseCents', 'Expenses']] as const).map(([key, header]) => ({ accessorKey: key, header, cell: ({ row }: { row: { original: Report } }) => formatCents(row.original[key]), meta: { align: "right" as const } })),
    { id: "expected", header: "Expected cash", accessorFn: balance, cell: ({ row }) => formatCents(balance(row.original)), meta: { align: "right" } },
    { accessorKey: "countedCents", header: "Cash count", cell: ({ row }) => formatCents(row.original.countedCents), meta: { align: "right" } },
    { id: "variance", header: "Over / short", accessorFn: r => r.countedCents === null ? null : r.countedCents - balance(r), cell: ({ row }) => { const r = row.original; return <span className={r.countedCents !== null && r.countedCents !== balance(r) ? "text-danger" : ""}>{formatCents(r.countedCents === null ? null : r.countedCents - balance(r))}</span>; } },
    { id: "status", header: "Status", accessorFn: r => r.pickedUpAt ? "Picked up" : "Pending pickup", cell: ({ row }) => <StatusBadge status={row.original.pickedUpAt ? "ACTIVE" : "PENDING"} label={row.original.pickedUpAt ? "Picked up" : "Pending pickup"} /> },
    { accessorKey: "pickedUpAt", header: "Picked up", cell: ({ row }) => row.original.pickedUpAt ? new Date(row.original.pickedUpAt).toLocaleString() : "—" },
    { accessorKey: "pickedUpBy", header: "Picked up by", cell: ({ row }) => row.original.pickedUpBy || "—" },
    { accessorKey: "notes", header: "Notes", cell: ({ row }) => <span className="block min-w-40 max-w-72 whitespace-pre-wrap">{row.original.notes || "—"}</span> },
    { accessorKey: "updatedBy", header: "Updated by", cell: ({ row }) => row.original.updatedBy || "—" },
    { id: "actions", header: "Actions", cell: ({ row }) => <div className="flex gap-2">{canEdit && !row.original.pickedUpAt && <Button size="sm" variant="secondary" onClick={() => edit(row.original)}>Edit</Button>}{canPickup && <Button size="sm" variant="secondary" onClick={() => { setPickup({ row: row.original, action: row.original.pickedUpAt ? "reopen" : "pickup" }); setReason(""); setFormError(""); }}>{row.original.pickedUpAt ? "Reopen" : "Record pickup"}</Button>}</div> },
  ];
  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="secondary" onClick={() => void load()} disabled={loading}>
        <RefreshCw className="h-4 w-4" strokeWidth={1.5} />
        Refresh
      </Button>
      {canManageLinks && !employee && (
        <Button
          variant="secondary"
          onClick={() => {
            setLinksModalOpen(true);
            void loadPortalLinks();
          }}
        >
          <Link2 className="h-4 w-4" strokeWidth={1.5} />
          Employee links
        </Button>
      )}
      {canEdit && (
        <Button onClick={() => edit()}>
          <Plus className="h-4 w-4" strokeWidth={1.5} />
          Add cash report
        </Button>
      )}
    </div>
  );
  const hasFilters = Boolean(storeId || status);
  const allReports = data?.reports.filter((r) => !storeId || r.storeId === storeId) ?? [];

  return <div>
    {title ? (
      <PageHeader title={title} actions={actions} />
    ) : (
      <div className="mb-4 flex justify-end">{actions}</div>
    )}
    {error && <Alert tone="error" className="mb-4">{error}</Alert>}
    <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-4">
      <StatCard
        label="Cash received"
        value={formatCents(allReports.reduce((n, r) => n + r.cashCents, 0))}
        active={status === ""}
        onClick={() => setStatus("")}
      />
      <StatCard
        label="Withdrawals and expenses"
        value={formatCents(allReports.reduce((n, r) => n + r.adnanCents + r.employeeCents + r.expenseCents, 0))}
        active={status === ""}
        onClick={() => setStatus("")}
      />
      <StatCard
        label="Pending pickup"
        tone="warning"
        value={formatCents(allReports.filter(r => !r.pickedUpAt).reduce((n, r) => n + balance(r), 0))}
        active={status === "pending"}
        onClick={() => setStatus((cur) => (cur === "pending" ? "" : "pending"))}
      />
      <StatCard
        label="Picked up"
        tone="success"
        value={formatCents(allReports.filter(r => r.pickedUpAt).reduce((n, r) => n + balance(r), 0))}
        active={status === "picked"}
        onClick={() => setStatus((cur) => (cur === "picked" ? "" : "picked"))}
      />
    </div>
    {loading && !data ? (
      <Card className="overflow-hidden">
        <TableSkeleton rows={6} columns={8} />
      </Card>
    ) : (
      <Card className="overflow-hidden">
        <LoadingBar active={loading} />
        <DataTable
          tableKey="cash"
          ariaLabel="Cash reports"
          data={reports}
          columns={columns}
          stickyHeader
          stickyFirstColumn
          emptyTitle={hasFilters ? "No cash reports match these filters" : "No cash reports this month"}
          emptyAction={
            hasFilters ? (
              <Button variant="secondary" onClick={() => { setStoreId(""); setStatus(""); }}>Clear filters</Button>
            ) : canEdit ? (
              <Button onClick={() => edit()}>Add cash report</Button>
            ) : undefined
          }
          toolbar={
            <FilterBar active={hasFilters} onClear={() => { setStoreId(""); setStatus(""); }}>
              <Input
                type="month"
                aria-label="Filter by month"
                value={month}
                onChange={e => { if (e.target.value) setMonth(e.target.value); }}
                className={cn(FILTER_PILL_CONTROL_CLASS, "w-auto")}
              />
              <FilterDivider />
              <Select
                aria-label="Filter by store"
                value={storeId}
                onChange={e => setStoreId(e.target.value)}
                className={cn(FILTER_PILL_CONTROL_CLASS, "w-auto max-w-44")}
              >
                <option value="">All stores</option>
                {data?.stores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
              <FilterDivider />
              <Select
                aria-label="Filter by status"
                value={status}
                onChange={e => setStatus(e.target.value)}
                className={cn(FILTER_PILL_CONTROL_CLASS, "w-auto")}
              >
                <option value="">All statuses</option>
                <option value="pending">Pending pickup</option>
                <option value="picked">Picked up</option>
              </Select>
            </FilterBar>
          }
        />
      </Card>
    )}
    <Modal
      open={dialog}
      onClose={() => { if (!saving) setDialog(false); }}
      title={form.version ? "Edit cash report" : "Add cash report"}
      width="lg"
      footer={
        <>
          <Button variant="secondary" onClick={() => setDialog(false)} disabled={saving}>Cancel</Button>
          <Button type="submit" form="cash-report-form" loading={saving}>Save report</Button>
        </>
      }
    >
      <form id="cash-report-form" onSubmit={submit} className="space-y-4">
        {formError && <div id="cash-form-error" role="alert"><Alert tone="error">{formError}</Alert></div>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Store"><Select required disabled={!!form.version} value={form.storeId} onChange={e => setForm({ ...form, storeId: e.target.value })}><option value="">Choose a store</option>{data?.stores.filter(s => s.status === "ACTIVE").map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
          <Field label="Date"><Input type="date" required disabled={!!form.version} max={toDateInput(new Date())} min={employee ? `${toDateInput(new Date()).slice(0, 7)}-01` : undefined} value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} /></Field>
          {moneyFields.map(([key, label]) => <Field key={key} label={label}><Input inputMode="decimal" required={key !== "counted"} value={form[key]} onChange={e => setForm({ ...form, [key]: e.target.value })} aria-describedby={formError ? "cash-form-error" : undefined} /></Field>)}
          <Field label="Withdrawal / loan details and count differences" className="sm:col-span-2"><Textarea maxLength={2000} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} /></Field>
        </div>
        <p className="text-sm text-muted-foreground">Expected cash = cash received − Adnan cash − employee cash − expenses. Recording a loan here does not deduct it from payroll.</p>
      </form>
    </Modal>
    <Modal
      open={!!pickup}
      onClose={() => { if (!saving) setPickup(null); }}
      title={pickup?.action === "reopen" ? "Reopen cash report" : "Record cash pickup"}
      footer={
        <>
          <Button variant="secondary" onClick={() => setPickup(null)} disabled={saving}>Cancel</Button>
          <Button type="submit" form="cash-pickup-form" loading={saving}>{pickup?.action === "reopen" ? "Reopen report" : "Confirm pickup"}</Button>
        </>
      }
    >
      <form id="cash-pickup-form" className="space-y-4" onSubmit={async e => { e.preventDefault(); if (!pickup || saving) return; setSaving(true); setFormError(""); try { await api.post(endpoint, { companyId, storeId: pickup.row.storeId, date: pickup.row.date, version: pickup.row.version, action: pickup.action, notes: reason }); setPickup(null); await load(); } catch (err) { setFormError(formatApiError(err)); } finally { setSaving(false); } }}>
        {formError && <Alert tone="error">{formError}</Alert>}
        <p className="text-sm font-medium text-foreground">{pickup?.row.store.name} · {pickup?.row.date} · {pickup && formatCents(balance(pickup.row))}</p>
        <p className="text-sm text-muted-foreground">{pickup?.action === "reopen" ? "Reopening allows edits and returns this report to pending pickup." : "Confirm the cash has been physically collected. This locks the report and records your name and the pickup time. Bank deposit verification is separate."}</p>
        <Field label={pickup?.action === "reopen" ? "Reason" : "Pickup notes"}><Textarea required={pickup?.action === "reopen"} maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} /></Field>
      </form>
    </Modal>
    <Modal
      open={linksModalOpen}
      onClose={() => setLinksModalOpen(false)}
      title="Employee portal & cash links"
      width="lg"
      footer={<Button variant="secondary" onClick={() => setLinksModalOpen(false)}>Close</Button>}
    >
      <div className="space-y-3">
        <p className="text-xs text-muted-foreground">
          Issue or refresh monthly portal links for cash submission and employee self-onboarding. New links replace any unused link for that employee.
        </p>
        {linksLoading ? (
          <div className="rounded-lg border border-border overflow-hidden">
            <TableSkeleton rows={4} columns={3} showToolbar={false} />
          </div>
        ) : portalEmployees.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No active employees in scope.</p>
        ) : (
          <div className="max-h-96 divide-y divide-border overflow-y-auto rounded-lg border border-border">
            {portalEmployees.map((emp) => {
              const url = generatedUrls[emp.id];
              return (
                <div key={emp.id} className="space-y-2 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground">{emp.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {emp.storeNames.length ? emp.storeNames.join(", ") : "No assigned store"}
                        {emp.activeLink
                          ? ` · Active link until ${new Date(emp.activeLink.expiresAt).toLocaleDateString()}`
                          : " · No active link"}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant={url ? "secondary" : "primary"}
                      loading={linkGeneratingId === emp.id}
                      onClick={() => void generatePortalLink(emp.id)}
                    >
                      <Copy className="size-3.5" />
                      {url ? "Refresh link" : emp.activeLink ? "Replace & copy" : "Generate link"}
                    </Button>
                  </div>
                  {url && (
                    <Input
                      value={url}
                      readOnly
                      onFocus={(e) => e.currentTarget.select()}
                      className="h-9 text-xs"
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  </div>;
}
