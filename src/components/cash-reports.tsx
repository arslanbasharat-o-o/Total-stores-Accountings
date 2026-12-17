"use client";

import * as React from "react";
import {
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  FileText,
  History,
  Link2,
  Plus,
  Receipt,
  Trash2,
  Upload,
} from "lucide-react";
import { api } from "@/lib/client";
import { formatCents } from "@/lib/money";
import { formatDate, toDateInput } from "@/lib/dates";
import { cn } from "@/lib/utils";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  DatePicker,
  EmptyState,
  Field,
  FileName,
  Input,
  KpiSkeletonStrip,
  LoadingBar,
  Modal,
  Money,
  PageHeader,
  Select,
  StatCard,
  StepProgress,
  Table,
  TableSkeleton,
  Td,
  Textarea,
  Th,
  toast,
} from "@/components/ui";
import type { CashPosPreviewResult } from "@/server/services/cashPosImport";

type CashStatus = "PENDING" | "SUBMITTED" | "VERIFIED" | "PICKED_UP";

interface CashReceiptItem {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  label: string;
  amountCents: number | null;
  uploadedBy: string;
  createdAt: string;
}

interface Report {
  id: string;
  storeId: string;
  store: { name: string };
  date: string;
  cashCents: number;
  posExpectedCents: number | null;
  posTransactionCount: number;
  posImport: { id: string; fileName: string; createdAt: string } | null;
  adnanCents: number;
  employeeCents: number;
  expenseCents: number;
  countedCents: number | null;
  notes: string;
  verificationStatus: CashStatus;
  submittedAt: string | null;
  submittedBy: string | null;
  verifiedAt: string | null;
  verifiedBy: string | null;
  pickedUpAt: string | null;
  pickedUpBy: string | null;
  updatedBy: string;
  version: number;
  receipts: CashReceiptItem[];
}

interface PosImportBatch {
  id: string;
  fileName: string;
  periodFrom: string;
  periodTo: string;
  totalRows: number;
  processedCashRows: number;
  skippedRows: number;
  storeDayCount: number;
  totalCashCents: number;
  notificationsSent: number;
  uploadedByEmail: string;
  createdAt: string;
}

interface PortalEmployeeLink {
  id: string;
  employeeNumber: string;
  name: string;
  email: string | null;
  storeNames: string[];
  activeLink: {
    id: string;
    expiresAt: string;
    persistent: boolean;
    createdAt: string;
  } | null;
}

interface CashData {
  stores: { id: string; name: string; status: string }[];
  reports: Report[];
  posImports?: PosImportBatch[];
}

type StatusFilter = "all" | "PENDING" | "SUBMITTED" | "VERIFIED_OR_PICKED_UP";

const toMoneyInput = (cents: number) => (cents / 100).toFixed(2);

const STATUS_META: Record<CashStatus, { label: string; tone: "amber" | "blue" | "green" | "neutral" }> = {
  PENDING: { label: "Pending", tone: "amber" },
  SUBMITTED: { label: "Submitted", tone: "blue" },
  VERIFIED: { label: "Verified", tone: "green" },
  PICKED_UP: { label: "Picked up", tone: "green" },
};

const moneyFields = [
  ["cash", "Cash received (POS)"],
  ["adnan", "Adnan cash"],
  ["employee", "Employee cash / loans"],
  ["expense", "Cash purchases / expenses"],
  ["counted", "Actual cash count"],
] as const;

const balance = (r: { cashCents: number; adnanCents: number; employeeCents: number; expenseCents: number }) =>
  r.cashCents - r.adnanCents - r.employeeCents - r.expenseCents;

function blankForm(storeId: string, date: string) {
  return {
    storeId,
    date,
    cash: "0.00",
    adnan: "0.00",
    employee: "0.00",
    expense: "0.00",
    counted: "",
    notes: "",
    version: 0,
  };
}

