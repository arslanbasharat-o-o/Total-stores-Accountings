"use client";

import { FilterBar, FilterDivider, FilterPanel, FilterSearch } from "@/components/filter-panel";
import * as React from "react";
import { FileSpreadsheet, FileText, RefreshCw } from "lucide-react";
import { api, downloadFile, formatApiError, queryString } from "@/lib/client";
import { formatCents } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { PERMISSIONS } from "@/lib/constants";
import { hasPermission } from "@/lib/auth/access";
import { useApp } from "@/components/providers";
import { usePersistedState } from "@/lib/use-persisted-state";
import { StateStoreFilter } from "@/components/state-store-filter";
import { PeriodPicker, type PeriodValue } from "@/components/period-picker";
import { cn } from "@/lib/utils";
import {
  Alert,
  Button,
  Card,
  CardHeader,
  EmptyState,
  LoadingBar,
  LoadingBlock,
  Money,
  PageHeader,
  Select,
  StatCard,
  StatusBadge,
  TabNav,
  Table,
  TableSkeleton,
  Td,
  Th,
} from "@/components/ui";

interface Option {
  id: string;
  name: string;
  state?: string | null;
}

interface PayableReportRow {
  id: string;
  storeName: string;
  category: string;
  vendor: string | null;
  employee: string | null;
  description: string;
  billingPeriod: string;
  invoiceNumber: string | null;
  dueDate: string;
  totalAmountCents: number;
  paidCents: number;
  verifiedCents: number;
  cashVerifiedCents: number;
  outstandingCents: number;
  awaitingClearanceCents: number;
  obligationStatus: string;
  paymentStatus: string;
  bankStatus: string;
  status: string;
  daysOverdue: number;
  source: string;
}

interface PayablesReport {
  rows: PayableReportRow[];
  summary: { count: number; total: number; paid: number; verified: number; outstanding: number; awaiting: number; };
}

interface AgingRow {
  storeName: string;
  buckets: Record<string, number>;
  total: number;
  months: number;
}

interface AgingReport {
  rows: AgingRow[];
  totals: Record<string, number>;
  buckets: { key: string; label: string; }[];
}

interface MatrixCell {
  total: number;
  paid: number;
  verified: number;
  awaiting: number;
  outstanding: number;
  count: number;
  status: string;
}

interface MatrixRow {
  storeId: string;
  storeName: string;
  cells: Record<string, MatrixCell>;
  totals: MatrixCell;
}

interface MatrixReport {
  columns: { key: string; label: string; code: string | null; }[];
  rows: MatrixRow[];
  columnTotals: Record<string, MatrixCell>;
  grand: MatrixCell;
  period: { year: number; month: number; label: string; };
}

interface ComparisonReport {
  rows: { year: number; month: number; label: string; total: number; paid: number; verified: number; outstanding: number; }[];
  categories: string[];
}

interface StoreProfile {
  store: {
    id: string;
    name: string;
    city: string | null;
    state: string | null;
    status: string;
    manager: { name: string; } | null;
    employees: { id: string; name: string; }[];
    recurring: { id: string; name: string; category: { name: string; }; vendor: { name: string; } | null; }[];
  };
  summary: {
    outstandingCents: number;
    overdueCents: number;
    overdueCount: number;
    verifiedCents: number;
    recordedCents: number;
    payableCount: number;
  };
  monthly: { key: string; value: number; }[];
}

type Tab = "payables" | "aging" | "matrix" | "comparison" | "store";

