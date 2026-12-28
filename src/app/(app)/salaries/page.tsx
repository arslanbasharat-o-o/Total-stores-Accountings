"use client";

import { SavedImportFiles } from "@/components/imports/saved-import-files";

import { FilterBar, FilterDivider, FilterPanel, FilterSearch } from "@/components/filter-panel";
import { StateStoreFilter, type StoreFilterOption } from "@/components/state-store-filter";
import * as React from "react";
import { Plus, Upload } from "lucide-react";
import { PaymentForm } from "@/components/payment-form";
import { InlineEdit } from "@/components/inline-edit";
import { EmployeeStoreCell, type StoreAssignmentHistoryEntry } from "@/components/store-assignments-cell";
import { ManualSalaryModal, type EditableSalaryRecord } from "@/components/salary-manual-modals";
import { ChargebackModal, type ChargebackEmployeeOption } from "@/components/chargeback-modal";
import { api, downloadFile, formatApiError, queryString } from "@/lib/client";
import { formatCents, parseAmountToCents } from "@/lib/money";
import { salaryBreakdownDifferenceCents } from "@/lib/salary-difference";
import { formatDate, MONTH_NAMES, toDateInput } from "@/lib/dates";
import { currentSalaryTerm, salaryPeriodLabel, type SalaryPeriodIndex } from "@/lib/salary-periods";
import { SalaryColumnFilter } from "@/components/salary-column-filter";
import { PAYMENT_METHOD_LABELS, PERMISSIONS } from "@/lib/constants";
import { canViewColumn, hasPermission, hasSalaryPermission } from "@/lib/auth/access";
import { useApp } from "@/components/providers";
import { OptionalPeriodPicker, PeriodPicker } from "@/components/period-picker";
import {
  Alert,
  Button,
  Card,
  CardHeader,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  EmptyState,
  Field,
  FileName,
  Input,
  KpiSkeletonStrip,
  LoadingBar,
  LoadingBlock,
  Modal,
  Money,
  PageHeader,
  RowActions,
  Select,
  StatCard,
  StatusBadge,
  StepProgress,
  Table,
  TableSkeleton,
  Td,
  Th,
  toast,
} from "@/components/ui";

interface SalaryPayablePart {
  id: string;
  description?: string;
  preferredMethod?: string | null;
  paymentStatus: string;
  bankStatus: string;
  totalAmountCents: number;
  paidCents: number;
  verifiedCents: number;
  recordedMethods?: string[];
}

interface SalaryRecord extends EditableSalaryRecord {
  isDraft?: boolean;
  status: string;
  cashSplitCents?: number | null;
  bankSplitCents?: number | null;
  bankSplitMethod?: string | null;
  employee: {
    id: string;
    name: string;
    status: string;
    salaryType: "FIXED" | "HOURLY";
    fixedSalaryCents: number | null;
    hourlyRateCents: number | null;
    paymentMethod?: string | null;
    secondaryPaymentMethod?: string | null;
    assignedStores?: { id: string; name: string }[];
    storeHistory?: StoreAssignmentHistoryEntry[];
  };
  store: { id: string; name: string; } | null;
  payable: SalaryPayablePart | null;
  payables?: SalaryPayablePart[];
}

interface SalaryImport {
  id: string;
  fileName: string;
  periodYear: number;
  periodMonth: number;
  periodIndex: SalaryPeriodIndex;
  status: string;
  createdAt: string;
  uploadedBy: { name: string; email: string; } | null;
  _count: { rows: number; salaryRecords: number; };
}

interface SalaryData {
  imports: SalaryImport[];
  records: SalaryRecord[];
  overview: { imports: number; records: number; totalNetSalaryCents: number; paidCents?: number; remainingCents?: number; };
}

interface PreviewRow {
  index: number;
  rowNumber: number;
  periodYear: number;
  periodMonth: number;
  periodIndex: SalaryPeriodIndex;
  employeeName: string;
  storeName: string;
  netSalaryCents: number | null;
  workingHours: number | null;
  regularCents: number | null;
  overtimeCents: number | null;
  bonusCents: number | null;
  commissionCents: number | null;
  chargebackCents: number | null;
  deductionsCents: number | null;
  action: string;
  errors: string[];
  warnings: string[];
}

interface SalaryPreview {
  rows: PreviewRow[];
  validCount: number;
  errorCount: number;
  createCount: number;
  updateCount: number;
  adjustCount: number;
  duplicateCount: number;
  totalSalaryCents: number;
  periodYear: number;
  periodMonth: number;
  periodIndex: SalaryPeriodIndex;
  warnings: string[];
}

const PREVIEW_ACTION_LABELS: Record<string, string> = {
  CREATE: "New record",
  UPDATE_BREAKDOWN: "Update breakdown",
  UPDATE_UNPAID: "Update unpaid record",
  ADJUST_PAID: "Adjust paid record",
  SKIP_DUPLICATE: "Skip duplicate",
  ERROR: "Error",
};

