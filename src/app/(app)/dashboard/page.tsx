"use client";

import { FilterBar, FilterDivider } from "@/components/filter-panel";
import * as React from "react";
import Link from "next/link";
import { Store, Users } from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, formatApiError } from "@/lib/client";
import { formatCents } from "@/lib/money";
import { useApp } from "@/components/providers";
import { StateStoreFilter, type StoreFilterOption } from "@/components/state-store-filter";
import { OptionalPeriodPicker, type OptionalPeriodValue } from "@/components/period-picker";
import {
  Alert,
  Card,
  CardHeader,
  DashboardSkeleton,
  LoadingBar,
  Money,
  PageHeader,
  StatusBadge,
  Table,
  Td,
  Th,
} from "@/components/ui";

interface DashboardData {
  metrics: {
    totalPayablesCents: number;
    totalPaidCents: number;
    confirmedPaymentsCents: number;
    waitingConfirmationCents: number;
    notPaidCents: number;
    outstandingCents: number;
    overdueCents: number;
    partiallyPaidCents: number;
    unmatchedBankCount: number;
    unmatchedBankValue: number;
    recordedPaymentsCents: number;
    recordedPaymentCount: number;
    confirmedRecordedCents: number;
    confirmedRecordedCount: number;
    storesCount: number;
    employeesCount: number;
    awaitingAmountCount: number;
    payableCount: number;
    paidCount: number;
    verifiedCount: number;
    awaitingCount: number;
    overdueCount: number;
  };
  stageCounts: Record<string, { total: number; notPaid: number; waiting: number; confirmed: number }>;
  categorySummaries?: {
    categoryId: string;
    code: string;
    name: string;
    totalCents: number;
    paidCents: number;
    confirmedCents: number;
    pendingCents: number;
    totalCount: number;
    pendingCount: number;
    awaitingAmountCount: number;
  }[];
  salarySummary?: {
    term1: { count: number; totalCents: number; paidCents: number; pendingCents: number };
    term2: { count: number; totalCents: number; paidCents: number; pendingCents: number };
    legacy: { count: number; totalCents: number; paidCents: number; pendingCents: number };
    count: number;
    totalCents: number;
    paidCents: number;
    pendingCents: number;
  };
  charts: {
    monthly: { label: string; total: number; paid: number; verified: number }[];
    categorySeries: { name: string; total: number }[];
    agingSeries: { bucket: string; key: string; value: number }[];
  };
  overdue: {
    id: string;
    storeName: string;
    category: string;
    description: string;
    outstanding: number;
    daysOverdue: number;
    status: string;
  }[];
}

const AGING_MUTED = "var(--chart-3)";
const AGING_ACTIVE = "var(--chart-1)";