export default function ReportsPage() {
  const { companyId, user } = useApp();
  const [tab, setTab] = React.useState<Tab>("payables");
  const [period, setPeriod] = usePersistedState<PeriodValue>("reports.period", {
    year: new Date().getFullYear(),
    month: new Date().getMonth() + 1,
  });
  const [stores, setStores] = React.useState<Option[]>([]);
  const [categories, setCategories] = React.useState<Option[]>([]);
  const [state, setState] = usePersistedState("reports.state", "");
  const [storeId, setStoreId] = usePersistedState("reports.storeId", "");
  const [categoryId, setCategoryId] = usePersistedState("reports.categoryId", "");
  const [search, setSearch] = usePersistedState("reports.search", "");

  const [payables, setPayables] = React.useState<PayablesReport | null>(null);
  const [aging, setAging] = React.useState<AgingReport | null>(null);
  const [matrix, setMatrix] = React.useState<MatrixReport | null>(null);
  const [comparison, setComparison] = React.useState<ComparisonReport | null>(null);
  const [profile, setProfile] = React.useState<StoreProfile | null>(null);

  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const canExport = hasPermission(user, PERMISSIONS.REPORT_EXPORT);

  React.useEffect(() => {
    if (!companyId) return;
    Promise.all([
      api.get<Option[]>(`/api/stores${queryString({ companyId })}`),
      api.get<Option[]>("/api/categories?active=true"),
    ])
      .then(([s, c]) => {
        setStores(s);
        setCategories(c);
      })
      .catch(() => undefined);
  }, [companyId]);

  const load = React.useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    setError(null);
    if (tab === "payables") setPayables(null);
    if (tab === "aging") setAging(null);
    if (tab === "matrix") setMatrix(null);
    if (tab === "comparison") setComparison(null);
    if (tab === "store") setProfile(null);
    if (tab === "store" && !storeId) {
      setLoading(false);
      return;
    }
    try {
      if (tab === "payables") {
        setPayables(
          await api.get<PayablesReport>(
            `/api/reports/payables${queryString({
              companyId,
              year: period.year,
              month: period.month,
              from: period.from,
              to: period.to,
              state,
              storeId,
              categoryId,
              search,
            })}`,
          ),
        );
      } else if (tab === "aging") {
        setAging(
          await api.get<AgingReport>(
            `/api/reports/aging${queryString({ companyId, year: period.year, month: period.month, state, storeId, categoryId })}`,
          ),
        );
      } else if (tab === "matrix") {
        setMatrix(
          await api.get<MatrixReport>(
            `/api/reports/matrix${queryString({
              companyId,
              year: period.year,
              month: period.month,
              from: period.from,
              to: period.to,
              state,
              storeId,
            })}`,
          ),
        );
      } else if (tab === "comparison") {
        setComparison(
          await api.get<ComparisonReport>(
            `/api/reports/comparison${queryString({ companyId, year: period.year, month: period.month, state, storeId })}`,
          ),
        );
      } else if (tab === "store" && storeId) {
        setProfile(await api.get<StoreProfile>(`/api/reports/store-profile${queryString({ storeId })}`));
      }
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [companyId, tab, period.year, period.month, period.from, period.to, state, storeId, categoryId, search]);

  React.useEffect(() => {
    void load();
  }, [load]);

  if (!companyId) return <LoadingBlock />;

  const exportReport = (type: Tab, format: "xlsx" | "pdf") => {
    downloadFile(
      `/api/reports/export${queryString({
        companyId,
        type,
        format,
        year: period.year,
        month: period.month,
        from: period.from,
        to: period.to,
        state,
        storeId,
        categoryId,
      })}`,
    );
  };

  const now = new Date();
  const hasFilters = Boolean(
    (tab === "payables" && search) || state || storeId || categoryId || period.from || period.year !== now.getFullYear() || period.month !== now.getMonth() + 1,
  );
  const clearFilters = () => {
    const current = new Date();
    setState("");
    setStoreId("");
    setCategoryId("");
    setSearch("");
    setPeriod({ year: current.getFullYear(), month: current.getMonth() + 1 });
  };

  return (
    <div>
      <PageHeader
        title="Reports"
        actions={
          canExport ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => exportReport(tab, "xlsx")} disabled={tab === "store" && !storeId}>
                <FileSpreadsheet className="h-4 w-4" strokeWidth={1.5} /> Export Excel
              </Button>
              <Button variant="secondary" onClick={() => exportReport(tab, "pdf")} disabled={tab === "store" && !storeId}>
                <FileText className="h-4 w-4" strokeWidth={1.5} /> Export PDF
              </Button>
            </div>
          ) : undefined
        }
      />

      {error && (
        <Alert tone="error" className="mb-4">
          {error}
        </Alert>
      )}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <TabNav
          tabs={[
            { key: "payables", label: "Expenses" },
            { key: "aging", label: "Past due" },
            { key: "matrix", label: "By category" },
            { key: "comparison", label: "Month by month" },
            { key: "store", label: "By store" },
          ]}
          active={tab}
          onChange={(key) => setTab(key as Tab)}
          persistKey="reports.tab"
        />
      </div>

      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <FilterBar active={hasFilters} onClear={clearFilters}>
          {tab === "payables" && (
            <FilterSearch
              value={search}
              onChange={setSearch}
              placeholder="Search expenses, stores, or payees"
              ariaLabel="Search report expenses"
              className="w-full sm:w-auto"
            />
          )}
          {tab === "payables" && <FilterDivider />}
          <StateStoreFilter stores={stores} state={state} storeId={storeId} onStateChange={setState} onStoreChange={setStoreId} />
          {tab !== "store" && tab !== "comparison" && (
            <>
              <FilterDivider />
              <PeriodPicker
                variant="pill"
                year={period.year}
                month={period.month}
                from={period.from}
                to={period.to}
                onChange={setPeriod}
                compact
                size="compact"
              />
            </>
          )}
          {tab === "comparison" && (
            <>
              <FilterDivider />
              <PeriodPicker
                variant="pill"
                year={period.year}
                month={period.month}
                allowRange={false}
                onChange={setPeriod}
                compact
                size="compact"
              />
            </>
          )}
          {tab !== "store" && tab !== "comparison" && tab !== "matrix" && (
            <>
              <FilterDivider />
              <FilterPanel active={Boolean(categoryId)} onClear={() => setCategoryId("")}>
                <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="h-10 w-auto text-sm" aria-label="Filter reports by category">
                  <option value="">All categories</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </FilterPanel>
            </>
          )}
        </FilterBar>
        <Button variant="secondary" size="sm" onClick={load} loading={loading}>
          <RefreshCw className="size-4" strokeWidth={1.5} />
          Refresh
        </Button>
      </div>

      <LoadingBar active={loading && Boolean(dataForTab(tab, { payables, aging, matrix, comparison, profile }))} />
      <div key={tab} className="ui-page-enter">
        {loading && !dataForTab(tab, { payables, aging, matrix, comparison, profile }) ? (
          tab === "comparison" ? (
            <Card className="overflow-hidden">
              <TableSkeleton rows={5} columns={4} showToolbar={false} />
            </Card>
          ) : (
            <LoadingBlock
              showHeader={false}
              kpiCount={tab === "aging" ? 6 : tab === "store" ? 4 : 5}
              rows={6}
            />
          )
        ) : tab === "payables" ? (
          <PayablesTab data={payables} />
        ) : tab === "aging" ? (
          <AgingTab data={aging} />
        ) : tab === "matrix" ? (
          <MatrixTab data={matrix} />
        ) : tab === "comparison" ? (
          <ComparisonTab data={comparison} />
        ) : (
          <StoreTab data={profile} />
        )}
      </div>
    </div>
  );
}

