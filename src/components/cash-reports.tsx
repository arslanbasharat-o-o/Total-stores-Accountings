"use client";

import * as React from "react";
import {
  CashLedgerEditor,
  entryDraft,
  type CashLineDraft,
} from "@/components/cash-ledger-editor";
import { CashGuideModal } from "@/components/cash-guide-modal";
import {
  CashLedgerOverview,
  type CashStoreLedger,
} from "@/components/cash-ledger-overview";
import {
  readCashEntries,
  cashEntryDelta,
  cashReportDelta,
  type CashEntry,
} from "@/lib/cash-ledger";
import {
  CheckCircle2,
  ClipboardCheck,
  Download,
  ExternalLink,
  FileText,
  History,
  Info,
  Link2,
  Plus,
  Receipt,
  Trash2,
  Upload,
} from "lucide-react";
import { api } from "@/lib/client";
import { formatCents, parseAmountToCents } from "@/lib/money";
import { formatDate, toDateInput } from "@/lib/dates";
import { cn } from "@/lib/utils";
import {
  Alert,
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
  StatusBadge,
  StepProgress,
  Table,
  TableSkeleton,
  Td,
  Textarea,
  Th,
  toast,
} from "@/components/ui";
import {
  OptionalPeriodPicker,
  type OptionalPeriodValue,
} from "@/components/period-picker";
import {
  FilterBar,
  FilterDivider,
  FilterPanel,
  FilterSearch,
} from "@/components/filter-panel";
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
  entries: CashEntry[];
  ledgerVersion: number;
  expectedCents: number | null;
  varianceCents: number | null;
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
  ledger: CashStoreLedger[];
  asOf: string;
  stores: { id: string; name: string; status: string }[];
  reports: Report[];
  posImports?: PosImportBatch[];
}

type StatusFilter = "all" | "PENDING" | "SUBMITTED" | "VERIFIED_OR_PICKED_UP";

const moneyFields = [
  ["cash", "Cash received"],
  ["counted", "Actual cash count"],
] as const;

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