function PosImportModal({
  open,
  onClose,
  companyId,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  companyId: string;
  onImported: (periodFrom: string) => void;
}) {
  const [file, setFile] = React.useState<File | null>(null);
  const [preview, setPreview] = React.useState<CashPosPreviewResult | null>(null);
  const [mappings, setMappings] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState<"preview" | "commit" | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) {
      setFile(null);
      setPreview(null);
      setMappings({});
      setError(null);
      setBusy(null);
    }
  }, [open]);

  const runRequest = async (selectedFile: File, mode: "preview" | "commit", nextMappings: Record<string, string>) => {
    setBusy(mode);
    setError(null);
    try {
      const form = new FormData();
      form.set("companyId", companyId);
      form.set("mode", mode);
      form.set("file", selectedFile);
      form.set("storeMappings", JSON.stringify(nextMappings));
      const res = await fetch("/api/cash/import", { method: "POST", body: form });
      const payload = (await res.json().catch(() => ({}))) as {
        data?: CashPosPreviewResult & { importBatch?: PosImportBatch; summary?: { notificationsSent: number; importedDays: number } };
        error?: string;
      };
      if (!res.ok) throw new Error(payload.error || "Unable to process POS spreadsheet");
      if (mode === "preview" && payload.data) {
        setPreview(payload.data);
      } else if (mode === "commit" && payload.data) {
        const sent = payload.data.summary?.notificationsSent ?? payload.data.importBatch?.notificationsSent ?? 0;
        const days = payload.data.summary?.importedDays ?? 0;
        toast.success(`Imported ${days} store-day cash records and sent ${sent} employee notification${sent === 1 ? "" : "s"}`);
        onImported(preview?.periodFrom ?? payload.data.importBatch?.periodFrom ?? "");
        onClose();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "POS import failed");
    } finally {
      setBusy(null);
    }
  };

  const handleFileChange = (nextFile: File | null) => {
    setFile(nextFile);
    setPreview(null);
    setMappings({});
    setError(null);
    if (nextFile) void runRequest(nextFile, "preview", {});
  };

  const handleMapStore = (rawStore: string, storeId: string) => {
    const next = { ...mappings, [rawStore]: storeId };
    setMappings(next);
    if (file) void runRequest(file, "preview", next);
  };

  const step = !preview ? 1 : 2;

  return (
    <Modal open={open} onClose={onClose} title="Import POS register sheet" width="xl">
      <div className="space-y-4">
        <StepProgress
          step={step}
          total={2}
          label={step === 1 ? "Select POS cash register export (.xlsx / .csv)" : "Review filtered Cash tenders & store notifications"}
        />
        {error && <Alert tone="error">{error}</Alert>}

        <Field
          label="POS transaction sheet (.xlsx or .csv)"
          hint="Only Processed Cash tenders are included (Sales minus Returns). Cards, Checks, and Failed/Voided rows are filtered out."
        >
          <input
            type="file"
            accept=".xlsx,.csv"
            disabled={busy !== null}
            onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
            className="block w-full cursor-pointer rounded-lg border border-dashed border-border bg-input px-3 py-2.5 text-sm text-foreground file:mr-3 file:rounded-md file:border-0 file:bg-primary file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-primary-foreground hover:bg-muted/50"
          />
        </Field>

        {busy === "preview" && (
          <div className="rounded-lg border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
            Parsing POS rows, filtering Cash tenders, and matching stores...
          </div>
        )}

        {preview && (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-border bg-card p-3">
                <p className="text-xs text-muted-foreground">Processed Cash</p>
                <p className="mt-1 text-lg font-medium tabular-nums">{preview.processedCashRows}</p>
                <p className="text-xs text-muted-foreground">of {preview.totalRows} rows</p>
              </div>
              <div className="rounded-lg border border-border bg-card p-3">
                <p className="text-xs text-muted-foreground">Net POS cash</p>
                <p className="mt-1 text-lg font-medium text-success tabular-nums">{formatCents(preview.totalNetCashCents)}</p>
                <p className="text-xs text-muted-foreground">{preview.periodFrom} to {preview.periodTo}</p>
              </div>
              <div className="rounded-lg border border-border bg-card p-3">
                <p className="text-xs text-muted-foreground">Non-cash skipped</p>
                <p className="mt-1 text-lg font-medium tabular-nums">{preview.nonCashRows}</p>
                <p className="text-xs text-muted-foreground">Card / Check / Other</p>
              </div>
              <div className="rounded-lg border border-border bg-card p-3">
                <p className="text-xs text-muted-foreground">Failed / voided cash</p>
                <p className="mt-1 text-lg font-medium text-warning tabular-nums">{preview.failedOrVoidedCashRows}</p>
                <p className="text-xs text-muted-foreground">Excluded automatically</p>
              </div>
            </div>

            {preview.unmatchedStoreCount > 0 && (
              <Alert tone="warning">
                {preview.unmatchedStoreCount} POS store{preview.unmatchedStoreCount === 1 ? "" : "s"} could not be matched automatically. Select the matching store below before importing.
              </Alert>
            )}

            <div className="max-h-72 overflow-auto rounded-lg border border-border">
              <Table>
                <thead>
                  <tr>
                    <Th>POS store</Th>
                    <Th>Matched store</Th>
                    <Th className="text-right">Txns</Th>
                    <Th className="text-right">Days</Th>
                    <Th className="text-right">Net Cash</Th>
                    <Th className="text-right">Notify</Th>
                  </tr>
                </thead>
                <tbody>
                  {preview.stores.map((s) => (
                    <tr key={s.rawStore} className="hover:bg-muted/30">
                      <Td>
                        <div className="font-medium text-foreground">{s.rawStore}</div>
                        {s.cashiers.length > 0 && (
                          <div className="text-xs text-muted-foreground">{s.cashiers.join(", ")}</div>
                        )}
                      </Td>
                      <Td>
                        <Select
                          value={s.matchedStoreId ?? ""}
                          onChange={(e) => handleMapStore(s.rawStore, e.target.value)}
                          aria-label={`Map store ${s.rawStore}`}
                        >
                          <option value="">Select store...</option>
                          {preview.availableStores.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.name}
                            </option>
                          ))}
                        </Select>
                      </Td>
                      <Td className="text-right tabular-nums">{s.transactionCount}</Td>
                      <Td className="text-right tabular-nums">{s.dayCount}</Td>
                      <Td className="text-right tabular-nums font-medium">{formatCents(s.netCashCents)}</Td>
                      <Td className="text-right">
                        <Badge tone={s.assignedEmployeesCount > 0 ? "blue" : "neutral"}>
                          {s.assignedEmployeesCount} emp
                        </Badge>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose} disabled={busy === "commit"}>
            Cancel
          </Button>
          <Button
            onClick={() => file && runRequest(file, "commit", mappings)}
            disabled={!file || !preview || preview.unmatchedStoreCount > 0 || busy !== null}
          >
            {busy === "commit" ? "Importing..." : `Import ${preview?.storeDays.length ?? 0} store-days & notify`}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function CashReports({
  endpoint,
  companyId,
  title,
  canEdit = true,
  canPickup = false,
  canManageLinks = false,
  canImportPos = false,
  employee = false,
}: {
  endpoint: string;
  companyId?: string;
  title?: string;
  canEdit?: boolean;
  canPickup?: boolean;
  canManageLinks?: boolean;
  canImportPos?: boolean;
  employee?: boolean;
}) {
  const [month, setMonth] = React.useState(() => toDateInput(new Date()).slice(0, 7));
  const [data, setData] = React.useState<CashData | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [storeFilter, setStoreFilter] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>("all");

  const [open, setOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<Report | null>(null);
  const [form, setForm] = React.useState(() => blankForm("", toDateInput(new Date())));
  const [saving, setSaving] = React.useState(false);
  const [modalError, setModalError] = React.useState<string | null>(null);

  const [receiptFile, setReceiptFile] = React.useState<File | null>(null);
  const [receiptLabel, setReceiptLabel] = React.useState("");
  const [receiptAmount, setReceiptAmount] = React.useState("");
  const [receiptBusy, setReceiptBusy] = React.useState(false);

  const [importOpen, setImportOpen] = React.useState(false);
  const [historyOpen, setHistoryOpen] = React.useState(false);

  const [linksOpen, setLinksOpen] = React.useState(false);
  const [portalEmployees, setPortalEmployees] = React.useState<PortalEmployeeLink[]>([]);
  const [linksLoading, setLinksLoading] = React.useState(false);
  const [issuingFor, setIssuingFor] = React.useState<string | null>(null);
  const [latestIssued, setLatestIssued] = React.useState<{ employeeName: string; url: string; expiresAt: string } | null>(null);
  const deepLinkHandledRef = React.useRef(false);

  const today = toDateInput(new Date());

  // Initialize selected month from URL query when navigating from a notification bell link.
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const paramMonth = params.get("month");
    if (paramMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(paramMonth)) {
      setMonth(paramMonth);
    }
  }, []);

  const load = React.useCallback(async (targetMonth = month) => {
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams({ month: targetMonth, ...(companyId ? { companyId } : {}) });
      const res = await api.get<CashData>(`${endpoint}?${q.toString()}`);
      setData(res);
      return res;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load cash reports");
      return null;
    } finally {
      setLoading(false);
    }
  }, [companyId, endpoint, month]);

  React.useEffect(() => {
    void load(month);
  }, [load, month]);

  const activeStores = React.useMemo(
    () => (data?.stores ?? []).filter((s) => s.status === "ACTIVE"),
    [data?.stores],
  );

  const openReportModal = React.useCallback((r: Report) => {
    setEditing(r);
    setForm({
      storeId: r.storeId,
      date: r.date,
      cash: toMoneyInput(r.cashCents),
      adnan: toMoneyInput(r.adnanCents),
      employee: toMoneyInput(r.employeeCents),
      expense: toMoneyInput(r.expenseCents),
      counted: r.countedCents === null ? "" : toMoneyInput(r.countedCents),
      notes: r.notes,
      version: r.version,
    });
    setReceiptFile(null);
    setReceiptLabel("");
    setReceiptAmount("");
    setModalError(null);
    setOpen(true);
  }, []);

  // Open specific store+date cash modal automatically once when linked from a CASH_PENDING notification.
  React.useEffect(() => {
    if (deepLinkHandledRef.current || !data || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const paramStoreId = params.get("storeId");
    const paramDate = params.get("date");
    if (!paramStoreId || !paramDate) return;
    const match = data.reports.find((r) => r.storeId === paramStoreId && r.date === paramDate);
    if (match) {
      deepLinkHandledRef.current = true;
      openReportModal(match);
    }
  }, [data, openReportModal]);

  const openNewModal = () => {
    const firstActive = activeStores[0]?.id ?? "";
    setEditing(null);
    setForm(blankForm(firstActive, today));
    setReceiptFile(null);
    setReceiptLabel("");
    setReceiptAmount("");
    setModalError(null);
    setOpen(true);
  };

  const loadPortalLinks = React.useCallback(async () => {
    if (!companyId) return;
    setLinksLoading(true);
    try {
      const items = await api.get<PortalEmployeeLink[]>(`/api/cash/portal-links?companyId=${encodeURIComponent(companyId)}`);
      setPortalEmployees(items);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to load employee links");
    } finally {
      setLinksLoading(false);
    }
  }, [companyId]);

  const openLinksModal = () => {
    setLatestIssued(null);
    setLinksOpen(true);
    void loadPortalLinks();
  };

  const issueLink = async (emp: PortalEmployeeLink) => {
    setIssuingFor(emp.id);
    try {
      const result = await api.post<{ url: string; expiresAt: string }>("/api/cash/portal-links", { employeeId: emp.id });
      setLatestIssued({ employeeName: emp.name, url: result.url, expiresAt: result.expiresAt });
      toast.success(`Issued ongoing employee portal link for ${emp.name}`);
      await loadPortalLinks();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to issue employee link");
    } finally {
      setIssuingFor(null);
    }
  };

  const copyUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Portal link copied");
    } catch {
      toast.error("Copy failed; please copy the link manually");
    }
  };

  const saveReport = async (action: "save" | "submit" | "verify" | "pickup" | "reopen") => {
    setSaving(true);
    setModalError(null);
    try {
      const isLifecycle = action === "verify" || action === "pickup" || action === "reopen";
      await api.post(endpoint, {
        ...form,
        companyId,
        action,
        ...(isLifecycle ? { storeId: editing?.storeId ?? form.storeId, date: editing?.date ?? form.date, version: editing?.version ?? form.version } : {}),
      });
      toast.success(
        action === "verify"
          ? "Cash report verified"
          : action === "pickup"
            ? "Cash marked picked up"
            : action === "reopen"
              ? "Cash report reopened"
              : "Cash report submitted",
      );
      setOpen(false);
      await load(month);
    } catch (e) {
      setModalError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const uploadReceipt = async () => {
    if (!editing?.id || !receiptFile) return;
    setReceiptBusy(true);
    setModalError(null);
    try {
      const body = new FormData();
      body.set("file", receiptFile);
      if (receiptLabel.trim()) body.set("label", receiptLabel.trim());
      if (receiptAmount.trim()) body.set("amount", receiptAmount.trim());
      const res = await fetch(`/api/cash/${editing.id}/receipts`, { method: "POST", body });
      const payload = (await res.json().catch(() => ({}))) as { data?: CashReceiptItem; error?: string };
      if (!res.ok || !payload.data) throw new Error(payload.error || "Receipt upload failed");
      const created = payload.data;
      setEditing((curr) => (curr ? { ...curr, receipts: [...curr.receipts, created] } : curr));
      setReceiptFile(null);
      setReceiptLabel("");
      setReceiptAmount("");
      toast.success("Receipt uploaded");
      await load(month);
    } catch (e) {
      setModalError(e instanceof Error ? e.message : "Receipt upload failed");
    } finally {
      setReceiptBusy(false);
    }
  };

  const deleteReceipt = async (receiptId: string) => {
    if (!editing?.id) return;
    setReceiptBusy(true);
    setModalError(null);
    try {
      const res = await fetch(`/api/cash/${editing.id}/receipts/${receiptId}`, { method: "DELETE" });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(payload.error || "Could not remove receipt");
      setEditing((curr) => (curr ? { ...curr, receipts: curr.receipts.filter((r) => r.id !== receiptId) } : curr));
      toast.success("Receipt removed");
      await load(month);
    } catch (e) {
      setModalError(e instanceof Error ? e.message : "Could not remove receipt");
    } finally {
      setReceiptBusy(false);
    }
  };

  const reports = React.useMemo(() => data?.reports ?? [], [data?.reports]);
  const summary = React.useMemo(() => {
    let totalCashCents = 0;
    let pendingCount = 0;
    let pendingCashCents = 0;
    let submittedCount = 0;
    let submittedCashCents = 0;
    let settledCount = 0;
    let settledCashCents = 0;
    for (const r of reports) {
      totalCashCents += r.cashCents;
      if (r.verificationStatus === "PENDING") {
        pendingCount += 1;
        pendingCashCents += r.cashCents;
      } else if (r.verificationStatus === "SUBMITTED") {
        submittedCount += 1;
        submittedCashCents += r.cashCents;
      } else {
        settledCount += 1;
        settledCashCents += r.cashCents;
      }
    }
    return { totalCashCents, pendingCount, pendingCashCents, submittedCount, submittedCashCents, settledCount, settledCashCents };
  }, [reports]);

  const filteredReports = React.useMemo(
    () =>
      reports.filter((r) => {
        if (storeFilter && r.storeId !== storeFilter) return false;
        if (statusFilter === "PENDING" && r.verificationStatus !== "PENDING") return false;
        if (statusFilter === "SUBMITTED" && r.verificationStatus !== "SUBMITTED") return false;
        if (statusFilter === "VERIFIED_OR_PICKED_UP" && r.verificationStatus !== "VERIFIED" && r.verificationStatus !== "PICKED_UP") return false;
        return true;
      }),
    [reports, statusFilter, storeFilter],
  );

  const editingLocked = editing?.verificationStatus === "VERIFIED" || editing?.verificationStatus === "PICKED_UP";
  const editingBalance =
    Math.round((Number(form.cash) || 0) * 100) -
    Math.round((Number(form.adnan) || 0) * 100) -
    Math.round((Number(form.employee) || 0) * 100) -
    Math.round((Number(form.expense) || 0) * 100);

  return (
    <div className="ui-page-enter space-y-6">
      {title && (
        <PageHeader
          title={title}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Input
                type="month"
                value={month}
                onChange={(e) => e.target.value && setMonth(e.target.value)}
                className="h-9 w-40 text-sm"
                aria-label="Filter cash reports by month"
              />
              {canImportPos && companyId && !employee && (
                <>
                  <Button variant="secondary" size="sm" onClick={() => setImportOpen(true)}>
                    <Upload className="h-4 w-4" />
                    Import POS sheet
                  </Button>
                  {(data?.posImports?.length ?? 0) > 0 && (
                    <Button variant="secondary" size="sm" onClick={() => setHistoryOpen(true)}>
                      <History className="h-4 w-4" />
                      POS history ({data?.posImports?.length})
                    </Button>
                  )}
                </>
              )}
              {canManageLinks && companyId && !employee && (
                <Button variant="secondary" size="sm" onClick={openLinksModal}>
                  <Link2 className="h-4 w-4" />
                  Employee links
                </Button>
              )}
              {canEdit && (
                <Button size="sm" onClick={openNewModal} disabled={!activeStores.length}>
                  <Plus className="h-4 w-4" />
                  New cash entry
                </Button>
              )}
            </div>
          }
        />
      )}

      {!title && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Input
            type="month"
            value={month}
            onChange={(e) => e.target.value && setMonth(e.target.value)}
            className="h-9 w-40 text-sm"
            aria-label="Filter cash reports by month"
          />
          {canEdit && (
            <Button size="sm" onClick={openNewModal} disabled={!activeStores.length}>
              <Plus className="h-4 w-4" />
              New cash entry
            </Button>
          )}
        </div>
      )}

      {error && <Alert tone="error">{error}</Alert>}

      {loading && !data ? (
        <>
          <KpiSkeletonStrip count={4} />
          <Card>
            <CardHeader title="Daily cash & verification" />
            <TableSkeleton rows={6} columns={7} />
          </Card>
        </>
      ) : (
        <>
          <div className="ui-kpi-grid grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Total cash in month"
              value={formatCents(summary.totalCashCents)}
              hint={`${reports.length} store-day report${reports.length === 1 ? "" : "s"}`}
              active={statusFilter === "all"}
              onClick={() => setStatusFilter("all")}
            />
            <StatCard
              label="Pending employee entry"
              value={summary.pendingCount}
              hint={`${formatCents(summary.pendingCashCents)} awaiting submission`}
              tone={summary.pendingCount > 0 ? "warning" : "default"}
              active={statusFilter === "PENDING"}
              onClick={() => setStatusFilter((curr) => (curr === "PENDING" ? "all" : "PENDING"))}
            />
            <StatCard
              label="Awaiting verification"
              value={summary.submittedCount}
              hint={`${formatCents(summary.submittedCashCents)} ready to review`}
              tone={summary.submittedCount > 0 ? "default" : "default"}
              active={statusFilter === "SUBMITTED"}
              onClick={() => setStatusFilter((curr) => (curr === "SUBMITTED" ? "all" : "SUBMITTED"))}
            />
            <StatCard
              label="Verified & picked up"
              value={summary.settledCount}
              hint={`${formatCents(summary.settledCashCents)} settled`}
              tone="success"
              active={statusFilter === "VERIFIED_OR_PICKED_UP"}
              onClick={() => setStatusFilter((curr) => (curr === "VERIFIED_OR_PICKED_UP" ? "all" : "VERIFIED_OR_PICKED_UP"))}
            />
          </div>

          <Card>
            <CardHeader
              title="Daily cash & verification"
              action={
                <div className="flex flex-wrap items-center gap-2">
                  {(data?.stores.length ?? 0) > 1 && (
                    <Select
                      value={storeFilter}
                      onChange={(e) => setStoreFilter(e.target.value)}
                      className="h-9 w-52 text-sm"
                      aria-label="Filter by store"
                    >
                      <option value="">All stores ({data?.stores.length ?? 0})</option>
                      {(data?.stores ?? []).map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </Select>
                  )}
                </div>
              }
            />
            <LoadingBar active={loading} />
            {!filteredReports.length ? (
              <EmptyState
                title={reports.length ? "No matching cash records" : `No cash reports for ${month}`}
                description={
                  reports.length
                    ? "Try clearing the store or KPI status filter."
                    : canImportPos
                      ? "Import a POS register export to calculate Cash tenders and notify store employees, or record an entry manually."
                      : "Pending store cash tasks from POS imports or manual entries will appear here."
                }
                action={
                  reports.length ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setStoreFilter("");
                        setStatusFilter("all");
                      }}
                    >
                      Reset filters
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <>
                <div className="hidden md:block">
                  <Table>
                    <thead>
                      <tr>
                        <Th>Date</Th>
                        <Th>Store</Th>
                        <Th className="text-right">Cash</Th>
                        <Th className="text-right">Expenses / Out</Th>
                        <Th className="text-right">Balance</Th>
                        <Th className="text-center">Receipts</Th>
                        <Th>Status</Th>
                        <Th>Updated by</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredReports.map((r) => {
                        const outCents = r.adnanCents + r.employeeCents + r.expenseCents;
                        const statusInfo = STATUS_META[r.verificationStatus] ?? STATUS_META.PENDING;
                        return (
                          <tr
                            key={r.id}
                            className="cursor-pointer transition-colors hover:bg-muted/40"
                            onClick={() => openReportModal(r)}
                          >
                            <Td className="tabular-nums font-medium">{formatDate(r.date)}</Td>
                            <Td>
                              <div className="font-medium text-foreground">{r.store.name}</div>
                              {r.posTransactionCount > 0 && (
                                <div className="text-xs text-muted-foreground">
                                  POS: {r.posTransactionCount} cash txn{r.posTransactionCount === 1 ? "" : "s"}
                                </div>
                              )}
                            </Td>
                            <Td className="text-right tabular-nums">
                              <Money cents={r.cashCents} />
                            </Td>
                            <Td className="text-right tabular-nums text-muted-foreground">
                              <Money cents={outCents} />
                            </Td>
                            <Td className="text-right tabular-nums font-medium">
                              <Money cents={balance(r)} />
                            </Td>
                            <Td className="text-center">
                              {r.receipts.length > 0 ? (
                                <Badge tone="blue">{r.receipts.length} file{r.receipts.length === 1 ? "" : "s"}</Badge>
                              ) : (
                                <span className="text-xs text-muted-foreground">—</span>
                              )}
                            </Td>
                            <Td>
                              <Badge tone={statusInfo.tone}>{statusInfo.label}</Badge>
                            </Td>
                            <Td className="text-xs text-muted-foreground">{r.updatedBy}</Td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </Table>
                </div>

                <div className="divide-y divide-border md:hidden">
                  {filteredReports.map((r) => {
                    const outCents = r.adnanCents + r.employeeCents + r.expenseCents;
                    const statusInfo = STATUS_META[r.verificationStatus] ?? STATUS_META.PENDING;
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => openReportModal(r)}
                        className="flex w-full flex-col gap-2 px-4 py-3.5 text-left transition-colors hover:bg-muted/40"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-sm font-medium text-foreground">{r.store.name}</p>
                            <p className="text-xs text-muted-foreground tabular-nums">{formatDate(r.date)}</p>
                          </div>
                          <Badge tone={statusInfo.tone}>{statusInfo.label}</Badge>
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-xs">
                          <div>
                            <span className="text-muted-foreground">Cash</span>
                            <p className="font-medium tabular-nums">{formatCents(r.cashCents)}</p>
                          </div>
                          <div>
                            <span className="text-muted-foreground">Out / Exp</span>
                            <p className="font-medium tabular-nums">{formatCents(outCents)}</p>
                          </div>
                          <div>
                            <span className="text-muted-foreground">Balance</span>
                            <p className="font-medium tabular-nums">{formatCents(balance(r))}</p>
                          </div>
                        </div>
                        {r.receipts.length > 0 && (
                          <div className="flex items-center gap-1.5 text-xs text-primary">
                            <Receipt className="h-3.5 w-3.5" />
                            <span>{r.receipts.length} receipt{r.receipts.length === 1 ? "" : "s"} attached</span>
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </Card>
        </>
      )}

      {/* Cash entry & receipt verification modal */}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? `${editing.store.name} · ${formatDate(editing.date)}` : "New cash entry"}
        width="xl"
      >
        <div className="space-y-4">
          {modalError && <Alert tone="error">{modalError}</Alert>}

          {editing && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={STATUS_META[editing.verificationStatus].tone}>
                  {STATUS_META[editing.verificationStatus].label}
                </Badge>
                {editing.posExpectedCents !== null && (
                  <span className="text-muted-foreground">
                    POS expected: <strong className="text-foreground tabular-nums">{formatCents(editing.posExpectedCents)}</strong> ({editing.posTransactionCount} txns)
                  </span>
                )}
              </div>
              {editing.verifiedBy && (
                <span className="text-muted-foreground">Verified by {editing.verifiedBy}</span>
              )}
              {!editing.verifiedBy && editing.submittedBy && (
                <span className="text-muted-foreground">Submitted by {editing.submittedBy}</span>
              )}
            </div>
          )}

          {!editing && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Store">
                <Select value={form.storeId} onChange={(e) => setForm({ ...form, storeId: e.target.value })} disabled={!canEdit}>
                  {activeStores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Date">
                <DatePicker
                  value={form.date}
                  onChange={(d) => d && setForm({ ...form, date: d })}
                  disabled={!canEdit}
                />
              </Field>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            {moneyFields.map(([key, label]) => (
              <Field key={key} label={label}>
                <Input
                  type="text"
                  inputMode="decimal"
                  value={form[key]}
                  disabled={Boolean(editingLocked) || !canEdit}
                  onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                />
              </Field>
            ))}
            <div className="flex flex-col justify-end rounded-lg border border-border bg-muted/20 px-3 py-2">
              <span className="text-xs text-muted-foreground">Remaining net cash balance</span>
              <span className={cn("mt-1 text-base font-semibold tabular-nums", editingBalance < 0 ? "text-danger" : "text-foreground")}>
                {formatCents(editingBalance)}
              </span>
            </div>
          </div>

          <Field
            label="Notes"
            hint="Required if recording purchases/expenses, withdrawals, loans, or count variance."
          >
            <Textarea
              rows={2}
              value={form.notes}
              disabled={(!canEdit || Boolean(editingLocked)) && !canPickup}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Explain cash purchases, safe drop, or reopen reason..."
            />
          </Field>

          {/* Purchase & deposit receipts section */}
          {editing && !employee && (
            <div className="space-y-2.5 rounded-xl border border-border bg-muted/20 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                  <Receipt className="h-4 w-4 text-primary" />
                  <span>Purchase & cash receipts ({editing.receipts.length})</span>
                </div>
                <span className="text-xs text-muted-foreground">PDF, PNG, or JPEG up to 10 MB</span>
              </div>

              {editing.receipts.length > 0 ? (
                <div className="space-y-1.5">
                  {editing.receipts.map((rec) => (
                    <div
                      key={rec.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <FileName name={rec.fileName} className="max-w-[180px]" />
                            {rec.label && <Badge tone="neutral">{rec.label}</Badge>}
                            {rec.amountCents !== null && (
                              <span className="font-medium tabular-nums text-foreground">{formatCents(rec.amountCents)}</span>
                            )}
                          </div>
                          <p className="text-muted-foreground">Uploaded by {rec.uploadedBy}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <a
                          href={`/api/cash/${editing.id}/receipts/${rec.id}?inline=1`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-muted"
                        >
                          View
                          <ExternalLink className="h-3 w-3" />
                        </a>
                        {(canPickup || !editingLocked) && canEdit && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={receiptBusy}
                            onClick={() => void deleteReceipt(rec.id)}
                            aria-label={`Remove ${rec.fileName}`}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-danger" />
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">No receipts uploaded for this date yet.</p>
              )}

              {canEdit && (!editingLocked || canPickup) && (
                <div className="grid gap-2 pt-1 sm:grid-cols-[1fr_7rem_1fr_auto]">
                  <Input
                    type="text"
                    placeholder="Label (e.g. Store supplies)"
                    value={receiptLabel}
                    disabled={receiptBusy}
                    onChange={(e) => setReceiptLabel(e.target.value)}
                  />
                  <Input
                    type="text"
                    inputMode="decimal"
                    placeholder="Amount $"
                    value={receiptAmount}
                    disabled={receiptBusy}
                    onChange={(e) => setReceiptAmount(e.target.value)}
                  />
                  <input
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg"
                    disabled={receiptBusy}
                    onChange={(e) => setReceiptFile(e.target.files?.[0] ?? null)}
                    className="block w-full cursor-pointer rounded-lg border border-border bg-input px-2.5 py-2 text-xs text-foreground file:mr-2 file:rounded file:border-0 file:bg-muted file:px-2 file:py-1 file:text-xs"
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!receiptFile || receiptBusy}
                    onClick={() => void uploadReceipt()}
                  >
                    {receiptBusy ? "Uploading..." : "Attach"}
                  </Button>
                </div>
              )}
            </div>
          )}

          {!editing && !employee && canEdit && (
            <p className="text-xs text-muted-foreground">
              Save or submit this entry first to attach purchase or deposit receipts.
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div className="flex flex-wrap gap-2">
              {canPickup && editing && !editingLocked && (
                <>
                  <Button variant="secondary" disabled={saving} onClick={() => void saveReport("verify")}>
                    <ClipboardCheck className="h-4 w-4" />
                    Verify cash
                  </Button>
                  <Button variant="secondary" disabled={saving} onClick={() => void saveReport("pickup")}>
                    <CheckCircle2 className="h-4 w-4" />
                    Mark picked up
                  </Button>
                </>
              )}
              {canPickup && editing?.verificationStatus === "VERIFIED" && (
                <Button variant="secondary" disabled={saving} onClick={() => void saveReport("pickup")}>
                  <CheckCircle2 className="h-4 w-4" />
                  Mark picked up
                </Button>
              )}
              {canPickup && editing && editingLocked && (
                <Button variant="secondary" disabled={saving} onClick={() => void saveReport("reopen")}>
                  Reopen
                </Button>
              )}
            </div>

            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setOpen(false)} disabled={saving}>
                Cancel
              </Button>
              {canEdit && !editingLocked && (
                <Button disabled={saving} onClick={() => void saveReport("submit")}>
                  {saving ? "Saving..." : "Submit record"}
                </Button>
              )}
            </div>
          </div>
        </div>
      </Modal>

      {companyId && (
        <PosImportModal
          open={importOpen}
          onClose={() => setImportOpen(false)}
          companyId={companyId}
          onImported={(periodFrom) => {
            const targetMonth = periodFrom && /^\d{4}-\d{2}/.test(periodFrom) ? periodFrom.slice(0, 7) : month;
            if (targetMonth !== month) setMonth(targetMonth);
            void load(targetMonth);
          }}
        />
      )}

      {/* POS import history modal */}
      <Modal open={historyOpen} onClose={() => setHistoryOpen(false)} title="POS cash import history" width="xl">
        <div className="space-y-3">
          {!data?.posImports?.length ? (
            <p className="text-sm text-muted-foreground">No POS spreadsheets imported yet.</p>
          ) : (
            <div className="max-h-96 overflow-auto rounded-lg border border-border">
              <Table>
                <thead>
                  <tr>
                    <Th>File</Th>
                    <Th>Period</Th>
                    <Th className="text-right">Cash rows</Th>
                    <Th className="text-right">Skipped</Th>
                    <Th className="text-right">Net Cash</Th>
                    <Th className="text-right">Notified</Th>
                  </tr>
                </thead>
                <tbody>
                  {data.posImports.map((imp) => (
                    <tr key={imp.id}>
                      <Td>
                        <FileName name={imp.fileName} className="max-w-[200px]" />
                        <div className="text-xs text-muted-foreground">{imp.uploadedByEmail}</div>
                      </Td>
                      <Td className="text-xs tabular-nums">
                        {imp.periodFrom} – {imp.periodTo}
                      </Td>
                      <Td className="text-right tabular-nums">{imp.processedCashRows}</Td>
                      <Td className="text-right tabular-nums text-muted-foreground">{imp.skippedRows}</Td>
                      <Td className="text-right tabular-nums font-medium">{formatCents(imp.totalCashCents)}</Td>
                      <Td className="text-right tabular-nums">{imp.notificationsSent}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          )}
        </div>
      </Modal>

      {/* Legacy employee portal link modal */}
      <Modal open={linksOpen} onClose={() => setLinksOpen(false)} title="Employee self-service links" width="lg">
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Issue ongoing store portal links for employees without an app account. Employees with user accounts can log in directly and submit receipts here.
          </p>
          {latestIssued && (
            <Alert tone="success">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium">Portal link ready for {latestIssued.employeeName}</p>
                  <p className="mt-1 truncate text-xs font-mono">{latestIssued.url}</p>
                </div>
                <Button size="sm" variant="secondary" onClick={() => void copyUrl(latestIssued.url)}>
                  Copy link
                </Button>
              </div>
            </Alert>
          )}
          {linksLoading ? (
            <TableSkeleton rows={4} columns={3} />
          ) : !portalEmployees.length ? (
            <EmptyState title="No active employees found" />
          ) : (
            <div className="max-h-96 overflow-auto rounded-lg border border-border">
              <Table>
                <thead>
                  <tr>
                    <Th>Employee</Th>
                    <Th>Stores</Th>
                    <Th className="text-right">Action</Th>
                  </tr>
                </thead>
                <tbody>
                  {portalEmployees.map((emp) => (
                    <tr key={emp.id}>
                      <Td>
                        <div className="font-medium">{emp.name}</div>
                        <div className="text-xs text-muted-foreground">{emp.email ?? emp.employeeNumber}</div>
                      </Td>
                      <Td className="text-xs text-muted-foreground">{emp.storeNames.join(", ") || "Unassigned"}</Td>
                      <Td className="text-right">
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={issuingFor === emp.id}
                          onClick={() => void issueLink(emp)}
                        >
                          {issuingFor === emp.id ? "Generating..." : emp.activeLink ? "Reissue link" : "Issue link"}
                        </Button>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