function dataForTab(
  tab: Tab,
  state: {
    payables: PayablesReport | null;
    aging: AgingReport | null;
    matrix: MatrixReport | null;
    comparison: ComparisonReport | null;
    profile: StoreProfile | null;
  },
): unknown {
  if (tab === "payables") return state.payables;
  if (tab === "aging") return state.aging;
  if (tab === "matrix") return state.matrix;
  if (tab === "comparison") return state.comparison;
  return state.profile;
}

function ReportTable({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className="[&_thead_th]:sticky [&_thead_th]:top-0 [&_thead_th]:z-10 [&_thead_th]:bg-muted">
      <Table className={cn("min-w-[760px]", className)}>{children}</Table>
    </div>
  );
}

function PayablesTab({ data }: { data: PayablesReport | null; }) {
  const [statusFilter, setStatusFilter] = React.useState<"" | "PAID" | "BANK_VERIFIED" | "UNPAID">("");
  if (!data) return <EmptyState title="Report data is not available" />;
  const visibleRows = data.rows.filter((row) => {
    if (!statusFilter) return true;
    if (statusFilter === "PAID") return row.paidCents > 0;
    if (statusFilter === "BANK_VERIFIED") return row.status === "BANK_VERIFIED" || row.verifiedCents + row.cashVerifiedCents >= row.totalAmountCents;
    return row.outstandingCents > 0;
  });
  return (
    <>
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-5 [&>*:last-child]:col-span-2 lg:[&>*:last-child]:col-span-1">
        <StatCard label="Expenses" value={data.summary.count} active={!statusFilter} onClick={() => setStatusFilter("")} />
        <StatCard label="Total" value={<Money cents={data.summary.total} />} active={!statusFilter} onClick={() => setStatusFilter("")} />
        <StatCard
          label="Recorded paid"
          value={<Money cents={data.summary.paid} />}
          active={statusFilter === "PAID"}
          onClick={() => setStatusFilter((c) => (c === "PAID" ? "" : "PAID"))}
        />
        <StatCard
          label="Confirmed in bank"
          value={<Money cents={data.summary.verified} />}
          tone="success"
          active={statusFilter === "BANK_VERIFIED"}
          onClick={() => setStatusFilter((c) => (c === "BANK_VERIFIED" ? "" : "BANK_VERIFIED"))}
        />
        <StatCard
          label="Remaining"
          value={<Money cents={data.summary.outstanding} />}
          tone="warning"
          active={statusFilter === "UNPAID"}
          onClick={() => setStatusFilter((c) => (c === "UNPAID" ? "" : "UNPAID"))}
        />
      </div>
      <Card className="overflow-hidden">
        {visibleRows.length === 0 ? (
          <EmptyState
            title={statusFilter ? "No expenses match this filter" : "No expenses for this period"}
            action={statusFilter ? <Button variant="secondary" onClick={() => setStatusFilter("")}>Show all</Button> : undefined}
          />
        ) : (
          <ReportTable className="min-w-[980px]">
            <thead>
              <tr>
                <Th>Store</Th>
                <Th>Expense / payee</Th>
                <Th>Category</Th>
                <Th>Period</Th>
                <Th>Due</Th>
                <Th align="right">Days late</Th>
                <Th align="right">Total</Th>
                <Th align="right">Recorded</Th>
                <Th align="right">Confirmed</Th>
                <Th align="right">Remaining</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={row.id} className="hover:bg-muted/40">
                  <Td>
                    <span className="whitespace-nowrap text-xs font-medium text-foreground">{row.storeName}</span>
                  </Td>
                  <Td>
                    <span className="block max-w-[260px] line-clamp-2 break-words hyphens-auto text-pretty text-foreground">{row.description}</span>
                    <span className="mt-1 block max-w-[260px] truncate text-xs text-muted-foreground" title={row.vendor ?? row.employee ?? undefined}>
                      {[row.vendor ?? row.employee, row.invoiceNumber ? `Invoice ${row.invoiceNumber}` : null].filter(Boolean).join(" · ") || "No payee or invoice reference"}
                    </span>
                  </Td>
                  <Td className="whitespace-nowrap text-xs text-muted-foreground">{row.category}</Td>
                  <Td className="whitespace-nowrap text-xs">{row.billingPeriod}</Td>
                  <Td className="whitespace-nowrap text-xs">{formatDate(row.dueDate)}</Td>
                  <Td align="right" className={row.daysOverdue > 0 ? "text-xs font-medium text-danger" : "text-xs text-muted-foreground"}>
                    {row.daysOverdue > 0 ? `${row.daysOverdue}d` : "—"}
                  </Td>
                  <Td align="right">{formatCents(row.totalAmountCents)}</Td>
                  <Td align="right">{formatCents(row.paidCents)}</Td>
                  <Td align="right">{formatCents(row.verifiedCents + row.cashVerifiedCents)}</Td>
                  <Td align="right">{formatCents(row.outstandingCents)}</Td>
                  <Td>
                    <StatusBadge status={row.status} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </ReportTable>
        )}
      </Card>
    </>
  );
}