const toMoneyInput = (cents: number) => (cents / 100).toFixed(2);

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
  const [preview, setPreview] = React.useState<CashPosPreviewResult | null>(
    null,
  );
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

  const runRequest = async (
    selectedFile: File,
    mode: "preview" | "commit",
    nextMappings: Record<string, string>,
  ) => {
    setBusy(mode);
    setError(null);
    try {
      const form = new FormData();
      form.set("companyId", companyId);
      form.set("mode", mode);
      form.set("file", selectedFile);
      form.set("storeMappings", JSON.stringify(nextMappings));
      const res = await fetch("/api/cash/import", {
        method: "POST",
        body: form,
      });
      const payload = (await res.json().catch(() => ({}))) as {
        data?: CashPosPreviewResult & {
          importBatch?: PosImportBatch;
          summary?: { notificationsSent: number; importedDays: number };
        };
        error?: string;
      };
      if (!res.ok)
        throw new Error(payload.error || "Unable to process POS sheet");
      if (mode === "preview" && payload.data) {
        setPreview(payload.data);
      } else if (mode === "commit" && payload.data) {
        const sent =
          payload.data.summary?.notificationsSent ??
          payload.data.importBatch?.notificationsSent ??
          0;
        const days = payload.data.summary?.importedDays ?? 0;
        toast.success(
          `Imported ${days} store-day records and notified ${sent} store account${sent === 1 ? "" : "s"}`,
        );
        onImported(
          preview?.periodFrom ?? payload.data.importBatch?.periodFrom ?? "",
        );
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
    <Modal open={open} onClose={onClose} title="Upload POS sheet" width="xl">
      <div className="space-y-4">
        <StepProgress
          step={step}
          total={2}
          label={
            step === 1
              ? "Select POS sheet"
              : "Review Cash tenders and store matching"
          }
        />
        {error && <Alert tone="error">{error}</Alert>}

        <Field
          label="POS register file (.xlsx or .csv)"
          hint="Only Processed Cash tenders are included."
        >
          <Input
            type="file"
            accept=".xlsx,.csv"
            disabled={busy !== null}
            onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
          />
        </Field>

        {busy === "preview" && <LoadingBar active />}

        {preview && (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-4">
              <StatCard
                label="Processed cash"
                value={preview.processedCashRows}
                hint={`${preview.totalRows} rows total`}
              />
              <StatCard
                label="Net cash"
                value={formatCents(preview.totalNetCashCents)}
                tone="success"
                hint={`${preview.periodFrom} – ${preview.periodTo}`}
              />
              <StatCard label="Non-cash skipped" value={preview.nonCashRows} />
              <StatCard
                label="Failed / voided"
                value={preview.failedOrVoidedCashRows}
                tone={
                  preview.failedOrVoidedCashRows > 0 ? "warning" : "default"
                }
              />
            </div>

            {preview.unmatchedStoreCount > 0 && (
              <Alert tone="warning">
                Match all {preview.unmatchedStoreCount} unmatched store
                {preview.unmatchedStoreCount === 1 ? "" : "s"} before importing.
              </Alert>
            )}

            <div className="max-h-72 overflow-auto rounded-lg border border-border">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr>
                    <Th>POS store</Th>
                    <Th>Store</Th>
                    <Th align="right">Txns</Th>
                    <Th align="right">Days</Th>
                    <Th align="right">Net cash</Th>
                    <Th align="right">Notify</Th>
                  </tr>
                </thead>
                <tbody>
                  {preview.stores.map((s) => (
                    <tr key={s.rawStore} className="hover:bg-muted/30">
                      <Td>
                        <div className="font-medium text-foreground">
                          {s.rawStore}
                        </div>
                        {s.cashiers.length > 0 && (
                          <div className="text-xs text-muted-foreground">
                            {s.cashiers.join(", ")}
                          </div>
                        )}
                      </Td>
                      <Td>
                        <Select
                          value={s.matchedStoreId ?? ""}
                          onChange={(e) =>
                            handleMapStore(s.rawStore, e.target.value)
                          }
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
                      <Td align="right">{s.transactionCount}</Td>
                      <Td align="right">{s.dayCount}</Td>
                      <Td align="right" className="font-medium">
                        {formatCents(s.netCashCents)}
                      </Td>
                      <Td
                        align="right"
                        className="text-xs text-muted-foreground"
                      >
                        {s.assignedEmployeesCount}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-3">
          <Button
            variant="secondary"
            onClick={onClose}
            disabled={busy === "commit"}
          >
            Cancel
          </Button>
          <Button
            onClick={() => file && runRequest(file, "commit", mappings)}
            disabled={
              !file ||
              !preview ||
              preview.unmatchedStoreCount > 0 ||
              busy !== null
            }
            loading={busy === "commit"}
            loadingLabel="Importing..."
          >
            Import {preview?.storeDays.length ?? 0} store-days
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
  const [period, setPeriod] = React.useState<OptionalPeriodValue>(() => {
    const [y, m] = toDateInput(new Date()).slice(0, 7).split("-").map(Number);
    return { year: y, month: m };
  });
  const [data, setData] = React.useState<CashData | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");
  const [storeFilter, setStoreFilter] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>("all");

  const [open, setOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<Report | null>(null);
  const [form, setForm] = React.useState(() =>
    blankForm("", toDateInput(new Date())),
  );
  const [lines, setLines] = React.useState<CashLineDraft[]>([]);
  const [saving, setSaving] = React.useState(false);
  const [modalError, setModalError] = React.useState<string | null>(null);

  const [receiptFile, setReceiptFile] = React.useState<File | null>(null);
  const [receiptLabel, setReceiptLabel] = React.useState("");
  const [receiptAmount, setReceiptAmount] = React.useState("");
  const [receiptBusy, setReceiptBusy] = React.useState(false);

  const [importOpen, setImportOpen] = React.useState(false);
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const [guideOpen, setGuideOpen] = React.useState(false);

  const [linksOpen, setLinksOpen] = React.useState(false);
  const [portalEmployees, setPortalEmployees] = React.useState<
    PortalEmployeeLink[]
  >([]);
  const [linksLoading, setLinksLoading] = React.useState(false);
  const [issuingFor, setIssuingFor] = React.useState<string | null>(null);
  const [latestIssued, setLatestIssued] = React.useState<{
    employeeName: string;
    url: string;
    expiresAt: string;
  } | null>(null);
  const deepLinkHandledRef = React.useRef(false);

  const today = toDateInput(new Date());

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const paramMonth = params.get("month");
    if (paramMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(paramMonth)) {
      const [y, m] = paramMonth.split("-").map(Number);
      setPeriod({ year: y, month: m });
    }
  }, []);

  const load = React.useCallback(
    async (targetPeriod = period) => {
      setLoading(true);
      setError(null);
      try {
        const q = new URLSearchParams({ ...(companyId ? { companyId } : {}) });
        if (targetPeriod.from || targetPeriod.to) {
          if (targetPeriod.from) q.set("from", targetPeriod.from);
          if (targetPeriod.to) q.set("to", targetPeriod.to);
        } else if (targetPeriod.year && targetPeriod.month) {
          q.set(
            "month",
            `${targetPeriod.year}-${String(targetPeriod.month).padStart(2, "0")}`,
          );
        } else if (targetPeriod.year) {
          q.set("year", String(targetPeriod.year));
        } else {
          q.set("all", "1");
        }
        const res = await api.get<CashData>(`${endpoint}?${q.toString()}`);
        setData(res);
        return res;
      } catch (e) {
        setError(
          e instanceof Error ? e.message : "Failed to load cash reports",
        );
        return null;
      } finally {
        setLoading(false);
      }
    },
    [companyId, endpoint, period],
  );

  React.useEffect(() => {
    void load(period);
  }, [load, period]);

  const activeStores = React.useMemo(
    () => (data?.stores ?? []).filter((s) => s.status === "ACTIVE"),
    [data?.stores],
  );

  const openReportModal = React.useCallback((r: Report) => {
    setEditing(r);
    const saved = readCashEntries(r.entries).map(entryDraft);
    if (!r.ledgerVersion) {
      for (const [amountCents, memo, type] of [
        [r.adnanCents, "Legacy owner withdrawal", "WITHDRAWAL"],
        [r.employeeCents, "Legacy employee cash", "WITHDRAWAL"],
        [r.expenseCents, "Legacy expenses", "EXPENSE"],
      ] as const) {
        if (amountCents)
          saved.push({
            id: crypto.randomUUID(),
            type,
            amount: toMoneyInput(amountCents),
            memo: `${memo}${r.notes ? `: ${r.notes}` : ""}`,
            category: "Legacy",
            person: "",
            reference: "",
            treatment: "IDENTIFY_ONLY",
            loanId: "",
          });
      }
    }
    setLines(saved);
    setForm({
      storeId: r.storeId,
      date: r.date,
      cash: toMoneyInput(Math.max(0, r.posExpectedCents ?? r.cashCents)),
      adnan: toMoneyInput(r.adnanCents),
      employee: toMoneyInput(r.employeeCents),
      expense: toMoneyInput(r.expenseCents),
      counted:
        !r.ledgerVersion || r.countedCents === null
          ? ""
          : toMoneyInput(r.countedCents),
      notes: r.notes,
      version: r.version,
    });
    setReceiptFile(null);
    setReceiptLabel("");
    setReceiptAmount("");
    setModalError(null);
    setOpen(true);
  }, []);

  React.useEffect(() => {
    if (deepLinkHandledRef.current || !data || typeof window === "undefined")
      return;
    const params = new URLSearchParams(window.location.search);
    const paramStoreId = params.get("storeId");
    const paramDate = params.get("date");
    if (!paramStoreId || !paramDate) return;
    const match = data.reports.find(
      (r) => r.storeId === paramStoreId && r.date === paramDate,
    );
    if (match) {
      deepLinkHandledRef.current = true;
      openReportModal(match);
    }
  }, [data, openReportModal]);

  const openNewModal = () => {
    const firstActive = activeStores[0]?.id ?? "";
    setEditing(null);
    setLines([]);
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
      const items = await api.get<PortalEmployeeLink[]>(
        `/api/cash/portal-links?companyId=${encodeURIComponent(companyId)}`,
      );
      setPortalEmployees(items);
    } catch (e) {
      toast.error(
        e instanceof Error ? e.message : "Failed to load employee links",
      );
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
      const result = await api.post<{ url: string; expiresAt: string }>(
        "/api/cash/portal-links",
        { employeeId: emp.id },
      );
      setLatestIssued({
        employeeName: emp.name,
        url: result.url,
        expiresAt: result.expiresAt,
      });
      toast.success(`Issued portal link for ${emp.name}`);
      await loadPortalLinks();
    } catch (e) {
      toast.error(
        e instanceof Error ? e.message : "Failed to issue employee link",
      );
    } finally {
      setIssuingFor(null);
    }
  };

  const copyUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copied");
    } catch {
      toast.error("Copy failed; please copy the link manually");
    }
  };

  const saveReport = async (
    action: "save" | "submit" | "verify" | "pickup" | "reopen",
  ) => {
    setSaving(true);
    setModalError(null);
    try {
      const isLifecycle =
        action === "verify" || action === "pickup" || action === "reopen";
      await api.post(endpoint, {
        ...form,
        entries: lines,
        companyId,
        action,
        ...(isLifecycle
          ? {
              storeId: editing?.storeId ?? form.storeId,
              date: editing?.date ?? form.date,
              version: editing?.version ?? form.version,
            }
          : {}),
      });
      toast.success(
        action === "verify"
          ? "Cash verified"
          : action === "pickup"
            ? "Cash marked picked up"
            : action === "reopen"
              ? "Report reopened"
              : "Cash report saved",
      );
      let refreshed = await load(period);
      if (
        action === "save" &&
        !refreshed?.reports.some(
          (r) => r.storeId === form.storeId && r.date === form.date,
        )
      ) {
        const [year, month] = form.date.slice(0, 7).split("-").map(Number);
        setPeriod({ year, month });
        refreshed = await load({ year, month });
      }
      if (action === "save") {
        const saved = refreshed?.reports.find(
          (r) => r.storeId === form.storeId && r.date === form.date,
        );
        if (saved) openReportModal(saved);
      } else setOpen(false);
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
      const res = await fetch(
        `${employee ? endpoint : "/api/cash"}/${editing.id}/receipts`,
        { method: "POST", body },
      );
      const payload = (await res.json().catch(() => ({}))) as {
        data?: CashReceiptItem;
        error?: string;
      };
      if (!res.ok || !payload.data)
        throw new Error(payload.error || "Receipt upload failed");
      const created = payload.data;
      setEditing((curr) =>
        curr ? { ...curr, receipts: [...curr.receipts, created] } : curr,
      );
      setReceiptFile(null);
      setReceiptLabel("");
      setReceiptAmount("");
      toast.success("Receipt attached");
      await load(period);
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
      const res = await fetch(
        `${employee ? endpoint : "/api/cash"}/${editing.id}/receipts/${receiptId}`,
        { method: "DELETE" },
      );
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!res.ok) throw new Error(payload.error || "Could not remove receipt");
      setEditing((curr) =>
        curr
          ? {
              ...curr,
              receipts: curr.receipts.filter((r) => r.id !== receiptId),
            }
          : curr,
      );
      toast.success("Receipt removed");
      await load(period);
    } catch (e) {
      setModalError(
        e instanceof Error ? e.message : "Could not remove receipt",
      );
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
      totalCashCents += r.posExpectedCents ?? r.cashCents;
      if (r.verificationStatus === "PENDING") {
        pendingCount += 1;
        pendingCashCents += r.posExpectedCents ?? r.cashCents;
      } else if (r.verificationStatus === "SUBMITTED") {
        submittedCount += 1;
        submittedCashCents += r.posExpectedCents ?? r.cashCents;
      } else {
        settledCount += 1;
        settledCashCents += r.posExpectedCents ?? r.cashCents;
      }
    }
    return {
      totalCashCents,
      pendingCount,
      pendingCashCents,
      submittedCount,
      submittedCashCents,
      settledCount,
      settledCashCents,
    };
  }, [reports]);

  const filteredReports = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return reports.filter((r) => {
      if (storeFilter && r.storeId !== storeFilter) return false;
      if (statusFilter === "PENDING" && r.verificationStatus !== "PENDING")
        return false;
      if (statusFilter === "SUBMITTED" && r.verificationStatus !== "SUBMITTED")
        return false;
      if (
        statusFilter === "VERIFIED_OR_PICKED_UP" &&
        r.verificationStatus !== "VERIFIED" &&
        r.verificationStatus !== "PICKED_UP"
      ) {
        return false;
      }
      if (q) {
        const hay =
          `${r.store.name} ${r.date} ${r.updatedBy} ${r.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [reports, search, statusFilter, storeFilter]);

  const hasFilters = Boolean(
    search.trim() ||
    storeFilter ||
    statusFilter !== "all" ||
    period.from ||
    period.to ||
    period.year === "",
  );

  const clearFilters = () => {
    const [y, m] = today.slice(0, 7).split("-").map(Number);
    setSearch("");
    setStoreFilter("");
    setStatusFilter("all");
    setPeriod({ year: y, month: m });
  };

  const editingLocked =
    editing?.verificationStatus === "VERIFIED" ||
    editing?.verificationStatus === "PICKED_UP";

  const existingMatch = React.useMemo(
    () =>
      !editing
        ? reports.find(
            (r) => r.storeId === form.storeId && r.date === form.date,
          ) ?? null
        : null,
    [editing, form.date, form.storeId, reports],
  );

  const exportDetail = () => {
    const q = new URLSearchParams();
    if (companyId) q.set("companyId", companyId);
    if (period.from) q.set("from", period.from);
    if (period.to) q.set("to", period.to);
    if (!period.from && !period.to) {
      if (period.year && period.month)
        q.set(
          "month",
          `${period.year}-${String(period.month).padStart(2, "0")}`,
        );
      else if (period.year) q.set("year", String(period.year));
      else q.set("all", "1");
    }
    if (storeFilter) q.set("storeId", storeFilter);
    q.set("status", statusFilter);
    q.set("search", search);
    const link = document.createElement("a");
    link.href = `${endpoint}/export?${q}`;
    link.download = "cash-detail.csv";
    document.body.append(link);
    link.click();
    link.remove();
  };

  let draftExpected: number | null = null;
  let draftVariance: number | null = null;
  try {
    const store = data?.ledger.find((s) => s.storeId === form.storeId);
    if (store?.opening && store.opening.date <= form.date) {
      const received =
        editing?.posExpectedCents ?? parseAmountToCents(form.cash);
      const uses = lines.reduce(
        (n, l) =>
          n +
          cashEntryDelta({ ...l, amountCents: parseAmountToCents(l.amount) }),
        0,
      );
      if (editing?.expectedCents != null)
        draftExpected =
          editing.expectedCents - cashReportDelta(editing) + received + uses;
      else if (
        store.expectedCents != null &&
        form.date <= (data?.asOf ?? today)
      ) {
        const later = reports
          .filter((r) => r.storeId === form.storeId && r.date >= form.date)
          .reduce((n, r) => n + cashReportDelta(r), 0);
        draftExpected = store.expectedCents - later + received + uses;
      }
      if (draftExpected !== null && form.counted)
        draftVariance = parseAmountToCents(form.counted) - draftExpected;
    }
  } catch {
    /* Incomplete drafts are validated when saved. */
  }

  return (
    <div className="ui-page-enter space-y-6">
      {title && (
        <PageHeader
          title={title}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                aria-label="How cash management works"
                onClick={() => setGuideOpen(true)}
              >
                <Info className="h-3.5 w-3.5" />
                How it works
              </Button>
              {canImportPos && companyId && !employee && (
                <>
                  <Button
                    variant="secondary"
                    onClick={() => setImportOpen(true)}
                  >
                    <Upload className="h-4 w-4" />
                    Upload sheet
                  </Button>
                  {(data?.posImports?.length ?? 0) > 0 && (
                    <Button
                      variant="secondary"
                      onClick={() => setHistoryOpen(true)}
                    >
                      <History className="h-4 w-4" />
                      Import history
                    </Button>
                  )}
                </>
              )}
              {canManageLinks && companyId && !employee && (
                <Button variant="secondary" onClick={openLinksModal}>
                  <Link2 className="h-4 w-4" />
                  Employee links
                </Button>
              )}
              {canEdit && (
                <Button onClick={openNewModal} disabled={!activeStores.length}>
                  <Plus className="h-4 w-4" />
                  Add cash entry
                </Button>
              )}
            </div>
          }
        />
      )}

      {!title && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-label="How cash management works"
            onClick={() => setGuideOpen(true)}
          >
            <Info className="h-3.5 w-3.5" />
            How it works
          </Button>
          {canEdit && (
            <Button onClick={openNewModal} disabled={!activeStores.length}>
              <Plus className="h-4 w-4" />
              Add cash entry
            </Button>
          )}
        </div>
      )}

      {error && <Alert tone="error">{error}</Alert>}

      {loading && !data ? (
        <>
          <KpiSkeletonStrip count={4} />
          <div className="rounded-xl border border-border bg-card shadow-neu">
            <TableSkeleton rows={6} columns={8} />
          </div>
        </>
      ) : (
        <>
          <div className="ui-kpi-grid grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <StatCard
              label="POS / manual receipts"
              value={formatCents(summary.totalCashCents)}
              hint={`${reports.length} records`}
              active={statusFilter === "all"}
              onClick={() => setStatusFilter("all")}
            />
            <StatCard
              label="Pending entry"
              value={summary.pendingCount}
              hint={formatCents(summary.pendingCashCents)}
              tone={summary.pendingCount > 0 ? "warning" : "default"}
              active={statusFilter === "PENDING"}
              onClick={() =>
                setStatusFilter((curr) =>
                  curr === "PENDING" ? "all" : "PENDING",
                )
              }
            />
            <StatCard
              label="Submitted"
              value={summary.submittedCount}
              hint={formatCents(summary.submittedCashCents)}
              active={statusFilter === "SUBMITTED"}
              onClick={() =>
                setStatusFilter((curr) =>
                  curr === "SUBMITTED" ? "all" : "SUBMITTED",
                )
              }
            />
            <StatCard
              label="Verified & picked up"
              value={summary.settledCount}
              hint={formatCents(summary.settledCashCents)}
              tone="success"
              active={statusFilter === "VERIFIED_OR_PICKED_UP"}
              onClick={() =>
                setStatusFilter((curr) =>
                  curr === "VERIFIED_OR_PICKED_UP"
                    ? "all"
                    : "VERIFIED_OR_PICKED_UP",
                )
              }
            />
          </div>

          <CashLedgerOverview
            summaries={data?.ledger ?? []}
            asOf={data?.asOf ?? today}
            storeId={storeFilter}
            companyId={companyId}
            canManage={canPickup}
            onSaved={() => void load(period)}
          />

          <Card className="overflow-hidden">
            <LoadingBar active={loading} />
            <CardHeader
              title="Daily reports"
              action={
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-xs font-medium text-muted-foreground tabular-nums">
                    {filteredReports.length} shown
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!filteredReports.length}
                    onClick={exportDetail}
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export cash detail
                  </Button>
                </div>
              }
            />

            <Table
              toolbar={
                <FilterBar active={hasFilters} onClear={clearFilters}>
                  <FilterSearch
                    value={search}
                    onChange={setSearch}
                    placeholder="Search stores or notes"
                    ariaLabel="Search cash records"
                  />
                  <FilterDivider />
                  <OptionalPeriodPicker
                    variant="pill"
                    year={period.year}
                    month={period.month}
                    from={period.from}
                    to={period.to}
                    onChange={setPeriod}
                  />
                  {((data?.stores.length ?? 0) > 1 || statusFilter !== "all") && (
                    <>
                      <FilterDivider />
                      <FilterPanel
                        active={Boolean(storeFilter || statusFilter !== "all")}
                        onClear={() => {
                          setStoreFilter("");
                          setStatusFilter("all");
                        }}
                      >
                        {(data?.stores.length ?? 0) > 1 && (
                          <Select
                            value={storeFilter}
                            onChange={(e) => setStoreFilter(e.target.value)}
                            className="h-10 w-auto text-sm"
                            aria-label="Filter by store"
                          >
                            <option value="">
                              All stores ({data?.stores.length ?? 0})
                            </option>
                            {(data?.stores ?? []).map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name}
                              </option>
                            ))}
                          </Select>
                        )}
                        <Select
                          value={statusFilter}
                          onChange={(e) =>
                            setStatusFilter(e.target.value as StatusFilter)
                          }
                          className="h-10 w-auto text-sm"
                          aria-label="Filter by status"
                        >
                          <option value="all">All statuses</option>
                          <option value="PENDING">Pending</option>
                          <option value="SUBMITTED">Submitted</option>
                          <option value="VERIFIED_OR_PICKED_UP">
                            Verified &amp; picked up
                          </option>
                        </Select>
                      </FilterPanel>
                    </>
                  )}
                </FilterBar>
              }
              empty={
                filteredReports.length === 0 ? (
                  <EmptyState
                    title={
                      reports.length
                        ? "No matching cash records"
                        : "No cash records for this period"
                    }
                    action={
                      hasFilters ? (
                        <Button variant="secondary" onClick={clearFilters}>
                          Clear filters
                        </Button>
                      ) : undefined
                    }
                  />
                ) : undefined
              }
            >
              <thead>
                <tr>
                  <Th>Store</Th>
                  <Th>Date</Th>
                  <Th align="right">Cash</Th>
                  <Th align="right">Other cash use</Th>
                  <Th align="right">Loans issued</Th>
                  <Th align="right">Expenses</Th>
                  <Th align="right">Repaid</Th>
                  <Th align="right">Collected</Th>
                  <Th align="right">Expected closing</Th>
                  <Th align="right">Discrepancy</Th>
                  <Th align="right">Receipts</Th>
                  <Th>Status</Th>
                  <Th>Updated by</Th>
                </tr>
              </thead>
              {filteredReports.length > 0 && (
                <tbody>
                  {filteredReports.map((r) => {
                    const entries = readCashEntries(r.entries);
                    const otherUseCents = r.ledgerVersion
                      ? entries
                          .filter(
                            (e) =>
                              e.type === "REFERENCE" ||
                              e.type === "WITHDRAWAL",
                          )
                          .reduce((n, e) => n - cashEntryDelta(e), 0)
                      : r.adnanCents;
                    const repaidCents = entries
                      .filter((e) => e.type === "REPAYMENT")
                      .reduce((n, e) => n + e.amountCents, 0);
                    const collectedCents = entries
                      .filter((e) => e.type === "COLLECTION")
                      .reduce((n, e) => n + e.amountCents, 0);

                    return (
                      <tr
                        key={r.id}
                        className="cursor-pointer transition-colors hover:bg-muted/40"
                        onClick={() => openReportModal(r)}
                      >
                        <Td className="whitespace-nowrap font-medium text-foreground">
                          {r.store.name}
                        </Td>
                        <Td className="whitespace-nowrap tabular-nums">
                          {formatDate(r.date)}
                        </Td>
                        <Td align="right">
                          <Money cents={r.posExpectedCents ?? r.cashCents} />
                        </Td>
                        <Td align="right" className="text-muted-foreground">
                          {otherUseCents ? (
                            <Money cents={otherUseCents} />
                          ) : (
                            "—"
                          )}
                        </Td>
                        <Td align="right" className="text-muted-foreground">
                          {r.employeeCents ? (
                            <Money cents={r.employeeCents} />
                          ) : (
                            "—"
                          )}
                        </Td>
                        <Td align="right" className="text-muted-foreground">
                          {r.expenseCents ? (
                            <Money cents={r.expenseCents} />
                          ) : (
                            "—"
                          )}
                        </Td>
                        <Td align="right" className="text-muted-foreground">
                          {repaidCents ? <Money cents={repaidCents} /> : "—"}
                        </Td>
                        <Td align="right" className="text-muted-foreground">
                          {collectedCents ? (
                            <Money cents={collectedCents} />
                          ) : (
                            "—"
                          )}
                        </Td>
                        <Td align="right" className="font-medium">
                          {r.expectedCents == null ? (
                            <span className="text-xs font-normal text-muted-foreground">
                              Opening needed
                            </span>
                          ) : (
                            <Money cents={r.expectedCents} />
                          )}
                        </Td>
                        <Td align="right">
                          {r.varianceCents == null ? (
                            <span className="text-muted-foreground">—</span>
                          ) : (
                            <Money
                              cents={r.varianceCents}
                              className={cn(
                                r.varianceCents > 0 && "text-warning",
                                r.varianceCents === 0 &&
                                  "text-muted-foreground",
                              )}
                            />
                          )}
                        </Td>
                        <Td
                          align="right"
                          className="tabular-nums text-muted-foreground"
                        >
                          {r.receipts.length > 0 ? r.receipts.length : "—"}
                        </Td>
                        <Td>
                          <StatusBadge status={r.verificationStatus} />
                        </Td>
                        <Td className="text-xs text-muted-foreground">
                          {r.updatedBy}
                        </Td>
                      </tr>
                    );
                  })}
                </tbody>
              )}
            </Table>
          </Card>
        </>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={
          editing
            ? `${editing.store.name} · ${formatDate(editing.date)}`
            : "Add cash entry"
        }
        width="xl"
      >
        <div className="space-y-4">
          {modalError && <Alert tone="error">{modalError}</Alert>}

          {editing && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <StatusBadge status={editing.verificationStatus} />
                {editing.posExpectedCents !== null && (
                  <span className="text-muted-foreground tabular-nums">
                    POS cash:{" "}
                    <strong className="text-foreground">
                      {formatCents(editing.posExpectedCents)}
                    </strong>{" "}
                    ({editing.posTransactionCount} txns)
                  </span>
                )}
              </div>
              {editing.verifiedBy && (
                <span className="text-muted-foreground">
                  Verified by {editing.verifiedBy}
                </span>
              )}
              {!editing.verifiedBy && editing.submittedBy && (
                <span className="text-muted-foreground">
                  Submitted by {editing.submittedBy}
                </span>
              )}
            </div>
          )}

          {!editing && (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Store">
                  <Select
                    value={form.storeId}
                    onChange={(e) =>
                      setForm({ ...form, storeId: e.target.value })
                    }
                    disabled={!canEdit}
                  >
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
              {existingMatch && (
                <Alert tone="warning">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      A cash report already exists for{" "}
                      {existingMatch.store.name} on{" "}
                      {formatDate(existingMatch.date)}.
                    </span>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => openReportModal(existingMatch)}
                    >
                      Open existing report
                    </Button>
                  </div>
                </Alert>
              )}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-3">
            {moneyFields
              .filter(([key]) => key === "cash" || key === "counted")
              .map(([key]) => (
                <Field
                  key={key}
                  label={
                    key === "cash"
                      ? editing?.posExpectedCents != null
                        ? "POS cash (source)"
                        : "Cash received (manual)"
                      : "Physical closing cash count"
                  }
                >
                  <Input
                    type="text"
                    inputMode="decimal"
                    placeholder={key === "counted" ? "Optional count" : "0.00"}
                    value={form[key]}
                    disabled={
                      Boolean(editingLocked) ||
                      !canEdit ||
                      (key === "cash" && editing?.posExpectedCents != null)
                    }
                    onChange={(e) =>
                      setForm({ ...form, [key]: e.target.value })
                    }
                  />
                </Field>
              ))}
            <div className="flex flex-col justify-between rounded-lg border border-border bg-muted/20 px-3.5 py-2.5">
              <span className="text-xs font-medium text-muted-foreground">
                Expected closing cash
              </span>
              <span
                className={cn(
                  "mt-1 text-base font-medium tabular-nums",
                  (draftExpected ?? 0) < 0 ? "text-danger" : "text-foreground",
                )}
              >
                {draftExpected !== null
                  ? formatCents(draftExpected)
                  : "Opening balance needed"}
              </span>
            </div>
          </div>

          {draftVariance !== null && (
            <Alert tone={draftVariance === 0 ? "info" : "warning"}>
              {draftVariance === 0
                ? "Physical count matches expected closing cash ($0.00 discrepancy)."
                : `Count discrepancy: ${formatCents(draftVariance)}. Explain the difference in the notes below.`}
            </Alert>
          )}
          {editing && !editing.ledgerVersion && (
            <Alert>
              Historical daily values are preserved until you save. Confirm the
              physical closing count when converting this report to the running
              ledger.
            </Alert>
          )}
          <CashLedgerEditor
            lines={lines}
            onChange={setLines}
            disabled={Boolean(editingLocked) || !canEdit}
            canCollect={canPickup}
            receipts={editing?.receipts ?? []}
            loans={
              data?.ledger.find((s) => s.storeId === form.storeId)?.loans ?? []
            }
          />
          <Field
            label="Notes"
            hint="Explain count discrepancies or give a reason when reopening."
          >
            <Textarea
              rows={2}
              value={form.notes}
              disabled={(!canEdit || Boolean(editingLocked)) && !canPickup}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </Field>

          {editing && (
            <div className="space-y-2.5 rounded-xl border border-border bg-muted/20 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                  <Receipt className="h-4 w-4 text-primary" />
                  <span>Receipts ({editing.receipts.length})</span>
                </div>
                <span className="text-xs text-muted-foreground">
                  PDF, PNG, or JPEG
                </span>
              </div>

              {editing.receipts.length > 0 && (
                <div className="space-y-1.5">
                  {editing.receipts.map((rec) => (
                    <div
                      key={rec.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <FileName
                              name={rec.fileName}
                              className="max-w-[180px]"
                            />
                            {rec.label && (
                              <span className="text-muted-foreground">
                                {rec.label}
                              </span>
                            )}
                            {rec.amountCents !== null && (
                              <span className="font-medium tabular-nums text-foreground">
                                {formatCents(rec.amountCents)}
                              </span>
                            )}
                          </div>
                          <p className="text-muted-foreground">
                            {rec.uploadedBy}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <a
                          href={`${employee ? endpoint : "/api/cash"}/${editing.id}/receipts/${rec.id}?inline=1`}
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
              )}

              {canEdit && (!editingLocked || canPickup) && (
                <div className="grid gap-2 pt-1 sm:grid-cols-[1fr_7rem_1fr_auto]">
                  <Input
                    type="text"
                    placeholder="Label"
                    value={receiptLabel}
                    disabled={receiptBusy}
                    onChange={(e) => setReceiptLabel(e.target.value)}
                  />
                  <Input
                    type="text"
                    inputMode="decimal"
                    placeholder="Amount"
                    value={receiptAmount}
                    disabled={receiptBusy}
                    onChange={(e) => setReceiptAmount(e.target.value)}
                  />
                  <Input
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg"
                    disabled={receiptBusy}
                    onChange={(e) =>
                      setReceiptFile(e.target.files?.[0] ?? null)
                    }
                  />
                  <Button
                    variant="secondary"
                    disabled={!receiptFile || receiptBusy}
                    onClick={() => void uploadReceipt()}
                    loading={receiptBusy}
                    loadingLabel="Uploading..."
                  >
                    Attach
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <div className="flex flex-wrap gap-2">
              {canPickup && editing && !editingLocked && (
                <>
                  <Button
                    variant="secondary"
                    disabled={saving}
                    onClick={() => void saveReport("verify")}
                  >
                    <ClipboardCheck className="h-4 w-4" />
                    Verify
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={saving || Boolean(editing?.ledgerVersion)}
                    onClick={() => void saveReport("pickup")}
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Mark legacy day picked up
                  </Button>
                </>
              )}
              {canPickup && editing?.verificationStatus === "VERIFIED" && (
                <Button
                  variant="secondary"
                  disabled={saving || Boolean(editing?.ledgerVersion)}
                  onClick={() => void saveReport("pickup")}
                >
                  <CheckCircle2 className="h-4 w-4" />
                  Mark legacy day picked up
                </Button>
              )}
              {canPickup && editing && editingLocked && (
                <Button
                  variant="secondary"
                  disabled={saving}
                  onClick={() => void saveReport("reopen")}
                >
                  Reopen
                </Button>
              )}
            </div>

            <div className="flex gap-2">
              <Button
                variant="secondary"
                onClick={() => setOpen(false)}
                disabled={saving}
              >
                Cancel
              </Button>
              {canEdit && !editingLocked && (
                <Button
                  variant="secondary"
                  disabled={saving || Boolean(existingMatch)}
                  onClick={() => void saveReport("save")}
                >
                  Save and attach receipts
                </Button>
              )}
              {canEdit && !editingLocked && (
                <Button
                  disabled={saving || Boolean(existingMatch)}
                  loading={saving}
                  loadingLabel="Saving..."
                  onClick={() => void saveReport("submit")}
                >
                  Save report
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
            if (periodFrom && /^\d{4}-\d{2}/.test(periodFrom)) {
              const [y, m] = periodFrom.slice(0, 7).split("-").map(Number);
              const nextPeriod: OptionalPeriodValue = { year: y, month: m };
              setPeriod(nextPeriod);
              void load(nextPeriod);
            } else {
              void load(period);
            }
          }}
        />
      )}

      <Modal
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        title="Import history"
        width="xl"
      >
        <div className="space-y-3">
          {!data?.posImports?.length ? (
            <EmptyState title="No POS sheets imported" />
          ) : (
            <div className="max-h-96 overflow-auto rounded-lg border border-border">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr>
                    <Th>File</Th>
                    <Th>Period</Th>
                    <Th align="right">Cash rows</Th>
                    <Th align="right">Skipped</Th>
                    <Th align="right">Net cash</Th>
                    <Th align="right">Notified</Th>
                  </tr>
                </thead>
                <tbody>
                  {data.posImports.map((imp) => (
                    <tr key={imp.id}>
                      <Td>
                        <FileName
                          name={imp.fileName}
                          className="max-w-[200px]"
                        />
                        <div className="text-xs text-muted-foreground">
                          {imp.uploadedByEmail}
                        </div>
                      </Td>
                      <Td className="text-xs tabular-nums">
                        {imp.periodFrom} – {imp.periodTo}
                      </Td>
                      <Td align="right">{imp.processedCashRows}</Td>
                      <Td align="right" className="text-muted-foreground">
                        {imp.skippedRows}
                      </Td>
                      <Td align="right" className="font-medium">
                        {formatCents(imp.totalCashCents)}
                      </Td>
                      <Td align="right">{imp.notificationsSent}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={linksOpen}
        onClose={() => setLinksOpen(false)}
        title="Employee links"
        width="lg"
      >
        <div className="space-y-4">
          {latestIssued && (
            <Alert tone="success">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium">{latestIssued.employeeName}</p>
                  <p className="mt-1 truncate text-xs font-mono">
                    {latestIssued.url}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void copyUrl(latestIssued.url)}
                >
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
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr>
                    <Th>Employee</Th>
                    <Th>Stores</Th>
                    <Th align="right">Action</Th>
                  </tr>
                </thead>
                <tbody>
                  {portalEmployees.map((emp) => (
                    <tr key={emp.id}>
                      <Td>
                        <div className="font-medium">{emp.name}</div>
                        <div className="text-xs text-muted-foreground">
                          {emp.email ?? emp.employeeNumber}
                        </div>
                      </Td>
                      <Td className="text-xs text-muted-foreground">
                        {emp.storeNames.join(", ") || "Unassigned"}
                      </Td>
                      <Td align="right">
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={issuingFor === emp.id}
                          onClick={() => void issueLink(emp)}
                        >
                          {issuingFor === emp.id
                            ? "Generating..."
                            : emp.activeLink
                              ? "Reissue link"
                              : "Issue link"}
                        </Button>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Modal>

      <CashGuideModal open={guideOpen} onClose={() => setGuideOpen(false)} />
    </div>
  );
}