export default function SalariesPage() {
  const { companyId, user, refreshKey } = useApp();
  const [data, setData] = React.useState<SalaryData | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [filtersReady, setFiltersReady] = React.useState(false);
  const [year, setYear] = React.useState<number | "">("");
  const [month, setMonth] = React.useState<number | "">("");
  const [dateFrom, setDateFrom] = React.useState("");
  const [dateTo, setDateTo] = React.useState("");
  const [storeState, setStoreState] = React.useState("");
  const [storeId, setStoreId] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [periodIndex, setPeriodIndex] = React.useState<number | "">("");
  const [search, setSearch] = React.useState("");
  const [columnFilters, setColumnFilters] = React.useState<Record<string, string[]>>({});
  const [stores, setStores] = React.useState<StoreFilterOption[]>([]);
  const [chargebackOpen, setChargebackOpen] = React.useState(false);
  const [chargebackEmployees, setChargebackEmployees] = React.useState<ChargebackEmployeeOption[]>([]);
  const [uploadOpen, setUploadOpen] = React.useState(false);
  const [manualOpen, setManualOpen] = React.useState(false);
  const [editRecord, setEditRecord] = React.useState<SalaryRecord | null>(null);
  const [payPayableId, setPayPayableId] = React.useState<string | null>(null);
  const [payPayableIds, setPayPayableIds] = React.useState<string[]>([]);
  const [selectedSalaryIds, setSelectedSalaryIds] = React.useState<string[]>([]);
  const [draftStoreOverrides, setDraftStoreOverrides] = React.useState<Record<string, string>>({});
  const [draftMethodOverrides, setDraftMethodOverrides] = React.useState<Record<string, string>>({});

  const canImport = hasSalaryPermission(user, "import");
  const canCreate = hasSalaryPermission(user, "create") || hasPermission(user, PERMISSIONS.PAYABLE_EDIT);
  const canEdit = hasSalaryPermission(user, "edit") || hasPermission(user, PERMISSIONS.PAYABLE_EDIT);
  const canChargeback = hasSalaryPermission(user, "chargeback") || hasPermission(user, PERMISSIONS.PAYABLE_EDIT);
  const canManageEmployees = hasPermission(user, PERMISSIONS.EMPLOYEE_MANAGE);
  const canPay = hasPermission(user, PERMISSIONS.PAYMENT_CREATE);
  const canViewDifference = canViewColumn(user, "salaries", "Difference");

  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const defaultTerm = currentSalaryTerm();
    const hasAllFlag = params.has("all");
    const hasExplicitPeriod =
      hasAllFlag ||
      params.has("year") ||
      params.has("month") ||
      params.has("from") ||
      params.has("to") ||
      params.has("periodIndex");
    const period = Number(params.get("periodIndex"));
    if (hasAllFlag && !params.has("year") && !params.has("month") && !params.has("from") && !params.has("to")) {
      setYear("");
      setMonth("");
      setPeriodIndex("");
    } else if (hasExplicitPeriod) {
      const hasRange = params.has("from") || params.has("to");
      setYear(Number(params.get("year")) || (hasRange ? "" : defaultTerm.year));
      setMonth(Number(params.get("month")) || (hasRange ? "" : defaultTerm.month));
      setPeriodIndex(period === 1 || period === 2 ? period : "");
    } else {
      setYear(defaultTerm.year);
      setMonth(defaultTerm.month);
      setPeriodIndex(defaultTerm.periodIndex);
    }
    setDateFrom(params.get("from") ?? "");
    setDateTo(params.get("to") ?? "");
    setStoreState(params.get("storeState") ?? "");
    setStoreId(params.get("storeId") ?? "");
    setStatus(params.get("status") ?? "");
    try {
      const savedColumnFilters = JSON.parse(params.get("columnFilters") ?? "{}") as Record<string, unknown>;
      setColumnFilters(Object.fromEntries(Object.entries(savedColumnFilters).filter(([, values]) => Array.isArray(values) && values.every((value) => typeof value === "string")) as [string, string[]][]));
    } catch {
      setColumnFilters({});
    }
    setFiltersReady(true);
  }, []);

  React.useEffect(() => {
    if (!filtersReady) return;
    const params = new URLSearchParams();
    const values: Record<string, string | number> = {
      search,
      storeState,
      storeId,
      status,
      year: year || "",
      month: month || "",
      from: dateFrom,
      to: dateTo,
      periodIndex: periodIndex || "",
    };
    for (const [key, value] of Object.entries(values)) {
      if (value !== "") params.set(key, String(value));
    }
    if (!year && !dateFrom && !dateTo) params.set("all", "1");
    const activeColumnFilters = columnFilters;
    if (Object.keys(activeColumnFilters).length) params.set("columnFilters", JSON.stringify(activeColumnFilters));
    const query = params.toString();
    const nextUrl = query ? `/salaries?${query}` : "/salaries";
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) window.history.replaceState(null, "", nextUrl);
  }, [filtersReady, search, storeState, storeId, status, year, month, dateFrom, dateTo, periodIndex, columnFilters]);

  React.useEffect(() => {
    if (!companyId) return;
    api
      .get<StoreFilterOption[]>(`/api/stores${queryString({ companyId })}`)
      .then(setStores)
      .catch(() => undefined);
  }, [companyId]);

  React.useEffect(() => {
    if (!companyId) return;
    api
      .get<{ id: string; name: string; state?: string | null; employeeNumber?: string }[]>(`/api/employees${queryString({ companyId })}`)
      .then((rows) => setChargebackEmployees(rows.map((row) => ({ id: row.id, name: row.name, state: row.state ?? null, employeeNumber: row.employeeNumber }))))
      .catch(() => setChargebackEmployees([]));
  }, [companyId]);

  const load = React.useCallback(async () => {
    if (!companyId || !filtersReady) return;
    setLoading(true);
    try {
      const q = queryString({
        companyId,
        year: year || undefined,
        month: month || undefined,
        from: dateFrom || undefined,
        to: dateTo || undefined,
        storeState,
        storeId,
        status,
        periodIndex: periodIndex || undefined,
        search,
      });
      setData(await api.get<SalaryData>(`/api/salaries${q}`));
      setError(null);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [companyId, filtersReady, year, month, dateFrom, dateTo, storeState, storeId, status, periodIndex, search]);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    if (refreshKey > 0) void load();
  }, [refreshKey, load]);

  React.useEffect(() => {
    const visibleIds = new Set((data?.records ?? []).map((row) => row.id));
    setSelectedSalaryIds((current) => current.filter((id) => visibleIds.has(id)));
  }, [data]);

  if (!companyId) return <LoadingBlock />;

  const defaultTerm = currentSalaryTerm();
  const hasFilters = filtersReady && Boolean(
    search ||
      storeState ||
      storeId ||
      status ||
      dateFrom ||
      dateTo ||
      Object.keys(columnFilters).length > 0 ||
      year !== defaultTerm.year ||
      month !== defaultTerm.month ||
      periodIndex !== defaultTerm.periodIndex,
  );
  const clearFilters = () => {
    const term = currentSalaryTerm();
    setSearch("");
    setStoreState("");
    setStoreId("");
    setStatus("");
    setPeriodIndex(term.periodIndex);
    setYear(term.year);
    setMonth(term.month);
    setDateFrom("");
    setDateTo("");
    setColumnFilters({});
  };

  const salaryRowEditable = (row: SalaryRecord) =>
    canEdit && row.status !== "CANCELLED" && (!row.payable || row.payable.verifiedCents === 0);

  const salaryStoreEditable = (row: SalaryRecord) =>
    salaryRowEditable(row) && (!row.payable || (row.payable.paidCents === 0 && row.payable.verifiedCents === 0));

  const effectiveRowStore = (row: SalaryRecord) => {
    const overrideId = row.isDraft ? draftStoreOverrides[row.id] : undefined;
    if (!overrideId) return row.store ?? null;
    return stores.find((s) => s.id === overrideId) ?? row.store ?? null;
  };

  const unpaidSalaryPayables = (row: SalaryRecord): SalaryPayablePart[] => {
    const parts = row.payables && row.payables.length > 0 ? row.payables : row.payable ? [row.payable] : [];
    return parts.filter(
      (item) => item.paidCents < item.totalAmountCents && item.paymentStatus !== "REVERSED" && item.verifiedCents === 0,
    );
  };

  const recordedMethods = (row: SalaryRecord) => [...new Set(
    (row.payables ?? (row.payable ? [row.payable] : [])).flatMap((part) => part.recordedMethods ?? []),
  )];
  const methodDisplay = (row: SalaryRecord) => {
    const paidMethods = recordedMethods(row);
    if (paidMethods.length) return paidMethods.map((method) => PAYMENT_METHOD_LABELS[method] ?? method).join(" + ");
    if (row.cashSplitCents && row.bankSplitCents) {
      return `Cash + ${PAYMENT_METHOD_LABELS[row.bankSplitMethod ?? "ZELLE"] ?? row.bankSplitMethod ?? "Zelle"}`;
    }
    const preferred = row.payables?.find((part) => part.preferredMethod)?.preferredMethod ?? row.payable?.preferredMethod;
    const method = preferred ?? row.employee.paymentMethod;
    return method ? PAYMENT_METHOD_LABELS[method] ?? method : "—";
  };
  const columnValue = (row: SalaryRecord, column: string) => {
    const store = effectiveRowStore(row);
    const paidMethods = recordedMethods(row);
    const preferred = row.payables?.find((part) => part.preferredMethod)?.preferredMethod ?? row.payable?.preferredMethod ?? row.employee.paymentMethod;
    const paymentStatus = row.status === "CANCELLED"
      ? "CANCELLED"
      : row.payable?.paymentStatus ?? (row.status === "PAID" ? "PAID" : "UNPAID");
    const values: Record<string, string> = {
      Employee: row.employee.name,
      Rate: row.employee.salaryType === "HOURLY"
        ? row.employee.hourlyRateCents === null ? "—" : `${formatCents(row.employee.hourlyRateCents)}/hr`
        : row.employee.fixedSalaryCents === null ? "—" : `${formatCents(row.employee.fixedSalaryCents)}/mo`,
      Store: store?.name ?? "Unassigned",
      "Pay period": salaryPeriodLabel(row.periodYear, row.periodMonth, row.periodIndex),
      Hours: row.workingHours === null ? "—" : row.workingHours.toFixed(2),
      Regular: row.regularCents === null ? "—" : formatCents(row.regularCents),
      Overtime: row.overtimeCents === null ? "—" : formatCents(row.overtimeCents),
      Bonus: row.bonusCents === null ? "—" : formatCents(row.bonusCents),
      Commission: row.commissionCents === null ? "—" : formatCents(row.commissionCents),
      Chargeback: row.chargebackCents === null ? "—" : formatCents(row.chargebackCents),
      Deductions: row.deductionsCents === null ? "—" : formatCents(row.deductionsCents),
      "Net payable": row.isDraft && row.netSalaryCents === 0 ? "—" : formatCents(row.netSalaryCents),
      Difference: canViewDifference
        ? (salaryBreakdownDifferenceCents(row) === null ? "—" : formatCents(salaryBreakdownDifferenceCents(row)!))
        : "—",
      Due: formatDate(row.dueDate),
      Method: methodDisplay(row),
      Payment: paymentStatus,
      "Bank match": row.payable ? row.payable.bankStatus : "—",
    };
    return values[column] ?? "—";
  };
  const filterableColumns = ["Employee", "Rate", "Store", "Pay period", "Hours", "Regular", "Overtime", "Bonus", "Commission", "Chargeback", "Deductions", "Net payable", "Difference", "Due", "Method", "Payment", "Bank match"];
  const visibleRecords = (data?.records ?? []).filter((row) => filterableColumns.every((column) => {
    const selected = columnFilters[column];
    return selected === undefined || selected.includes(columnValue(row, column));
  }));
  const filteredHeader = (label: string) => {
    const selected = columnFilters[label];
    const values = [...new Set((data?.records ?? []).map((row) => columnValue(row, label)))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    return (
      <span className="inline-flex items-center gap-1">
        <span>{label}</span>
        <SalaryColumnFilter label={label} values={values} selected={selected} onChange={(next) => setColumnFilters((current) => {
          const updated = { ...current };
          if (next === undefined) delete updated[label];
          else updated[label] = next;
          return updated;
        })} />
      </span>
    );
  };

  const salaryRowSelectable = (row: SalaryRecord) =>
    canPay && !row.isDraft && row.status !== "CANCELLED" && unpaidSalaryPayables(row).length > 0;

  const saveSalaryField = async (row: SalaryRecord, field: string, value: string) => {
    try {
      const patch: Record<string, unknown> = {};
      if (field === "workingHours") {
        if (!value.trim()) patch.workingHours = null;
        else {
          const hours = Number(value);
          if (!Number.isFinite(hours) || hours < 0 || hours > 744) throw new Error("Working hours must be between 0 and 744.");
          patch.workingHours = Math.round(hours * 100) / 100;
        }
      } else if (field === "dueDate") {
        patch.dueDate = value || null;
      } else {
        patch[field] = value.trim() ? parseAmountToCents(value) : null;
      }
      if (row.isDraft) {
        const chosenStore = effectiveRowStore(row);
        if (!chosenStore?.id) {
          throw new Error("Choose a store for this salary first.");
        }
        await api.post("/api/salaries", {
          companyId,
          employeeId: row.employee.id,
          storeId: chosenStore.id,
          periodYear: row.periodYear,
          periodMonth: row.periodMonth,
          periodIndex: row.periodIndex,
          dueDate: field === "dueDate" ? value || null : toDateInput(row.dueDate),
          workingHours: row.workingHours,
          regularCents: row.regularCents,
          overtimeCents: row.overtimeCents,
          bonusCents: row.bonusCents,
          commissionCents: row.commissionCents,
          chargebackCents: row.chargebackCents,
          deductionsCents: row.deductionsCents,
          netSalaryCents: null,
          paymentMethod: draftMethodOverrides[row.id] ?? row.employee.paymentMethod ?? null,
          notes: row.notes,
          ...patch,
        });
        toast.success("Salary record created");
      } else {
        await api.patch(`/api/salaries/${row.id}`, patch);
        toast.success("Salary record updated");
      }
      await load();
    } catch (err) {
      toast.error(formatApiError(err));
      throw err;
    }
  };

  const saveSalaryStore = async (row: SalaryRecord, nextStoreId: string) => {
    if (row.isDraft) {
      setDraftStoreOverrides((current) => ({ ...current, [row.id]: nextStoreId }));
      const activeCount = row.employee.assignedStores?.length ?? 0;
      if (canManageEmployees && activeCount <= 1) {
        try {
          await api.patch(`/api/employees/${row.employee.id}`, { storeId: nextStoreId });
          toast.success("Employee store updated");
          await load();
          return;
        } catch (err) {
          toast.error(formatApiError(err));
          throw err;
        }
      }
      toast.success("Store selected for this salary");
      return;
    }
    try {
      await api.patch(`/api/salaries/${row.id}`, { storeId: nextStoreId });
      toast.success("Salary store updated");
      await load();
    } catch (err) {
      toast.error(formatApiError(err));
      throw err;
    }
  };

  const saveSalaryMethod = async (row: SalaryRecord, nextMethod: string) => {
    if (row.isDraft) {
      setDraftMethodOverrides((current) => ({ ...current, [row.id]: nextMethod }));
      return;
    }
    try {
      await api.patch(`/api/salaries/${row.id}`, { paymentMethod: nextMethod || null });
      toast.success("Payment method updated");
      await load();
    } catch (err) {
      toast.error(formatApiError(err));
    }
  };

  const saveEmployeeStores = async (employeeId: string, nextStoreIds: string[]) => {
    try {
      await api.patch(`/api/employees/${employeeId}`, {
        storeId: nextStoreIds[0] ?? null,
        storeIds: nextStoreIds,
      });
      toast.success("Employee stores updated");
      await load();
    } catch (err) {
      toast.error(formatApiError(err));
      throw err;
    }
  };

  const openSalaryPayments = (salaryIds: string[]) => {
    const payableIds = (data?.records ?? [])
      .filter((row) => salaryIds.includes(row.id) && salaryRowSelectable(row))
      .flatMap((row) => unpaidSalaryPayables(row).map((part) => part.id));
    if (!payableIds.length) return;
    setPayPayableIds(payableIds);
    setPayPayableId(payableIds[0]);
  };

  const openSinglePayablePayment = (payableId: string) => {
    setPayPayableIds([payableId]);
    setPayPayableId(payableId);
  };

  const selectableSalaryRows = (data?.records ?? []).filter(salaryRowSelectable);
  const allSelectableSalariesSelected = selectableSalaryRows.length > 0 && selectableSalaryRows.every((row) => selectedSalaryIds.includes(row.id));

  return (
    <div>
      <PageHeader
        title="Salaries"
        actions={
          canImport || canChargeback || canCreate ? (
            <div className="flex flex-wrap items-center gap-2">
              {canImport && (
                <Button variant="secondary" onClick={() => setUploadOpen(true)}>
                  <Upload className="h-4 w-4" strokeWidth={1.5} /> Upload sheet
                </Button>
              )}
              {canChargeback && (
                <Button variant="secondary" onClick={() => setChargebackOpen(true)}>
                  <Plus className="h-4 w-4" strokeWidth={1.5} /> Add chargeback
                </Button>
              )}
              {canCreate && (
                <Button onClick={() => { setEditRecord(null); setManualOpen(true); }}>
                  <Plus className="h-4 w-4" strokeWidth={1.5} /> Add salary
                </Button>
              )}
            </div>
          ) : undefined
        }
      />

      {error && <Alert tone="error" className="mb-4">{error}</Alert>}

      {loading && !data ? (
        <KpiSkeletonStrip count={5} />
      ) : data ? (
        <div className="ui-kpi-grid mb-6 grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-5 [&>*:last-child]:col-span-2 lg:[&>*:last-child]:col-span-1">
          <StatCard
            label="Salary records"
            value={data.overview.records}
            active={status === ""}
            onClick={() => setStatus("")}
          />
          <StatCard
            label="Import batches"
            value={data.overview.imports}
            onClick={() => document.getElementById("salary-import-history")?.scrollIntoView({ behavior: "smooth", block: "start" })}
          />
          <StatCard
            label="Total net salary"
            value={<Money cents={data.overview.totalNetSalaryCents} />}
            active={status === ""}
            onClick={() => setStatus("")}
          />
          <StatCard
            label="Recorded paid"
            value={<Money cents={data.overview.paidCents ?? 0} />}
            tone="success"
            active={status === "PAID"}
            onClick={() => setStatus((cur) => (cur === "PAID" ? "" : "PAID"))}
          />
          <StatCard
            label="Remaining"
            value={<Money cents={data.overview.remainingCents ?? 0} />}
            tone="warning"
            active={status === "PENDING"}
            onClick={() => setStatus((cur) => (cur === "PENDING" ? "" : "PENDING"))}
          />
        </div>
      ) : null}

      <Card className="mb-6 overflow-hidden">
        <LoadingBar active={loading && Boolean(data)} />
        <CardHeader title="Salary records" />
        {loading && !data ? (
          <TableSkeleton rows={7} columns={9} />
        ) : (
          <Table
            tableKey="salaries"
            sheetTitle="Salary records"
            className="min-w-[1320px]"
            empty={
              visibleRecords.length === 0 ? (
                <EmptyState
                  title={hasFilters ? "No salary records match these filters" : "No salary records"}
                  action={
                    hasFilters ? (
                      <Button variant="secondary" onClick={clearFilters}>
                        Clear filters
                      </Button>
                    ) : canImport ? (
                      <Button onClick={() => { setEditRecord(null); setManualOpen(true); }}>
                        Add salary
                      </Button>
                    ) : undefined
                  }
                />
              ) : undefined
            }
            toolbar={
              <>
                {selectedSalaryIds.length > 0 && (
                  <Button variant="secondary" size="sm" onClick={() => openSalaryPayments(selectedSalaryIds)}>
                    Record selected ({selectedSalaryIds.length})
                  </Button>
                )}
                <FilterBar active={hasFilters} onClear={clearFilters}>
                  <FilterSearch
                    value={search}
                    onChange={setSearch}
                    placeholder="Search employees"
                    ariaLabel="Search salary records by employee"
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
                  <OptionalPeriodPicker
                    variant="pill"
                    salaryTerms
                    month={month}
                    year={year}
                    periodIndex={periodIndex === 1 || periodIndex === 2 ? periodIndex : ""}
                    onChange={({ year: y, month: m, periodIndex: p }) => {
                      setYear(y);
                      setMonth(m);
                      setDateFrom("");
                      setDateTo("");
                      setPeriodIndex(p === 1 || p === 2 ? p : "");
                    }}
                  />
                  <FilterDivider />
                  <FilterPanel active={Boolean(status)} onClear={() => { setStatus(""); }}>
                    <Select value={status} onChange={(e) => setStatus(e.target.value)} className="h-10 w-auto text-sm" aria-label="Filter by salary status">
                      <option value="">All statuses</option>
                      <option value="UNPAID">Unpaid</option>
                      <option value="PAID">Paid</option>
                      <option value="REVERSED">Reversed</option>
                    </Select>
                  </FilterPanel>
                </FilterBar>
              </>
            }
          >
            <thead>
              <tr>
                {canPay && (
                  <Th className="w-12 text-center">
                    <input
                      type="checkbox"
                      checked={allSelectableSalariesSelected}
                      disabled={!selectableSalaryRows.length}
                      onChange={(event) => {
                        const ids = selectableSalaryRows.map((row) => row.id);
                        setSelectedSalaryIds((current) => event.target.checked ? [...new Set([...current, ...ids])] : current.filter((id) => !ids.includes(id)));
                      }}
                      aria-label="Select all salary records ready for payment"
                      className="size-4 rounded border-border accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  </Th>
                )}
                <Th>{filteredHeader("Employee")}</Th>
                <Th align="right" className="bg-info/10 text-foreground">{filteredHeader("Rate")}</Th>
                <Th>{filteredHeader("Store")}</Th>
                <Th>{filteredHeader("Pay period")}</Th>
                <Th align="right" className="bg-info/10 text-foreground">{filteredHeader("Hours")}</Th>
                <Th align="right" className="bg-info/10 text-foreground">{filteredHeader("Regular")}</Th>
                <Th align="right" className="bg-info/10 text-foreground">{filteredHeader("Overtime")}</Th>
                <Th align="right" className="bg-info/10 text-foreground">{filteredHeader("Bonus")}</Th>
                <Th align="right" className="bg-info/10 text-foreground">{filteredHeader("Commission")}</Th>
                <Th align="right" className="bg-warning/10 text-foreground">{filteredHeader("Chargeback")}</Th>
                <Th align="right" className="bg-warning/10 text-foreground">{filteredHeader("Deductions")}</Th>
                <Th align="right" className="bg-success/10 text-foreground">{filteredHeader("Net payable")}</Th>
                <Th align="right" className="bg-warning/10 text-foreground">{filteredHeader("Difference")}</Th>
                <Th>{filteredHeader("Due")}</Th>
                <Th>{filteredHeader("Method")}</Th>
                <Th>{filteredHeader("Payment")}</Th>
                <Th>{filteredHeader("Bank match")}</Th>
                {(canPay || canEdit) && <Th align="right" className="w-16">Actions</Th>}
              </tr>
            </thead>
            {visibleRecords.length > 0 && (
              <tbody>
                {visibleRecords.map((row) => {
                const differenceCents = canViewDifference ? salaryBreakdownDifferenceCents(row) : null;
                const unpaidParts = row.status !== "CANCELLED" ? unpaidSalaryPayables(row) : [];
                const unpaid = unpaidParts.length > 0;
                const paymentStatus = row.status === "CANCELLED"
                  ? "CANCELLED"
                  : row.payable?.paymentStatus ?? (row.status === "PAID" ? "PAID" : "UNPAID");
                const editable = salaryRowEditable(row);
                const amountCell = (field: string, cents: number | null) => (
                  <InlineEdit
                    value={cents === null ? "" : (cents / 100).toFixed(2)}
                    displayValue={cents === null ? "—" : formatCents(cents)}
                    ariaLabel={`${field} for ${row.employee.name}`}
                    align="right"
                    disabled={!editable}
                    onSave={(value) => saveSalaryField(row, field, value)}
                    inputMode="decimal"
                  />
                );
                const chosenStore = effectiveRowStore(row);
                const currentStoresForCell =
                  row.employee.assignedStores && row.employee.assignedStores.length > 0
                    ? row.employee.assignedStores
                    : chosenStore
                      ? [chosenStore]
                      : [];
                const isSplit = Boolean(!row.isDraft && row.cashSplitCents && row.bankSplitCents);
                const currentMethod = row.isDraft
                  ? (draftMethodOverrides[row.id] ?? row.employee.paymentMethod ?? "")
                  : (row.payables?.find((part) => part.preferredMethod)?.preferredMethod ?? row.payable?.preferredMethod ?? row.employee.paymentMethod ?? "");
                const methodEditable = editable && (!row.payable || row.payable.paidCents === 0) && !isSplit;
                const splitLabel = isSplit
                  ? `Cash + ${PAYMENT_METHOD_LABELS[row.bankSplitMethod ?? "ZELLE"] ?? row.bankSplitMethod ?? "Zelle"}`
                  : null;
                return (
                  <tr key={row.id} className="hover:bg-muted/40">
                    {canPay && (
                      <Td className="text-center">
                        <input
                          type="checkbox"
                          checked={selectedSalaryIds.includes(row.id)}
                          disabled={!salaryRowSelectable(row)}
                          onChange={() => setSelectedSalaryIds((current) => current.includes(row.id) ? current.filter((id) => id !== row.id) : [...current, row.id])}
                          aria-label={`Select ${row.employee.name} salary`}
                          className="size-4 rounded border-border accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                      </Td>
                    )}
                    <Td className="whitespace-nowrap font-medium text-foreground">{row.employee.name}</Td>
                    <Td align="right" className="whitespace-nowrap bg-info/5 text-xs tabular-nums text-muted-foreground">
                      {row.employee.salaryType === "HOURLY"
                        ? row.employee.hourlyRateCents === null ? "—" : `${formatCents(row.employee.hourlyRateCents)}/hr`
                        : row.employee.fixedSalaryCents === null ? "—" : `${formatCents(row.employee.fixedSalaryCents)}/mo`}
                    </Td>
                    <Td className="whitespace-nowrap">
                      <EmployeeStoreCell
                        displayLabel={chosenStore ? chosenStore.name : "Unassigned"}
                        currentStores={currentStoresForCell}
                        history={row.employee.storeHistory ?? []}
                        allStores={stores}
                        selectedStoreId={chosenStore?.id}
                        mode={canManageEmployees ? "both" : "single"}
                        editable={salaryStoreEditable(row)}
                        lockedReason={row.payable && row.payable.paidCents > 0 ? "Paid salary records stay on their original store." : undefined}
                        ariaLabel={`Store for ${row.employee.name} salary`}
                        onSelectSingle={(value) => saveSalaryStore(row, value)}
                        onSaveMultiple={canManageEmployees ? (nextIds) => saveEmployeeStores(row.employee.id, nextIds) : undefined}
                      />
                    </Td>
                    <Td className="whitespace-nowrap text-xs text-muted-foreground">
                      {salaryPeriodLabel(row.periodYear, row.periodMonth, row.periodIndex)}
                    </Td>
                    <Td align="right" className="bg-info/5">
                      <InlineEdit
                        value={row.workingHours === null ? "" : String(row.workingHours)}
                        displayValue={row.workingHours === null ? "—" : row.workingHours.toFixed(2)}
                        ariaLabel={`Working hours for ${row.employee.name}`}
                        align="right"
                        disabled={!editable}
                        onSave={(value) => saveSalaryField(row, "workingHours", value)}
                        inputMode="decimal"
                      />
                    </Td>
                    <Td align="right" className="bg-info/5">{amountCell("regularCents", row.regularCents)}</Td>
                    <Td align="right" className="bg-info/5">{amountCell("overtimeCents", row.overtimeCents)}</Td>
                    <Td align="right" className="bg-info/5">{amountCell("bonusCents", row.bonusCents)}</Td>
                    <Td align="right" className="bg-info/5">{amountCell("commissionCents", row.commissionCents)}</Td>
                    <Td align="right" className="bg-warning/5">{amountCell("chargebackCents", row.chargebackCents)}</Td>
                    <Td align="right" className="bg-warning/5">{amountCell("deductionsCents", row.deductionsCents)}</Td>
                    <Td align="right" className="bg-success/5 font-medium">
                      <div>{row.isDraft && row.netSalaryCents === 0 ? "—" : formatCents(row.netSalaryCents)}</div>
                      {!row.isDraft && row.cashSplitCents && row.bankSplitCents ? (
                        <div className="mt-0.5 whitespace-nowrap text-[11px] font-normal tabular-nums text-muted-foreground">
                          {formatCents(row.cashSplitCents)} Cash · {formatCents(row.bankSplitCents)} {PAYMENT_METHOD_LABELS[row.bankSplitMethod ?? "ZELLE"] ?? row.bankSplitMethod ?? "Zelle"}
                        </div>
                      ) : null}
                    </Td>
                    <Td align="right" className={differenceCents !== null && differenceCents !== 0
                      ? "whitespace-nowrap bg-warning/5 font-medium tabular-nums text-foreground"
                      : "whitespace-nowrap bg-muted/30 tabular-nums text-muted-foreground"}>
                      <span title="Calculated pay components minus net payable">
                        {differenceCents === null ? "—" : formatCents(differenceCents)}
                      </span>
                    </Td>
                    <Td className="whitespace-nowrap">
                      <InlineEdit
                        value={toDateInput(row.dueDate)}
                        displayValue={formatDate(row.dueDate)}
                        ariaLabel={`Due date for ${row.employee.name}`}
                        disabled={!editable}
                        onSave={(value) => saveSalaryField(row, "dueDate", value)}
                        type="date"
                      />
                    </Td>
                    <Td className="whitespace-nowrap">
                      {splitLabel ? (
                        <span className="text-xs font-medium text-foreground">{splitLabel}</span>
                      ) : methodEditable ? (
                        <select
                          value={currentMethod}
                          onChange={(e) => void saveSalaryMethod(row, e.target.value)}
                          aria-label={`Payment method for ${row.employee.name}`}
                          className="-mx-1.5 h-8 rounded-md border border-transparent bg-transparent px-1.5 text-xs text-foreground transition-colors hover:border-border hover:bg-muted/50 focus:border-ring focus:bg-input focus:outline-none focus:ring-2 focus:ring-ring/20"
                        >
                          <option value="">—</option>
                          {Object.entries(PAYMENT_METHOD_LABELS).map(([code, label]) => (
                            <option key={code} value={code}>
                              {label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-xs text-muted-foreground">{methodDisplay(row)}</span>
                      )}
                    </Td>
                    <Td>
                      {row.isDraft ? (
                        <span className="text-xs text-muted-foreground">Not entered</span>
                      ) : (
                        <StatusBadge status={paymentStatus} />
                      )}
                    </Td>
                    <Td>{row.payable ? <StatusBadge status={row.payable.bankStatus} /> : <span className="text-xs text-muted-foreground">—</span>}</Td>
                    {(canPay || canEdit) && (
                      <Td align="right">
                        {(!row.isDraft && ((canPay && unpaid && row.payable) || editable)) ? (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {canPay && unpaid && unpaidParts.length > 0 && (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() =>
                                  unpaidParts.length === 1
                                    ? openSinglePayablePayment(unpaidParts[0].id)
                                    : openSalaryPayments([row.id])
                                }
                              >
                                {unpaidParts.length === 1 && unpaidParts[0].preferredMethod
                                  ? `Pay ${PAYMENT_METHOD_LABELS[unpaidParts[0].preferredMethod] ?? unpaidParts[0].preferredMethod}`
                                  : "Pay"}
                              </Button>
                            )}
                            <RowActions label={`Open actions for ${row.employee.name} salary`}>
                              <DropdownMenuLabel>Salary actions</DropdownMenuLabel>
                              <DropdownMenuSeparator />
                              {canPay && unpaidParts.length > 1 ? (
                                unpaidParts.map((part) => {
                                  const methodLabel = part.preferredMethod
                                    ? (PAYMENT_METHOD_LABELS[part.preferredMethod] ?? part.preferredMethod)
                                    : "payment";
                                  return (
                                    <DropdownMenuItem key={part.id} onSelect={() => openSinglePayablePayment(part.id)}>
                                      Pay {methodLabel} ({formatCents(part.totalAmountCents - part.paidCents)})
                                    </DropdownMenuItem>
                                  );
                                })
                              ) : canPay && unpaid && unpaidParts[0] ? (
                                <DropdownMenuItem onSelect={() => openSinglePayablePayment(unpaidParts[0].id)}>
                                  {unpaidParts[0].preferredMethod
                                    ? `Pay ${PAYMENT_METHOD_LABELS[unpaidParts[0].preferredMethod] ?? unpaidParts[0].preferredMethod} (${formatCents(unpaidParts[0].totalAmountCents - unpaidParts[0].paidCents)})`
                                    : "Record payment"}
                                </DropdownMenuItem>
                              ) : null}
                              {editable && (
                                <DropdownMenuItem onSelect={() => {
                                  setEditRecord(row);
                                  setManualOpen(true);
                                }}>
                                  Edit salary
                                </DropdownMenuItem>
                              )}
                            </RowActions>
                          </div>
                        ) : <span className="text-xs text-muted-foreground">—</span>}
                      </Td>
                    )}
                  </tr>
                );
                })}
              </tbody>
            )}
          </Table>
        )}
      </Card>

      <Card id="salary-import-history" className="overflow-hidden">
        <CardHeader title="Import history" />
        {!data || data.imports.length === 0 ? (
          <EmptyState title="No imports yet" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>File</Th>
                <Th>Period</Th>
                <Th>Status</Th>
                <Th align="right">Rows</Th>
                <Th align="right">Records</Th>
                <Th>Uploaded</Th>
                <Th>Uploaded by</Th>
              </tr>
            </thead>
            <tbody>
              {data.imports.map((row) => (
                <tr key={row.id} className="hover:bg-muted/40">
                  <Td className="max-w-[260px] text-xs"><FileName name={row.fileName} /></Td>
                  <Td className="whitespace-nowrap text-xs">
                    {salaryPeriodLabel(row.periodYear, row.periodMonth, row.periodIndex)}
                  </Td>
                  <Td>
                    <StatusBadge status={row.status} />
                  </Td>
                  <Td align="right">{row._count.rows}</Td>
                  <Td align="right">{row._count.salaryRecords}</Td>
                  <Td className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{formatDate(row.createdAt)}</Td>
                  <Td className="whitespace-nowrap text-xs text-muted-foreground">{row.uploadedBy?.name ?? "—"}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <UploadSalaryModal open={uploadOpen} onClose={() => setUploadOpen(false)} onDone={load} companyId={companyId} />
      <ManualSalaryModal
        open={manualOpen}
        onClose={() => {
          setManualOpen(false);
          setEditRecord(null);
        }}
        onDone={load}
        companyId={companyId}
        stores={stores}
        editRecord={editRecord}
      />
      <ChargebackModal
        open={chargebackOpen}
        onClose={() => setChargebackOpen(false)}
        onDone={() => {
          void load();
        }}
        companyId={companyId}
        employees={chargebackEmployees}
        defaultYear={year || defaultTerm.year}
        defaultMonth={month || defaultTerm.month}
      />
      {payPayableId && (
        <PaymentForm
          open={Boolean(payPayableId)}
          onClose={() => {
            setPayPayableId(null);
            setPayPayableIds([]);
            setSelectedSalaryIds([]);
          }}
          onSaved={async () => {
            setSelectedSalaryIds([]);
            await load();
          }}
          companyId={companyId}
          preselectedPayableId={payPayableId}
          preselectedPayableIds={payPayableIds}
        />
      )}
    </div>
  );
}

function UploadSalaryModal({ open, onClose, onDone, companyId }: { open: boolean; onClose: () => void; onDone: () => void; companyId: string; }) {
  const [defaultTerm] = React.useState(() => currentSalaryTerm());
  const [file, setFile] = React.useState<File | null>(null);
  const [files, setFiles] = React.useState<File[]>([]);
  const [fileIndex, setFileIndex] = React.useState(0);
  const [batchTotals, setBatchTotals] = React.useState({ created: 0, updated: 0, adjusted: 0, skipped: 0 });
  const [year, setYear] = React.useState(defaultTerm.year);
  const [month, setMonth] = React.useState(defaultTerm.month);
  const [periodIndex, setPeriodIndex] = React.useState<SalaryPeriodIndex>(defaultTerm.periodIndex);
  const [previewedPeriod, setPreviewedPeriod] = React.useState<{ year: number; month: number; periodIndex: SalaryPeriodIndex } | null>(null);
  const [preview, setPreview] = React.useState<SalaryPreview | null>(null);
  const [mapping, setMapping] = React.useState<Record<string, number> | null>(null);
  const [sheetNames, setSheetNames] = React.useState<string[]>([]);
  const [selectedSheetName, setSelectedSheetName] = React.useState("");
  const [previewedSheetName, setPreviewedSheetName] = React.useState("");
  const [aiSuggestedFields, setAiSuggestedFields] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);

  const reset = () => {
    setFile(null);
    setFiles([]);
    setFileIndex(0);
    setBatchTotals({ created: 0, updated: 0, adjusted: 0, skipped: 0 });
    setPreviewedPeriod(null);
    setPreview(null);
    setMapping(null);
    setSheetNames([]);
    setSelectedSheetName("");
    setPreviewedSheetName("");
    setAiSuggestedFields(0);
    setError(null);
    setDone(null);
  };

  const reviewNextFile = () => {
    const nextIndex = fileIndex + 1;
    const nextFile = files[nextIndex];
    if (!nextFile) return;
    setFileIndex(nextIndex);
    setFile(nextFile);
    setPreviewedPeriod(null);
    setPreview(null);
    setMapping(null);
    setSheetNames([]);
    setSelectedSheetName("");
    setPreviewedSheetName("");
    setAiSuggestedFields(0);
    setError(null);
    setDone(null);
  };

  const buildForm = (withMapping: boolean) => {
    const effectivePeriod = withMapping && previewedPeriod ? previewedPeriod : { year, month, periodIndex };
    const form = new FormData();
    form.set("companyId", companyId);
    form.set("year", String(effectivePeriod.year));
    form.set("month", String(effectivePeriod.month));
    form.set("periodIndex", String(effectivePeriod.periodIndex));
    if (file) form.set("file", file);
    if (selectedSheetName) form.set("sheetName", selectedSheetName);
    if (withMapping && mapping) form.set("mapping", JSON.stringify(mapping));
    return form;
  };

  const doPreview = async () => {
    if (!file) {
      setError("Choose a salary file first.");
      return;
    }
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const result = await api.upload<{ fileName: string; mapping: Record<string, number>; preview: SalaryPreview; sheetName: string; sheetNames: string[]; aiSuggestedFields: number; }>(
        "/api/salaries/preview",
        buildForm(false),
      );
      setPreview(result.preview);
      setPreviewedPeriod({ year: result.preview.periodYear, month: result.preview.periodMonth, periodIndex: result.preview.periodIndex });
      setMapping(result.mapping);
      setSheetNames(result.sheetNames ?? []);
      setSelectedSheetName(result.sheetName ?? "");
      setPreviewedSheetName(result.sheetName ?? "");
      setAiSuggestedFields(result.aiSuggestedFields ?? 0);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const doImport = async () => {
    if (!file || !preview) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.upload<{ created: number; updated: number; adjusted: number; skipped: number; savedForReview?: number; duplicateFile?: boolean; }>(
        "/api/salaries/import",
        buildForm(true),
      );
      if (result.savedForReview) toast.warning(`${result.savedForReview} rows saved for review`);
      setDone(
        result.duplicateFile
          ? `File ${fileIndex + 1} of ${files.length}: this exact file was already imported.`
          : `File ${fileIndex + 1} of ${files.length}: ${result.created} created, ${result.updated} updated, ${result.adjusted} adjusted, ${result.skipped} skipped.`,
      );
      setBatchTotals((current) => ({
        created: current.created + result.created,
        updated: current.updated + result.updated,
        adjusted: current.adjusted + result.adjusted,
        skipped: current.skipped + result.skipped,
      }));
      onDone();
    } catch (err) {
      const msg = formatApiError(err);
      setError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        reset();
        onClose();
      }}
      title="Upload sheet"
      width="xl"
      footer={
        <>
          <Button
            variant="secondary"
            onClick={() => {
              if (done && fileIndex + 1 < files.length) {
                reviewNextFile();
              } else if (done) {
                reset();
                onClose();
              } else if (preview) {
                setFile(null);
                setFiles([]);
                setFileIndex(0);
                setBatchTotals({ created: 0, updated: 0, adjusted: 0, skipped: 0 });
                setPreviewedPeriod(null);
                setPreview(null);
                setMapping(null);
                setSheetNames([]);
                setSelectedSheetName("");
                setPreviewedSheetName("");
                setAiSuggestedFields(0);
                setError(null);
                setDone(null);
              } else {
                reset();
                onClose();
              }
            }}
            disabled={busy}
          >
            {done ? fileIndex + 1 < files.length ? "Review next file" : "Done" : preview ? "Choose another file" : "Close"}
          </Button>
          {!done && <Button
            onClick={preview && selectedSheetName === previewedSheetName ? doImport : doPreview}
            loading={busy}
            disabled={busy || Boolean(done)}
            success={Boolean(done)}
            successLabel="Imported"
          >
            {preview ? selectedSheetName !== previewedSheetName ? "Read selected tab" : preview.validCount ? `Confirm import (${preview.validCount})` : "Save for review" : "Review file"}
          </Button>}
        </>
      }
    >
      <div className="space-y-3">
        {open && <SavedImportFiles companyId={companyId} kind="salaries" file={done ? null : file} refreshKey={done ? fileIndex + 1 : 0} />}
        <StepProgress step={done ? 3 : preview ? 2 : 1} total={3} label={done ? "Import complete" : preview ? "Review salary records" : "Choose payroll file"} />
        {error && <Alert tone="error">{error}</Alert>}
        {done && <Alert tone="success">{done}{files.length > 1 && <span className="block pt-1">Batch so far: {batchTotals.created} created, {batchTotals.updated} updated, {batchTotals.adjusted} adjusted, {batchTotals.skipped} skipped.</span>}</Alert>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Salary period">
            <PeriodPicker
              salaryTerms
              year={year}
              month={month}
              periodIndex={periodIndex}
              onChange={({ year: y, month: m, periodIndex: nextTerm }) => {
                setYear(y);
                setMonth(m);
                if (nextTerm === 1 || nextTerm === 2) setPeriodIndex(nextTerm);
                setPreviewedPeriod(null);
                setPreview(null);
                setMapping(null);
                setError(null);
              }}
            />
          </Field>
          <Field label="Salary file (.xlsx / .csv)">
            <input
              type="file"
              accept=".xlsx,.csv"
              multiple
              onChange={(e) => {
                const selectedFiles = Array.from(e.target.files ?? []);
                if (selectedFiles.length > 10) {
                  setError("Choose up to 10 salary files at a time.");
                  setFiles([]);
                  setFile(null);
                  setFileIndex(0);
                  e.target.value = "";
                  return;
                }
                setFiles(selectedFiles);
                setFileIndex(0);
                setFile(selectedFiles[0] ?? null);
                setBatchTotals({ created: 0, updated: 0, adjusted: 0, skipped: 0 });
                setPreviewedPeriod(null);
                setPreview(null);
                setMapping(null);
                setSheetNames([]);
                setSelectedSheetName("");
                setPreviewedSheetName("");
                setAiSuggestedFields(0);
                setError(null);
                setDone(null);
              }}
              className="block min-h-11 w-full rounded-lg text-sm text-muted-foreground file:mr-2 file:rounded-md file:border-0 file:bg-primary file:px-3 file:py-2 file:text-sm file:font-medium file:text-primary-foreground"
            />
          </Field>
        </div>

        {files.length > 1 && <p className="text-xs text-muted-foreground">File {fileIndex + 1} of {files.length}: {file?.name}</p>}
        <p className="text-xs text-muted-foreground">
          Need the column layout?{" "}
          <button
            type="button"
            onClick={() => downloadFile("/api/salaries/template")}
            className="font-medium text-primary hover:underline"
          >
            Download sample sheet
          </button>
        </p>

        {sheetNames.length > 1 && (
          <Field label="Worksheet" hint="The sheet with payroll columns was selected automatically. Change it if needed, then read it again.">
            <Select value={selectedSheetName} onChange={(event) => setSelectedSheetName(event.target.value)}>
              {sheetNames.map((name) => <option key={name} value={name}>{name}</option>)}
            </Select>
          </Field>
        )}
        {preview && selectedSheetName !== previewedSheetName && <Alert tone="warning">Read the selected worksheet before importing.</Alert>}
        {aiSuggestedFields > 0 && <Alert tone="info">We found more possible column matches. Review them before importing.</Alert>}

        {preview && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              <div className="min-h-16 rounded-lg border border-border bg-card p-3 text-center shadow-neu-inset">
                <p className="text-sm font-medium text-success tabular-nums">{preview.validCount}</p>
                <p className="text-xs font-medium text-muted-foreground">Valid</p>
              </div>
              <div className="min-h-16 rounded-lg border border-border bg-card p-3 text-center shadow-neu-inset">
                <p className="text-sm font-medium text-danger tabular-nums">{preview.errorCount}</p>
                <p className="text-xs font-medium text-muted-foreground">Errors</p>
              </div>
              <div className="min-h-16 rounded-lg border border-border bg-card p-3 text-center shadow-neu-inset">
                <p className="text-sm font-medium text-foreground tabular-nums">{preview.createCount}</p>
                <p className="text-xs font-medium text-muted-foreground">New</p>
              </div>
              <div className="min-h-16 rounded-lg border border-border bg-card p-3 text-center shadow-neu-inset">
                <p className="text-sm font-medium text-foreground tabular-nums">{preview.updateCount + preview.adjustCount}</p>
                <p className="text-xs font-medium text-muted-foreground">Updates</p>
              </div>
              <div className="min-h-16 rounded-lg border border-border bg-card p-3 text-center shadow-neu-inset">
                <p className="text-sm font-medium text-foreground tabular-nums">{formatCents(preview.totalSalaryCents)}</p>
                <p className="text-xs font-medium text-muted-foreground">Total</p>
              </div>
            </div>
            {preview.warnings.length > 0 && (
              <Alert tone="warning" title="Warnings">
                <ul className="list-inside list-disc">
                  {preview.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </Alert>
            )}
            <div className="max-h-64 overflow-auto rounded-lg border border-border">
              <Table>
                <thead className="sticky top-0">
                  <tr>
                    <Th>Row</Th>
                    <Th>Employee</Th>
                    <Th>Store</Th>
                    <Th>Pay period</Th>
                    <Th>Hours</Th>
                    <Th align="right">Base</Th>
                    <Th align="right">Overtime</Th>
                    <Th align="right">Commission</Th>
                    <Th align="right">Bonus</Th>
                    <Th align="right">Chargeback</Th>
                    <Th align="right">Deductions</Th>
                    <Th align="right">Net</Th>
                    <Th>Action</Th>
                    <Th>Issues</Th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((row) => (
                    <tr key={row.index} className={row.errors.length ? "bg-destructive/5" : ""}>
                      <Td className="text-xs">{row.rowNumber}</Td>
                      <Td className="text-xs">
                        <p className="font-medium text-foreground">{row.employeeName || "-"}</p>
                      </Td>
                      <Td className="text-xs">{row.storeName || "-"}</Td>
                      <Td className="whitespace-nowrap text-xs">{salaryPeriodLabel(row.periodYear, row.periodMonth, row.periodIndex)}</Td>
                      <Td className="text-xs">{row.workingHours ?? "-"}</Td>
                      <Td align="right" className="text-xs">{row.regularCents === null ? "-" : formatCents(row.regularCents)}</Td>
                      <Td align="right" className="text-xs">{row.overtimeCents ? formatCents(row.overtimeCents) : "-"}</Td>
                      <Td align="right" className="text-xs">{row.commissionCents ? formatCents(row.commissionCents) : "-"}</Td>
                      <Td align="right" className="text-xs">{row.bonusCents ? formatCents(row.bonusCents) : "-"}</Td>
                      <Td align="right" className="text-xs">{row.chargebackCents ? formatCents(row.chargebackCents) : "-"}</Td>
                      <Td align="right" className="text-xs">{row.deductionsCents ? formatCents(row.deductionsCents) : "-"}</Td>
                      <Td align="right" className="text-xs">
                        {row.netSalaryCents === null ? "-" : formatCents(row.netSalaryCents)}
                      </Td>
                      <Td>
                        <StatusBadge
                          status={row.action === "ERROR" ? "FAILED" : row.action === "SKIP_DUPLICATE" ? "CANCELLED" : row.action === "ADJUST_PAID" ? "ADJUSTED" : "UPCOMING"}
                          label={PREVIEW_ACTION_LABELS[row.action] ?? row.action}
                        />
                      </Td>
                      <Td className="text-xs text-danger">
                        {[...row.errors, ...row.warnings].join("; ")}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