function AgingTab({ data }: { data: AgingReport | null; }) {
  const [bucketFilter, setBucketFilter] = React.useState<string>("");
  if (!data) return <EmptyState title="Aging data is not available" />;
  const visibleRows = bucketFilter
    ? data.rows.filter((row) => (bucketFilter === "total" ? row.total > 0 : (row.buckets[bucketFilter] ?? 0) > 0))
    : data.rows;
  return (
    <>
      <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-6">
        <StatCard
          label="Not due"
          value={<Money cents={data.totals.NOT_DUE ?? 0} />}
          active={bucketFilter === "NOT_DUE"}
          onClick={() => setBucketFilter((c) => (c === "NOT_DUE" ? "" : "NOT_DUE"))}
        />
        <StatCard
          label="1–30 days"
          value={<Money cents={data.totals["1_30"] ?? 0} />}
          tone="warning"
          active={bucketFilter === "1_30"}
          onClick={() => setBucketFilter((c) => (c === "1_30" ? "" : "1_30"))}
        />
        <StatCard
          label="31–60 days"
          value={<Money cents={data.totals["31_60"] ?? 0} />}
          tone="warning"
          active={bucketFilter === "31_60"}
          onClick={() => setBucketFilter((c) => (c === "31_60" ? "" : "31_60"))}
        />
        <StatCard
          label="61–90 days"
          value={<Money cents={data.totals["61_90"] ?? 0} />}
          tone="danger"
          active={bucketFilter === "61_90"}
          onClick={() => setBucketFilter((c) => (c === "61_90" ? "" : "61_90"))}
        />
        <StatCard
          label="Over 90 days"
          value={<Money cents={data.totals.OVER_90 ?? 0} />}
          tone="danger"
          active={bucketFilter === "OVER_90"}
          onClick={() => setBucketFilter((c) => (c === "OVER_90" ? "" : "OVER_90"))}
        />
        <StatCard
          label="Total unpaid"
          value={<Money cents={data.totals.total ?? 0} />}
          active={!bucketFilter}
          onClick={() => setBucketFilter("")}
        />
      </div>
      <Card className="overflow-hidden">
        <CardHeader title="Past due by store" />
        {visibleRows.length === 0 ? (
          <EmptyState
            title={bucketFilter ? "No stores in this past-due bucket" : "Nothing is unpaid"}
            action={bucketFilter ? <Button variant="secondary" onClick={() => setBucketFilter("")}>Show all buckets</Button> : undefined}
          />
        ) : (
          <ReportTable className="min-w-[720px]">
            <thead>
              <tr>
                <Th>Store</Th>
                {data.buckets.map((b) => (
                  <Th key={b.key} align="right">
                    {b.label}
                  </Th>
                ))}
                <Th align="right">Total</Th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row, index) => (
                <tr key={`${row.storeName}-${index}`} className="hover:bg-muted/40">
                  <Td>
                    <span className="text-xs font-medium text-foreground">{row.storeName}</span>
                  </Td>
                  {data.buckets.map((b) => (
                    <Td key={b.key} align="right" className={row.buckets[b.key] > 0 ? "" : "text-muted-foreground"}>
                      {formatCents(row.buckets[b.key] ?? 0)}
                    </Td>
                  ))}
                  <Td align="right" className="font-medium text-foreground">
                    {formatCents(row.total)}
                  </Td>
                </tr>
              ))}
              <tr className="bg-muted/40 font-medium text-foreground">
                <Td>Total</Td>
                {data.buckets.map((b) => (
                  <Td key={b.key} align="right">
                    {formatCents(data.totals[b.key] ?? 0)}
                  </Td>
                ))}
                <Td align="right">{formatCents(data.totals.total ?? 0)}</Td>
              </tr>
            </tbody>
          </ReportTable>
        )}
      </Card>
    </>
  );
}