function plural(count: number, singular: string, pluralWord = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralWord}`;
}

function formatAxisDollars(cents: number) {
  const dollars = cents / 100;
  if (Math.abs(dollars) >= 1_000_000) return `$${(dollars / 1_000_000).toFixed(1)}M`;
  if (Math.abs(dollars) >= 1000) return `$${Math.round(dollars / 1000)}k`;
  return `$${Math.round(dollars)}`;
}

function CentsTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: { name: string; value: number; color: string }[];
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-float">
      <p className="mb-2 font-medium text-foreground">{label}</p>
      {payload.map((entry) => (
        <p key={entry.name} className="flex items-center justify-between gap-4 text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ background: entry.color }} />
            {entry.name}
          </span>
          <span className="font-medium text-foreground tabular-nums">{formatCents(entry.value)}</span>
        </p>
      ))}
    </div>
  );
}

function CountTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: { name: string; value: number; color: string; payload?: { total?: number } }[];
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  const total = payload[0]?.payload?.total;
  return (
    <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-float">
      <div className="mb-2 flex items-center justify-between gap-4">
        <p className="font-medium text-foreground">{label}</p>
        {typeof total === "number" && (
          <span className="text-muted-foreground tabular-nums">{plural(total, "expense")}</span>
        )}
      </div>
      {payload.map((entry) => (
        <p key={entry.name} className="flex items-center justify-between gap-4 text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ background: entry.color }} />
            {entry.name}
          </span>
          <span className="font-medium text-foreground tabular-nums">{entry.value}</span>
        </p>
      ))}
    </div>
  );
}

function AttentionItem({
  href,
  title,
  detail,
  count,
}: {
  href: string;
  title: string;
  detail: string;
  count: number;
}) {
  return (
    <Link
      href={href}
      className="group flex min-h-16 min-w-0 items-center justify-between gap-4 rounded-lg border border-border/70 bg-background/40 px-4 py-3 shadow-neu-inset transition-[transform,box-shadow,border-color,background-color] duration-150 ease-out active:scale-[0.99] hover:border-primary/50 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <span className="min-w-0">
        <span className="block text-sm font-medium text-foreground">{title}</span>
        <span className="mt-0.5 block text-xs text-muted-foreground">{detail}</span>
      </span>
      <span className="shrink-0 rounded-md bg-muted px-2.5 py-1.5 text-sm font-medium text-foreground tabular-nums">
        {count}
      </span>
    </Link>
  );
}

function SummaryCard({
  href,
  label,
  amount,
  detail,
  tone = "default",
}: {
  href: string;
  label: string;
  amount: number;
  detail: React.ReactNode;
  tone?: "default" | "warning";
}) {
  return (
    <Link
      href={href}
      className="group min-h-28 min-w-0 rounded-xl border border-border bg-card px-4 py-4 shadow-neu transition-[transform,box-shadow,border-color,background-color] duration-150 ease-out active:scale-[0.99] active:shadow-neu-inset hover:border-primary/50 hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:px-5"
    >
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className={`mt-2 text-xl font-medium tabular-nums sm:text-2xl ${tone === "warning" ? "text-warning" : "text-foreground"}`}>
        <Money cents={amount} />
      </p>
      <p className="mt-2 text-xs text-muted-foreground">{detail}</p>
    </Link>
  );
}

export default function DashboardPage() {
  const { user } = useApp();
  if (user.roleKey === "SUPPLY_REQUESTER") {
    return (
      <div>
        <PageHeader title="Dashboard" />
        <Card className="p-5">
          <p className="text-sm font-medium text-foreground">Store supplies</p>
          <p className="readable-copy mt-1 text-sm text-muted-foreground">
            Request supplies for your store and check the status of open orders.
          </p>
          <div className="mt-4">
            <Link
              href="/supplies"
              className="inline-flex h-11 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground shadow-neu transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Open store supplies
            </Link>
          </div>
        </Card>
      </div>
    );
  }
  return <AccountingDashboard />;
}

function AccountingDashboard() {
  const { companyId, refreshKey } = useApp();
  const [period, setPeriod] = React.useState<OptionalPeriodValue>({ year: "", month: "" });
  const [state, setState] = React.useState("");
  const [storeId, setStoreId] = React.useState("");
  const [stores, setStores] = React.useState<StoreFilterOption[]>([]);
  const [data, setData] = React.useState<DashboardData | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    if (!companyId) return;
    api
      .get<StoreFilterOption[]>(`/api/stores?companyId=${companyId}`)
      .then(setStores)
      .catch(() => setStores([]));
  }, [companyId]);

  const load = React.useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    setData(null);
    try {
      const q = new URLSearchParams({ companyId });
      if (period.year !== "") q.set("year", String(period.year));
      if (period.month !== "") q.set("month", String(period.month));
      if (period.from) q.set("from", period.from);
      if (period.to) q.set("to", period.to);
      if (state) q.set("state", state);
      if (storeId) q.set("storeId", storeId);
      setData(await api.get<DashboardData>(`/api/reports/dashboard?${q.toString()}`));
      setError(null);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [companyId, period.year, period.month, period.from, period.to, state, storeId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    if (refreshKey > 0) void load();
  }, [refreshKey, load]);

  if (loading && !data) return <DashboardSkeleton label="Loading dashboard…" />;
  if (!companyId) return <Alert tone="warning">This account is not linked to a company.</Alert>;
  if (!data) {
    return (
      <div className="space-y-4">
        <PageHeader title="Dashboard" />
        {error && <Alert tone="error" title="Dashboard could not load">{error}</Alert>}
      </div>
    );
  }

  const { metrics } = data;
  const totalObligations = metrics.totalPayablesCents;
  const percent = (amount: number) =>
    totalObligations > 0 ? Math.max(0, Math.min(100, (amount / totalObligations) * 100)) : 0;
  const confirmedPct = Math.round(percent(metrics.confirmedPaymentsCents));
  const waitingPct = Math.round(percent(metrics.waitingConfirmationCents));
  const notPaidPct = totalObligations > 0 ? Math.max(0, 100 - confirmedPct - waitingPct) : 0;
  const maxCategoryTotal = Math.max(1, ...data.charts.categorySeries.map((category) => category.total));
  const hasMonthlyActivity = data.charts.monthly.some((month) => month.total > 0 || month.paid > 0 || month.verified > 0);
  const typeStatusSeries = [
    { type: "Rent", ...data.stageCounts.rent },
    ...(data.stageCounts.electricity ? [{ type: "Electricity", ...data.stageCounts.electricity }] : []),
    ...(data.stageCounts.internet ? [{ type: "Internet", ...data.stageCounts.internet }] : []),
    { type: "Salaries", ...data.stageCounts.salaries },
  ];
  const hasTypeStatusActivity = typeStatusSeries.some((item) => item.total > 0);
  const attentionGroupCount = [
    metrics.overdueCount,
    metrics.awaitingAmountCount,
    metrics.awaitingCount,
    metrics.unmatchedBankCount,
  ].filter((count) => count > 0).length;
  const attentionCount =
    metrics.overdueCount + metrics.awaitingAmountCount + metrics.awaitingCount + metrics.unmatchedBankCount;

  const isAllPeriods = period.year === "" && period.month === "" && !period.from && !period.to;
  const hasFilters = Boolean(state || storeId || !isAllPeriods);
  const clearFilters = () => {
    setState("");
    setStoreId("");
    setPeriod({ year: "", month: "" });
  };
  const buildPayablesHref = (extra: Record<string, string | undefined> = {}) => {
    const params = new URLSearchParams();
    if (!extra.categoryId && !extra.category) params.set("scope", "all");
    if (state) params.set("storeState", state);
    if (storeId) params.set("storeId", storeId);
    if (period.from || period.to) {
      if (period.from) params.set("from", period.from);
      if (period.to) params.set("to", period.to);
    } else if (period.year !== "" && period.month !== "") {
      params.set("year", String(period.year));
      params.set("month", String(period.month));
    } else {
      params.set("all", "1");
    }
    for (const [k, v] of Object.entries(extra)) {
      if (v) params.set(k, v);
    }
    const qs = params.toString();
    return qs ? `/payables?${qs}` : "/payables";
  };
  const buildPendingSalaryHref = () => {
    const params = new URLSearchParams({ status: "UNPAID" });
    if (state) params.set("storeState", state);
    if (storeId) params.set("storeId", storeId);
    if (period.from || period.to) {
      if (period.from) params.set("from", period.from);
      if (period.to) params.set("to", period.to);
    } else if (period.year !== "" && period.month !== "") {
      params.set("year", String(period.year));
      params.set("month", String(period.month));
    } else {
      params.set("all", "1");
    }
    return `/salaries?${params.toString()}`;
  };

  return (
    <div className="dashboard-page pb-8">
      <PageHeader
        title="Dashboard"
        actions={
          <FilterBar active={hasFilters} onClear={clearFilters}>
            <StateStoreFilter stores={stores} state={state} storeId={storeId} onStateChange={setState} onStoreChange={setStoreId} />
            <FilterDivider />
            <OptionalPeriodPicker
              variant="pill"
              year={period.year}
              month={period.month}
              from={period.from}
              to={period.to}
              onChange={setPeriod}
            />
          </FilterBar>
        }
      />

      {error && <Alert tone="error" className="mb-5">{error}</Alert>}

      <LoadingBar active={loading && Boolean(data)} />

      <div className={`ui-kpi-grid grid grid-cols-2 gap-3 transition-opacity duration-150 sm:gap-4 xl:grid-cols-4 ${loading && data ? "opacity-70" : ""}`}>
        <SummaryCard
          href={buildPayablesHref()}
          label={isAllPeriods ? "All expenses" : "Expenses this period"}
          amount={metrics.totalPayablesCents}
          detail={plural(metrics.payableCount, "record")}
        />
        <SummaryCard
          href="/payments?tab=recorded"
          label="Payments recorded"
          amount={metrics.recordedPaymentCount > 0 ? metrics.recordedPaymentsCents : metrics.totalPaidCents}
          detail={
            metrics.recordedPaymentCount > 0 && metrics.paidCount > 0 && metrics.recordedPaymentsCents !== metrics.totalPaidCents
              ? `${plural(metrics.recordedPaymentCount, "payment")} · ${formatCents(metrics.totalPaidCents)} for period`
              : metrics.recordedPaymentCount > 0
                ? `${plural(metrics.recordedPaymentCount, "payment")} recorded`
                : metrics.paidCount > 0
                  ? `${plural(metrics.paidCount, "expense")} paid`
                  : "No payments recorded"
          }
        />
        <SummaryCard
          href="/reconciliation?tab=matches&status=CONFIRMED"
          label="Payments confirmed"
          amount={
            metrics.confirmedRecordedCents > 0 || (metrics.recordedPaymentCount > 0 && metrics.confirmedPaymentsCents === 0)
              ? metrics.confirmedRecordedCents
              : metrics.confirmedPaymentsCents
          }
          detail={
            metrics.confirmedRecordedCents > 0 || (metrics.recordedPaymentCount > 0 && metrics.confirmedPaymentsCents === 0)
              ? metrics.confirmedRecordedCount > 0
                ? `${plural(metrics.confirmedRecordedCount, "payment")} confirmed`
                : "None confirmed yet"
              : metrics.verifiedCount > 0
                ? `${plural(metrics.verifiedCount, "expense")} confirmed`
                : "None confirmed yet"
          }
        />
        <SummaryCard
          href={buildPayablesHref({ status: "UNPAID" })}
          label="Still to pay"
          amount={metrics.outstandingCents}
          detail={
            metrics.overdueCents > 0 ? (
              <span className="font-medium text-danger">{formatCents(metrics.overdueCents)} past due</span>
            ) : (
              "Nothing past due"
            )
          }
          tone={metrics.overdueCents > 0 ? "warning" : "default"}
        />
      </div>

      {data.categorySummaries && data.categorySummaries.length > 0 && (
        <div className="mt-6">
          <h2 className="mb-3 text-sm font-medium text-foreground">Pending by category</h2>
          <LoadingBar active={loading && Boolean(data)} />

      <div className={`ui-kpi-grid grid grid-cols-2 gap-3 transition-opacity duration-150 sm:gap-4 xl:grid-cols-4 ${loading && data ? "opacity-70" : ""}`}>
            {data.categorySummaries.map((category) => {
              const isSalaries = category.code.toUpperCase() === "SALARIES";
              const sal = isSalaries ? data.salarySummary : undefined;
              const hasHalfTerms = Boolean(sal && (sal.term1.count > 0 || sal.term2.count > 0));
              return (
                <SummaryCard
                  key={category.categoryId}
                  href={isSalaries ? buildPendingSalaryHref() : buildPayablesHref({ categoryId: category.categoryId, status: "UNPAID" })}
                  label={category.name}
                  amount={category.pendingCents}
                  tone={category.pendingCents > 0 || category.awaitingAmountCount > 0 ? "warning" : "default"}
                  detail={
                    category.totalCount === 0 ? (
                      isAllPeriods ? "No records" : "No records in period"
                    ) : (
                      <>
                        <span>
                          {category.pendingCount > 0
                            ? `${category.pendingCount} pending of ${category.totalCount} · Total ${formatCents(category.totalCents)}`
                            : `All ${category.totalCount} paid · Total ${formatCents(category.totalCents)}`}
                        </span>
                        {hasHalfTerms && sal && (
                          <span className="mt-1 block text-muted-foreground tabular-nums">
                            1–15 {formatCents(sal.term1.totalCents)} · 16–end {formatCents(sal.term2.totalCents)}
                          </span>
                        )}
                      </>
                    )
                  }
                />
              );
            })}
          </div>
        </div>
      )}

      <Card className="mt-6 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 className="text-sm font-medium text-foreground">Payment progress</h2>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <Link href="/stores" className="inline-flex items-center gap-1.5 hover:text-primary">
              <Store className="h-3.5 w-3.5" strokeWidth={1.75} />
              {plural(metrics.storesCount, "store")} active
            </Link>
            <Link href="/employees" className="inline-flex items-center gap-1.5 hover:text-primary">
              <Users className="h-3.5 w-3.5" strokeWidth={1.75} />
              {plural(metrics.employeesCount, "employee")} active
            </Link>
          </div>
        </div>

        <div
          role="img"
          aria-label={`Payment progress: ${confirmedPct}% confirmed, ${waitingPct}% paid and waiting for confirmation, ${notPaidPct}% not paid`}
          className="mt-4 flex h-3 w-full overflow-hidden rounded-full bg-muted"
        >
          {confirmedPct > 0 && <div className="h-full bg-[var(--chart-1)]" style={{ width: `${percent(metrics.confirmedPaymentsCents)}%` }} />}
          {waitingPct > 0 && <div className="h-full bg-[var(--chart-2)]" style={{ width: `${percent(metrics.waitingConfirmationCents)}%` }} />}
          {notPaidPct > 0 && <div className="h-full bg-muted-foreground/35" style={{ width: `${percent(metrics.notPaidCents)}%` }} />}
        </div>

        <div className="mt-4 grid gap-3 text-xs sm:grid-cols-3">
          {[
            { label: "Confirmed", amount: metrics.confirmedPaymentsCents, color: "var(--chart-1)", pct: confirmedPct },
            { label: "Paid, needs confirmation", amount: metrics.waitingConfirmationCents, color: "var(--chart-2)", pct: waitingPct },
            { label: "Not paid", amount: metrics.notPaidCents, color: "hsl(var(--muted-foreground))", pct: notPaidPct },
          ].map((item) => (
            <div key={item.label} className="flex items-start justify-between gap-3">
              <span className="flex items-center gap-2 text-muted-foreground">
                <span className="mt-0.5 size-2 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
                <span>{item.label}</span>
              </span>
              <span className="text-right font-medium text-foreground tabular-nums">
                {formatCents(item.amount)} <span className="font-normal text-muted-foreground">({item.pct}%)</span>
              </span>
            </div>
          ))}
        </div>
      </Card>

      <Card className="mt-6">
        <CardHeader
          title="Needs attention"
          action={<span className="text-xs text-muted-foreground">{attentionCount} items</span>}
        />
        <div className={`grid gap-2 p-4 ${attentionGroupCount <= 1 ? "grid-cols-1" : "sm:grid-cols-2"}`}>
          {metrics.overdueCount > 0 && (
            <AttentionItem
              href={buildPayablesHref({ status: "OVERDUE" })}
              title="Overdue expenses"
              detail={`${formatCents(metrics.overdueCents)} still unpaid`}
              count={metrics.overdueCount}
            />
          )}
          {metrics.awaitingAmountCount > 0 && (
            <AttentionItem
              href={buildPayablesHref({ status: "AWAITING_AMOUNT" })}
              title="Expenses missing an amount"
              detail="Enter the amount before recording payment"
              count={metrics.awaitingAmountCount}
            />
          )}
          {metrics.awaitingCount > 0 && (
            <AttentionItem
              href="/reconciliation?tab=matches&status=SUGGESTED"
              title="Payments waiting for confirmation"
              detail={`${formatCents(metrics.waitingConfirmationCents)} still needs a statement match or cash proof`}
              count={metrics.awaitingCount}
            />
          )}
          {metrics.unmatchedBankCount > 0 && (
            <AttentionItem
              href="/reconciliation?tab=unmatched"
              title="Statement payments without a match"
              detail={`${formatCents(metrics.unmatchedBankValue)} across all stores in this period`}
              count={metrics.unmatchedBankCount}
            />
          )}
          {attentionCount === 0 && (
            <p className="rounded-md bg-muted/35 px-4 py-5 text-sm text-muted-foreground sm:col-span-2">
              Nothing needs attention for this period.
            </p>
          )}
        </div>
      </Card>

      <div className="mt-6 grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(340px,1fr)]">
        <Card className="flex min-w-0 flex-col">
          <CardHeader title="Expenses and payments by month" />
          {!hasMonthlyActivity ? (
            <p className="px-5 py-16 text-center text-sm text-muted-foreground">No expense activity in these months yet.</p>
          ) : (
            <div className="h-[320px] w-full min-w-0 px-3 py-4 sm:px-4">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={data.charts.monthly}
                  margin={{ top: 12, right: 16, left: 4, bottom: 8 }}
                  accessibilityLayer={false}
                >
                  <defs>
                    <linearGradient id="billsAreaGradient" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.22} />
                      <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="paidAreaGradient" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--chart-4)" stopOpacity={0.22} />
                      <stop offset="100%" stopColor="var(--chart-4)" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="verifiedAreaGradient" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="hsl(var(--success))" stopOpacity={0.24} />
                      <stop offset="100%" stopColor="hsl(var(--success))" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.5} vertical={false} />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} />
                  <YAxis tickFormatter={formatAxisDollars} tickLine={false} axisLine={false} width={56} />
                  <Tooltip
                    content={<CentsTooltip />}
                    cursor={{ stroke: "hsl(var(--border))", strokeDasharray: "4 4" }}
                  />
                  <Legend
                    iconType="circle"
                    iconSize={8}
                    wrapperStyle={{ fontSize: 12, paddingTop: 10 }}
                    formatter={(value) => <span className="text-xs text-muted-foreground">{value}</span>}
                  />
                  <Area
                    type="monotone"
                    dataKey="total"
                    name="Expenses"
                    stroke="var(--chart-1)"
                    strokeWidth={2.25}
                    fill="url(#billsAreaGradient)"
                    dot={{ r: 3.5, fill: "var(--chart-1)", strokeWidth: 0 }}
                    activeDot={{ r: 5 }}
                  />
                  <Area
                    type="monotone"
                    dataKey="paid"
                    name="Payments recorded"
                    stroke="var(--chart-4)"
                    strokeWidth={2.25}
                    fill="url(#paidAreaGradient)"
                    dot={{ r: 3.5, fill: "var(--chart-4)", strokeWidth: 0 }}
                    activeDot={{ r: 5 }}
                  />
                  <Area
                    type="monotone"
                    dataKey="verified"
                    name="Confirmed"
                    stroke="hsl(var(--success))"
                    strokeWidth={2.25}
                    fill="url(#verifiedAreaGradient)"
                    dot={{ r: 3.5, fill: "hsl(var(--success))", strokeWidth: 0 }}
                    activeDot={{ r: 5 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card className="flex min-w-0 flex-col">
          <CardHeader
            title="Payment status by type"
            action={
              <Link href={buildPayablesHref()} className="text-xs font-medium text-primary hover:underline">
                View expenses
              </Link>
            }
          />
          {!hasTypeStatusActivity ? (
            <p className="px-5 py-16 text-center text-sm text-muted-foreground">No records in this period yet.</p>
          ) : (
            <div className="h-[320px] w-full min-w-0 px-3 py-4 sm:px-4">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={typeStatusSeries}
                  layout="vertical"
                  margin={{ top: 12, right: 20, left: 4, bottom: 8 }}
                  barSize={22}
                  barCategoryGap="24%"
                  accessibilityLayer={false}
                >
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.5} horizontal={false} />
                  <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} />
                  <YAxis type="category" dataKey="type" width={88} tickMargin={8} tickLine={false} axisLine={false} />
                  <Tooltip content={<CountTooltip />} cursor={{ fill: "hsl(var(--muted) / 0.45)" }} />
                  <Legend
                    iconType="circle"
                    iconSize={8}
                    wrapperStyle={{ fontSize: 12, paddingTop: 10 }}
                    formatter={(value) => <span className="text-xs text-muted-foreground">{value}</span>}
                  />
                  <Bar dataKey="confirmed" name="Confirmed" stackId="status" fill="hsl(var(--success))" />
                  <Bar dataKey="waiting" name="Needs confirmation" stackId="status" fill="hsl(var(--warning))" />
                  <Bar dataKey="notPaid" name="Not paid" stackId="status" fill="hsl(var(--destructive))" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card className="min-w-0">
          <CardHeader title="Expenses by category" />
          <div className="p-4 sm:p-5">
            {data.charts.categorySeries.length === 0 ? (
              <p className="py-12 text-center text-sm text-muted-foreground">No records in this period yet.</p>
            ) : (
              <div className="space-y-3">
                {data.charts.categorySeries.slice(0, 7).map((category) => (
                  <div key={category.name}>
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <span className="line-clamp-2 min-w-0 break-words font-medium hyphens-auto text-pretty text-foreground">{category.name}</span>
                      <Money cents={category.total} className="shrink-0 font-medium text-foreground" />
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-sm bg-muted">
                      <div
                        className="h-full rounded-full bg-[var(--chart-1)]"
                        style={{ width: `${Math.max(2, (category.total / maxCategoryTotal) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>

        <Card className="flex min-w-0 flex-col">
          <CardHeader title="Unpaid balance aging" />
          <div className="min-h-[260px] w-full min-w-0 flex-1 px-3 py-4 sm:px-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data.charts.agingSeries}
                layout="vertical"
                margin={{ top: 8, right: 16, left: 4, bottom: 6 }}
                barCategoryGap="28%"
                accessibilityLayer={false}
              >
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.6} horizontal={false} />
                <XAxis type="number" tickFormatter={formatAxisDollars} tickLine={false} axisLine={false} />
                <YAxis type="category" dataKey="bucket" width={112} tickMargin={8} tickLine={false} axisLine={false} />
                <Tooltip content={<CentsTooltip />} cursor={false} />
                <Bar dataKey="value" name="Still to pay" radius={[0, 4, 4, 0]} maxBarSize={24}>
                  {data.charts.agingSeries.map((entry) => (
                    <Cell key={entry.key} fill={entry.key === "NOT_DUE" ? AGING_MUTED : AGING_ACTIVE} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      {data.overdue.length > 0 && (
        <Card className="mt-6 overflow-hidden">
          <CardHeader
            title="Overdue expenses"
            action={
              <Link href={buildPayablesHref({ status: "OVERDUE" })} className="text-xs font-medium text-primary hover:underline">
                View all
              </Link>
            }
          />
          <Table>
            <thead>
              <tr>
                <Th>Store</Th>
                <Th>Description</Th>
                <Th>Category</Th>
                <Th align="right">Still to pay</Th>
                <Th align="right">Days late</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {data.overdue.map((row) => (
                <tr key={row.id} className="hover:bg-muted/40">
                  <Td><span className="whitespace-nowrap text-xs font-medium text-foreground">{row.storeName}</span></Td>
                  <Td>
                    <span className="line-clamp-2 max-w-[260px] break-words hyphens-auto text-pretty text-foreground">{row.description}</span>
                  </Td>
                  <Td className="whitespace-nowrap text-xs text-muted-foreground">{row.category}</Td>
                  <Td align="right" className="font-medium text-foreground">{formatCents(row.outstanding)}</Td>
                  <Td align="right" className="text-muted-foreground">{row.daysOverdue}</Td>
                  <Td><StatusBadge status={row.status} /></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
    </div>
  );
}
