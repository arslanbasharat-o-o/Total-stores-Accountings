"use client";

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { api, formatApiError } from "@/lib/client";
import { centsToMajorString, formatCents } from "@/lib/money";
import { toDateInput } from "@/lib/dates";
import { Alert, Button, Card, DataTable, Field, Input, LoadingBlock, Modal, Select, StatCard, Textarea, toast } from "@/components/ui";

type Report = { id: string; storeId: string; store: { name: string }; date: string; cashCents: number; adnanCents: number; employeeCents: number; expenseCents: number; countedCents: number | null; notes: string; pickedUpAt: string | null; pickedUpBy: string | null; updatedBy: string; version: number };
type Data = { stores: { id: string; name: string; status: string }[]; reports: Report[] };
const balance = (r: Report) => r.cashCents - r.adnanCents - r.employeeCents - r.expenseCents;
const moneyFields = [["cash", "Cash received"], ["adnan", "Adnan cash"], ["employee", "Employee cash / loans"], ["expense", "Expenses"], ["counted", "Actual cash count"]] as const;
const fresh = () => ({ storeId: "", date: toDateInput(new Date()), cash: "0.00", adnan: "0.00", employee: "0.00", expense: "0.00", counted: "", notes: "", version: 0 });

export function CashReports({ endpoint, companyId, canEdit = true, canPickup = false, employee = false }: { endpoint: string; companyId?: string; canEdit?: boolean; canPickup?: boolean; employee?: boolean }) {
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
    { id: "status", header: "Status", accessorFn: r => r.pickedUpAt ? "Picked up" : "Pending pickup", cell: ({ row }) => <span className="whitespace-nowrap"><span aria-hidden="true" className={`mr-2 inline-block size-1.5 rounded-full ${row.original.pickedUpAt ? "bg-success" : "bg-warning"}`} />{row.original.pickedUpAt ? "Picked up" : "Pending pickup"}</span> },
    { accessorKey: "pickedUpAt", header: "Picked up", cell: ({ row }) => row.original.pickedUpAt ? new Date(row.original.pickedUpAt).toLocaleString() : "—" },
    { accessorKey: "pickedUpBy", header: "Picked up by" },
    { accessorKey: "notes", header: "Notes", cell: ({ row }) => <span className="block min-w-40 max-w-72 whitespace-pre-wrap">{row.original.notes || "—"}</span> },
    { accessorKey: "updatedBy", header: "Updated by" },
    { id: "actions", header: "Actions", cell: ({ row }) => <div className="flex gap-2">{canEdit && !row.original.pickedUpAt && <Button size="sm" variant="secondary" onClick={() => edit(row.original)}>Edit</Button>}{canPickup && <Button size="sm" variant="secondary" onClick={() => { setPickup({ row: row.original, action: row.original.pickedUpAt ? "reopen" : "pickup" }); setReason(""); setFormError(""); }}>{row.original.pickedUpAt ? "Reopen" : "Record pickup"}</Button>}</div> },
  ];
  return <div className="space-y-5">
    <div className="flex flex-wrap items-end gap-3">
      <Field label="Month"><Input type="month" value={month} onChange={e => setMonth(e.target.value)} /></Field>
      <Field label="Store"><Select value={storeId} onChange={e => setStoreId(e.target.value)}><option value="">All stores</option>{data?.stores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
      <Field label="Status"><Select value={status} onChange={e => setStatus(e.target.value)}><option value="">All statuses</option><option value="pending">Pending pickup</option><option value="picked">Picked up</option></Select></Field>
      <Button variant="secondary" onClick={() => void load()} disabled={loading}>Refresh</Button>
      {canEdit && <Button onClick={() => edit()}>Add cash report</Button>}
    </div>
    {error && <Alert tone="error">{error}</Alert>}
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard label="Cash received" value={formatCents(reports.reduce((n, r) => n + r.cashCents, 0))} />
      <StatCard label="Withdrawals and expenses" value={formatCents(reports.reduce((n, r) => n + r.adnanCents + r.employeeCents + r.expenseCents, 0))} />
      <StatCard label="Pending pickup" value={formatCents(reports.filter(r => !r.pickedUpAt).reduce((n, r) => n + balance(r), 0))} />
      <StatCard label="Picked up" value={formatCents(reports.filter(r => r.pickedUpAt).reduce((n, r) => n + balance(r), 0))} />
    </div>
    {loading ? <LoadingBlock /> : <Card><DataTable ariaLabel="Cash reports" data={reports} columns={columns} emptyTitle="No cash reports this month" /></Card>}
    <Modal open={dialog} onClose={() => { if (!saving) setDialog(false); }} title={form.version ? "Edit cash report" : "Add cash report"} width="lg">
      <form onSubmit={submit} className="space-y-4">
        {formError && <div id="cash-form-error" role="alert"><Alert tone="error">{formError}</Alert></div>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Store"><Select required disabled={!!form.version} value={form.storeId} onChange={e => setForm({ ...form, storeId: e.target.value })}><option value="">Choose a store</option>{data?.stores.filter(s => s.status === "ACTIVE").map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
          <Field label="Date"><Input type="date" required disabled={!!form.version} max={toDateInput(new Date())} min={employee ? `${toDateInput(new Date()).slice(0, 7)}-01` : undefined} value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} /></Field>
          {moneyFields.map(([key, label]) => <Field key={key} label={label}><Input inputMode="decimal" required={key !== "counted"} value={form[key]} onChange={e => setForm({ ...form, [key]: e.target.value })} aria-describedby={formError ? "cash-form-error" : undefined} /></Field>)}
          <Field label="Withdrawal / loan details and count differences" className="sm:col-span-2"><Textarea maxLength={2000} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} /></Field>
        </div>
        <p className="text-sm text-muted-foreground">Expected cash = cash received − Adnan cash − employee cash − expenses. Recording a loan here does not deduct it from payroll.</p>
        <Button type="submit" loading={saving}>Save report</Button>
      </form>
    </Modal>
    <Modal open={!!pickup} onClose={() => { if (!saving) setPickup(null); }} title={pickup?.action === "reopen" ? "Reopen cash report" : "Record cash pickup"}>
      <form className="space-y-4" onSubmit={async e => { e.preventDefault(); if (!pickup || saving) return; setSaving(true); setFormError(""); try { await api.post(endpoint, { companyId, storeId: pickup.row.storeId, date: pickup.row.date, version: pickup.row.version, action: pickup.action, notes: reason }); setPickup(null); await load(); } catch (err) { setFormError(formatApiError(err)); } finally { setSaving(false); } }}>
        {formError && <Alert tone="error">{formError}</Alert>}
        <p>{pickup?.row.store.name} · {pickup?.row.date} · {pickup && formatCents(balance(pickup.row))}</p>
        <p className="text-sm text-muted-foreground">{pickup?.action === "reopen" ? "Reopening allows edits and returns this report to pending pickup." : "Confirm the cash has been physically collected. This locks the report and records your name and the pickup time. Bank deposit verification is separate."}</p>
        <Field label={pickup?.action === "reopen" ? "Reason" : "Pickup notes"}><Textarea required={pickup?.action === "reopen"} maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} /></Field>
        <Button type="submit" loading={saving}>{pickup?.action === "reopen" ? "Reopen report" : "Confirm pickup"}</Button>
      </form>
    </Modal>
  </div>;
}