function MatrixTab({ data }: { data: MatrixReport | null; }) {
  const [matrixFilter, setMatrixFilter] = React.useState<"" | "PAID" | "VERIFIED" | "OUTSTANDING">("");
  if (!data) return <EmptyState title="Expense data is not available" />;
  const visibleRows = data.rows.filter((row) => {
    if (!matrixFilter) return true;
    if (matrixFilter === "PAID") return row.totals.paid > 0;
    if (matrixFilter === "VERIFIED") return row.totals.verified > 0;
    return row.totals.outstanding > 0;
  });
  return (
    <>
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-5 [&>*:last-child]:col-span-2 lg:[&>*:last-child]:col-span-1">
        <StatCard label="Period" value={data.period.label} active={!matrixFilter} onClick={() => setMatrixFilter("")} />
        <StatCard label="Total expenses" value={<Money cents={data.grand.total} />} active={!matrixFilter} onClick={() => setMatrixFilter("")} />
        <StatCard
          label="Recorded paid"
          value={<Money cents={data.grand.paid} />}
          active={matrixFilter === "PAID"}
          onClick={() => setMatrixFilter((c) => (c === "PAID" ? "" : "PAID"))}
        />
        <StatCard
          label="Confirmed in bank"
          value={<Money cents={data.grand.verified} />}
          tone="success"
          active={matrixFilter === "VERIFIED"}
          onClick={() => setMatrixFilter((c) => (c === "VERIFIED" ? "" : "VERIFIED"))}
        />
        <StatCard
          label="Remaining"
          value={<Money cents={data.grand.outstanding} />}
          tone="warning"
          active={matrixFilter === "OUTSTANDING"}
          onClick={() => setMatrixFilter((c) => (c === "OUTSTANDING" ? "" : "OUTSTANDING"))}
        />
      </div>
      <Card className="overflow-hidden">
        <CardHeader title="Expenses by store and category" />
        {visibleRows.length === 0 ? (
          <EmptyState
            title={matrixFilter ? "No stores match this filter" : "No expenses for this period"}
            action={matrixFilter ? <Button variant="secondary" onClick={() => setMatrixFilter("")}>Show all stores</Button> : undefined}
          />
        ) : (
          <ReportTable className="min-w-[720px]">
            <thead>
              <tr>
                <Th>Store</Th>
                {data.columns.map((c) => (
                  <Th key={c.key} align="right">
                    {c.label}
                  </Th>
                ))}
                <Th align="right">Total</Th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={row.storeId} className="hover:bg-muted/40">
                  <Td>
                    <span className="text-xs font-medium text-foreground">{row.storeName}</span>
                  </Td>
                  {data.columns.map((c) => {
                    const cell = row.cells[c.key];
                    return (
                      <Td key={c.key} align="right" className={cell.count === 0 ? "text-muted-foreground" : ""}>
                        {cell.count === 0 ? "—" : formatCents(cell.total)}
                        {cell.count > 0 && cell.total === 0 && <span className="ml-1 text-xs text-warning">var</span>}
                      </Td>
                    );
                  })}
                  <Td align="right" className="font-medium text-foreground">
                    {formatCents(row.totals.total)}
                  </Td>
                </tr>
              ))}
              <tr className="bg-muted/40 font-medium text-foreground">
                <Td>Total</Td>
                {data.columns.map((c) => (
                  <Td key={c.key} align="right">
                    {formatCents(data.columnTotals[c.key]?.total ?? 0)}
                  </Td>
                ))}
                <Td align="right">{formatCents(data.grand.total)}</Td>
              </tr>
            </tbody>
          </ReportTable>
        )}
      </Card>
    </>
  );
}

function ComparisonTab({ data }: { data: ComparisonReport | null; }) {
  if (!data) return <EmptyState title="Comparison data is not available" />;
  const max = Math.max(1, ...data.rows.map((r) => r.total));
  return (
    <Card>
      <CardHeader title="Month-over-month" />
      <div className="space-y-4 p-5">
        {data.rows.map((row) => (
          <div key={`${row.year}-${row.month}`}>
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="font-medium text-foreground">{row.label}</span>
              <span className="text-foreground tabular-nums">{formatCents(row.total)}</span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-sm bg-muted">
              <div className="h-full rounded-sm bg-primary" style={{ width: `${Math.round((row.total / max) * 100)}%` }} />
            </div>
            <div className="mt-1.5 flex gap-4 text-xs text-muted-foreground tabular-nums">
              <span>Paid {formatCents(row.paid)}</span>
              <span>Confirmed {formatCents(row.verified)}</span>
              <span>Remaining {formatCents(row.outstanding)}</span>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

function StoreTab({ data }: { data: StoreProfile | null; }) {
  if (!data) return <EmptyState title="Choose a store" description="Select a state, then choose a store to view its report." />;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatCard
          label="Remaining"
          value={<Money cents={data.summary.outstandingCents} />}
          tone="warning"
          href={`/payables?storeId=${encodeURIComponent(data.store.id)}&status=UNPAID&all=1`}
        />
        <StatCard
          label="Overdue"
          value={<Money cents={data.summary.overdueCents} />}
          tone="danger"
          href={`/payables?storeId=${encodeURIComponent(data.store.id)}&status=OVERDUE&all=1`}
        />
        <StatCard
          label="Confirmed in bank"
          value={<Money cents={data.summary.verifiedCents} />}
          tone="success"
          href={`/payables?storeId=${encodeURIComponent(data.store.id)}&status=BANK_VERIFIED&all=1`}
        />
        <StatCard
          label="Expenses"
          value={data.summary.payableCount}
          href={`/payables?storeId=${encodeURIComponent(data.store.id)}&all=1`}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title={data.store.name} />
          <div className="grid gap-3 p-5 text-sm sm:grid-cols-2">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Location</p>
              <p className="text-foreground">{[data.store.city, data.store.state].filter(Boolean).join(", ") || "—"}</p>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">Status</p>
              <p className="text-foreground"><StatusBadge status={data.store.status} /></p>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">Manager</p>
              <p className="text-foreground">{data.store.manager?.name ?? "—"}</p>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">Active employees</p>
              <p className="text-foreground tabular-nums">{data.store.employees.length}</p>
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader title="Monthly expense history" />
          <div className="p-5">
            {data.monthly.length === 0 ? (
              <EmptyState title="No billing history" />
            ) : (
              <div className="space-y-2">
                {data.monthly.map((m) => (
                  <div key={m.key} className="flex items-center justify-between text-sm">
                    <span className="text-xs text-muted-foreground">{m.key}</span>
                    <span className="text-foreground tabular-nums">{formatCents(m.value)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <CardHeader title="Recurring expense schedules" />
        {data.store.recurring.length === 0 ? (
          <EmptyState title="No recurring schedules" />
        ) : (
          <ReportTable className="min-w-[520px]">
            <thead>
              <tr>
                <Th>Schedule</Th>
                <Th>Category</Th>
                <Th>Vendor</Th>
              </tr>
            </thead>
            <tbody>
              {data.store.recurring.map((r) => (
                <tr key={r.id}>
                  <Td className="text-xs">{r.name}</Td>
                  <Td className="text-xs text-muted-foreground">
                    {r.category.name}
                  </Td>
                  <Td className="text-xs">{r.vendor?.name ?? "—"}</Td>
                </tr>
              ))}
            </tbody>
          </ReportTable>
        )}
      </Card>
    </div>
  );
}
