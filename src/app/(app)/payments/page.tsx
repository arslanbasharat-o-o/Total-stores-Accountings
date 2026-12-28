"use client";

import { FilterBar, FilterDivider, FilterPanel, FilterSearch } from "@/components/filter-panel";
import { StateStoreFilter, type StoreFilterOption } from "@/components/state-store-filter";
import * as React from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { Layers, Plus } from "lucide-react";
import { api, formatApiError, queryString } from "@/lib/client";
import { formatCents, parseAmountToCents } from "@/lib/money";
import { formatDate, toDateInput } from "@/lib/dates";
import { PERMISSIONS, PAYMENT_METHOD_LABELS } from "@/lib/constants";
import { hasPermission } from "@/lib/auth/access";
import { usePersistedState } from "@/lib/use-persisted-state";
import { useApp } from "@/components/providers";
import { OptionalPeriodPicker } from "@/components/period-picker";
import { PaymentForm } from "@/components/payment-form";
import { BulkPaymentsModal } from "@/components/payments-bulk-modal";
import { SpreadsheetImportButton } from "@/components/imports/spreadsheet-import-button";
import {
  Alert,
  Button,
  Card,
  CardHeader,
  DataTable,
  DatePicker,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  EmptyState,
  Field,
  Input,
  KpiSkeletonStrip,
  LoadingBar,
  LoadingBlock,
  Modal,
  Money,
  PageHeader,
  Pagination,
  RowActions,
  Select,
  StatCard,
  StatusBadge,
  Table,
  TableSkeleton,
  TabNav,
  Td,
  Textarea,
  Th,
  toast,
} from "@/components/ui";

interface PaymentRow {
  id: string;
  reference: string;
  paymentDate: string;
  method: string;
  state: string;
  approvalStatus: string;
  amountCents: number;
  verifiedCents: number;
  cashVerifiedCents: number;
  unverifiedCents: number;
  checkNumber: string | null;
  achReference?: string | null;
  transactionRef?: string | null;
  memo: string | null;
  vendor: string | null;
  employee: string | null;
  bankAccountId?: string | null;
  bankAccount: string | null;
  recordedBy: string | null;
  proofs: { id: string; fileName: string }[];
  allocations: { payableId: string; amountCents: number; storeName: string; category: string; description: string; }[];
}

interface ListResponse {
  rows: PaymentRow[];
  total: number;
  page: number;
  pageCount: number;
  totals?: {
    activeCount: number;
    recordedCents: number;
    verifiedCents: number;
    cashVerifiedCents: number;
    bankVerifiedCents: number;
    waitingCents: number;
  };
}

interface BankAccountOption {
  id: string;
  nickname: string;
  last4: string;
}

interface CategoryOption {
  id: string;
  name: string;
  code?: string;
}

interface OpenBillRow {
  id: string;
  storeName: string;
  categoryId: string;
  category: string;
  categoryCode: string;
  description: string;
  billingPeriod: string;
  dueDate: string;
  totalAmountCents: number;
  outstandingCents: number;
  hasAmount: boolean;
  status: string;
}

interface OpenBillsResponse {
  rows: OpenBillRow[];
  total: number;
  totals?: { total: number; outstanding: number; awaiting: number };
}

type PaymentView = "to-pay" | "recorded";

function StateBadge({ state, approvalStatus }: { state: string; approvalStatus: string; }) {
  const label = state === "RECORDED" && approvalStatus === "PENDING" ? "Pending approval" : undefined;
  return <StatusBadge status={state} label={label} />;
}

const OPEN_BILL_STATUS_OPTIONS = [
  { value: "", label: "All open statuses" },
  { value: "AWAITING_AMOUNT", label: "Waiting for amount" },
  { value: "UPCOMING", label: "Upcoming" },
  { value: "DUE", label: "Due" },
  { value: "OVERDUE", label: "Overdue" },
  { value: "PARTIALLY_PAID", label: "Partially paid" },
  { value: "PAYMENT_REVERSED", label: "Payment reversed" },
  { value: "AWAITING_BANK_CLEARANCE", label: "Waiting for bank" },
  { value: "CASH_EVIDENCE_VERIFIED", label: "Cash confirmed" },
];

export default function PaymentsPage() {
  const { companyId, user, refreshKey } = useApp();
  const [data, setData] = React.useState<ListResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  const [stores, setStores] = React.useState<StoreFilterOption[]>([]);
  const [accounts, setAccounts] = React.useState<BankAccountOption[]>([]);
  const [categories, setCategories] = React.useState<CategoryOption[]>([]);
  const [activeView, setActiveView] = usePersistedState<PaymentView>("payments.view", "to-pay");
  const [storeState, setStoreState] = usePersistedState("payments.storeState", "");
  const [storeId, setStoreId] = usePersistedState("payments.storeId", "");
  const [method, setMethod] = usePersistedState("payments.method", "");
  const [state, setState] = usePersistedState("payments.state", "");
  const [bankAccountId, setBankAccountId] = usePersistedState("payments.bankAccountId", "");
  const [search, setSearch] = usePersistedState("payments.search", "");
  const [unreconciled, setUnreconciled] = usePersistedState("payments.unreconciled", false);
  const [year, setYear] = usePersistedState<number | "">("payments.year", "");
  const [month, setMonth] = usePersistedState<number | "">("payments.month", "");
  const [dateFrom, setDateFrom] = usePersistedState("payments.dateFrom", "");
  const [dateTo, setDateTo] = usePersistedState("payments.dateTo", "");
  const [page, setPage] = usePersistedState("payments.page", 1);

  const [payableStoreState, setPayableStoreState] = usePersistedState("payments.expenses.storeState", "");
  const [payableStoreId, setPayableStoreId] = usePersistedState("payments.expenses.storeId", "");
  const [payableCategoryId, setPayableCategoryId] = usePersistedState("payments.expenses.categoryId", "");
  const [payableStatus, setPayableStatus] = usePersistedState("payments.expenses.status", "");
  const [payableSearch, setPayableSearch] = usePersistedState("payments.expenses.search", "");
  const [payableYear, setPayableYear] = usePersistedState<number | "">("payments.expenses.year", "");
  const [payableMonth, setPayableMonth] = usePersistedState<number | "">("payments.expenses.month", "");
  const [payableDateFrom, setPayableDateFrom] = usePersistedState("payments.expenses.dateFrom", "");
  const [payableDateTo, setPayableDateTo] = usePersistedState("payments.expenses.dateTo", "");

  const [recordOpen, setRecordOpen] = React.useState(false);
  const [bulkOpen, setBulkOpen] = React.useState(false);
  const [paymentForBillId, setPaymentForBillId] = React.useState<string | null>(null);
  const [openBills, setOpenBills] = React.useState<OpenBillRow[]>([]);
  const [openBillsData, setOpenBillsData] = React.useState<OpenBillsResponse | null>(null);
  const [action, setAction] = React.useState<{ type: "approve" | "reverse" | "cash" | "detail" | "edit" | "delete"; row: PaymentRow; } | null>(null);

  const canEditDetails = hasPermission(user, PERMISSIONS.STORE_DETAILS_MANAGE);
  const canCreate = hasPermission(user, PERMISSIONS.PAYMENT_CREATE);
  const canEditPayment = hasPermission(user, PERMISSIONS.PAYMENT_EDIT);
  const canViewPayables = hasPermission(user, PERMISSIONS.PAYABLE_VIEW);
  const canEditPayables = hasPermission(user, PERMISSIONS.PAYABLE_EDIT);

  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlTab = params.get("tab");
    const urlUnreconciled = params.get("unreconciled");
    const urlState = params.get("state");
    if (urlTab === "recorded" || urlTab === "to-pay") {
      setActiveView(urlTab);
    }
    if (urlUnreconciled === "true") {
      setActiveView("recorded");
      setUnreconciled(true);
    }
    if (urlState) {
      setActiveView("recorded");
      setState(urlState);
    }
  }, [setActiveView, setState, setUnreconciled]);

  React.useEffect(() => {
    if (!canViewPayables && activeView === "to-pay") setActiveView("recorded");
  }, [activeView, canViewPayables, setActiveView]);

  React.useEffect(() => {
    if (!companyId) return;
    Promise.all([
      api.get<StoreFilterOption[]>(`/api/stores${queryString({ companyId })}`),
      api.get<BankAccountOption[]>(`/api/bank-accounts${queryString({ companyId })}`),
      api.get<CategoryOption[]>("/api/categories?active=true"),
    ])
      .then(([s, a, c]) => {
        setStores(s);
        setAccounts(a);
        setCategories(c);
      })
      .catch(() => undefined);
  }, [companyId]);

  const load = React.useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    try {
      const q = queryString({
        companyId,
        storeState,
        storeId,
        method,
        state,
        bankAccountId,
        search,
        page,
        pageSize: 50,
        unreconciled: unreconciled ? "true" : undefined,
        year: year || undefined,
        month: month || undefined,
        from: dateFrom || undefined,
        to: dateTo || undefined,
      });
      const billsQ = queryString({
        companyId,
        storeState: payableStoreState,
        storeId: payableStoreId,
        categoryId: payableCategoryId,
        status: payableStatus,
        search: payableSearch,
        year: payableYear || undefined,
        month: payableMonth || undefined,
        from: payableDateFrom || undefined,
        to: payableDateTo || undefined,
        openOnly: "true",
        pageSize: 500,
      });
      const [res, billsRes] = await Promise.all([
        api.get<ListResponse>(`/api/payments${q}`),
        canViewPayables
          ? api.get<OpenBillsResponse>(`/api/payables${billsQ}`).catch(() => ({ rows: [], total: 0 }))
          : Promise.resolve({ rows: [], total: 0 }),
      ]);
      setData(res);
      setOpenBillsData(billsRes);
      setOpenBills(billsRes.rows.filter((row) => row.status !== "CANCELLED" && row.status !== "BANK_VERIFIED" && (row.outstandingCents > 0 || !row.hasAmount)));
      if (page > Math.max(1, res.pageCount)) {
        setPage(Math.max(1, res.pageCount));
      }
      setError(null);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [
    companyId,
    storeState,
    storeId,
    method,
    state,
    bankAccountId,
    search,
    page,
    unreconciled,
    year,
    month,
    dateFrom,
    dateTo,
    payableStoreState,
    payableStoreId,
    payableCategoryId,
    payableStatus,
    payableSearch,
    payableYear,
    payableMonth,
    payableDateFrom,
    payableDateTo,
    canViewPayables,
    setPage,
  ]);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    if (refreshKey > 0) void load();
  }, [refreshKey, load]);

  React.useEffect(() => {
    setPage(1);
  }, [storeState, storeId, method, state, bankAccountId, search, unreconciled, year, month, dateFrom, dateTo, setPage]);

  const totalRecorded = data?.totals?.recordedCents ?? data?.rows.filter((r) => r.state !== "REVERSED" && r.state !== "FAILED").reduce((s, r) => s + r.amountCents, 0) ?? 0;
  const totalVerified = data?.totals?.verifiedCents ?? data?.rows.filter((r) => r.state !== "REVERSED" && r.state !== "FAILED").reduce((s, r) => s + r.verifiedCents + r.cashVerifiedCents, 0) ?? 0;
  const totalWaiting = data?.totals?.waitingCents ?? Math.max(0, totalRecorded - totalVerified);

  if (!companyId) return <LoadingBlock />;

  const columns: ColumnDef<PaymentRow, unknown>[] = [
    {
      accessorKey: "reference",
      header: "Reference",
      meta: { width: "8rem" },
      cell: ({ row }) => (
        <button
          type="button"
          onClick={() => setAction({ type: "detail", row: row.original })}
          className="inline-flex min-h-10 max-w-[8rem] items-center overflow-hidden text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          title={row.original.reference}
        >
          <span className="truncate">{row.original.reference}</span>
        </button>
      ),
    },
    {
      accessorKey: "paymentDate",
      header: "Date",
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-xs text-muted-foreground">
          {formatDate(row.original.paymentDate)}
        </span>
      ),
    },
    {
      id: "payee",
      accessorFn: (r) => r.vendor ?? r.employee ?? "",
      header: "Payee",
      cell: ({ row }) => (
        <span className="block max-w-[150px] truncate text-foreground" title={row.original.vendor ?? row.original.employee ?? undefined}>
          {row.original.vendor ?? row.original.employee ?? "—"}
        </span>
      ),
    },
    {
      id: "store",
      accessorFn: (r) => [...new Set(r.allocations.map((a) => a.storeName))].join(", "),
      header: "Store",
      cell: ({ row }) => (
        <span className="block max-w-[150px] truncate text-xs text-muted-foreground" title={[...new Set(row.original.allocations.map((a) => a.storeName))].join(", ") || undefined}>
          {[...new Set(row.original.allocations.map((a) => a.storeName))].join(", ") || "—"}
        </span>
      ),
    },
    {
      id: "bill",
      accessorFn: (r) => r.allocations.map((a) => a.description).join(", "),
      header: "Expense",
      cell: ({ row }) => (
        <span className="block max-w-[180px] truncate text-xs text-muted-foreground" title={row.original.allocations.length === 1 ? row.original.allocations[0].description : undefined}>
          {row.original.allocations.length === 0
            ? "—"
            : row.original.allocations.length === 1
              ? row.original.allocations[0].description
              : `${row.original.allocations.length} expenses`}
        </span>
      ),
    },
    {
      accessorKey: "method",
      header: "Method",
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-xs">
          {PAYMENT_METHOD_LABELS[row.original.method] ?? row.original.method}
        </span>
      ),
    },
    {
      accessorKey: "amountCents",
      header: "Amount",
      meta: { align: "right" },
      cell: ({ row }) => formatCents(row.original.amountCents),
    },
    {
      id: "verified",
      accessorFn: (r) => (r.method === "CASH" ? r.cashVerifiedCents : r.verifiedCents),
      header: "Confirmed",
      meta: { align: "right" },
      cell: ({ row }) =>
        formatCents(row.original.method === "CASH" ? row.original.cashVerifiedCents : row.original.verifiedCents),
    },
    {
      accessorKey: "state",
      header: "Status",
      cell: ({ row }) => <StateBadge state={row.original.state} approvalStatus={row.original.approvalStatus} />,
    },
    {
      id: "actions",
      header: "Actions",
      enableSorting: false,
      enableHiding: false,
      meta: { align: "right", width: "4rem" },
      cell: ({ row }) => (
        <RowActions label={`Open actions for ${row.original.reference}`}>
            <DropdownMenuLabel>Payment actions</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setAction({ type: "detail", row: row.original })}>
              View details
            </DropdownMenuItem>
          {row.original.approvalStatus === "PENDING" && hasPermission(user, PERMISSIONS.PAYMENT_APPROVE) && (
            <DropdownMenuItem onSelect={() => setAction({ type: "approve", row: row.original })}>
              Approve
            </DropdownMenuItem>
          )}
          {row.original.state === "APPROVED" &&
            row.original.method !== "CASH" &&
            row.original.unverifiedCents > 0 &&
            hasPermission(user, PERMISSIONS.RECONCILIATION_APPROVE) && (
              <DropdownMenuItem asChild>
                <Link href="/reconciliation">Match to bank</Link>
              </DropdownMenuItem>
            )}
          {row.original.method === "CASH" &&
            row.original.cashVerifiedCents < row.original.amountCents &&
            hasPermission(user, PERMISSIONS.PAYMENT_APPROVE) && (
              <DropdownMenuItem onSelect={() => setAction({ type: "cash", row: row.original })}>
                Verify cash
              </DropdownMenuItem>
            )}
          {row.original.state !== "REVERSED" &&
            row.original.state !== "FAILED" &&
            row.original.verifiedCents === 0 &&
            row.original.cashVerifiedCents === 0 &&
            canEditPayment && (
              <DropdownMenuItem onSelect={() => setAction({ type: "edit", row: row.original })}>
                Edit
              </DropdownMenuItem>
            )}
          {row.original.state !== "REVERSED" && hasPermission(user, PERMISSIONS.PAYMENT_REVERSE) && (
            <DropdownMenuItem onSelect={() => setAction({ type: "reverse", row: row.original })}>
              Reverse
            </DropdownMenuItem>
          )}
          {row.original.state !== "REVERSED" &&
            row.original.state !== "FAILED" &&
            row.original.verifiedCents === 0 &&
            row.original.cashVerifiedCents === 0 &&
            hasPermission(user, PERMISSIONS.PAYMENT_DELETE) && (
              <DropdownMenuItem
                onSelect={() => setAction({ type: "delete", row: row.original })}
                className="text-danger focus:bg-destructive/10 focus:text-danger"
              >
                Delete payment
              </DropdownMenuItem>
            )}
        </RowActions>
      ),
    },
  ];

  const hasFilters = Boolean(search || storeState || storeId || method || state || bankAccountId || year || month || dateFrom || dateTo || unreconciled);
  const clearFilters = () => {
    setSearch("");
    setStoreState("");
    setStoreId("");
    setMethod("");
    setState("");
    setBankAccountId("");
    setUnreconciled(false);
    setYear("");
    setMonth("");
    setDateFrom("");
    setDateTo("");
  };

  const hasPayableFilters = Boolean(
    payableSearch ||
      payableStoreState ||
      payableStoreId ||
      payableCategoryId ||
      payableStatus ||
      payableYear ||
      payableMonth ||
      payableDateFrom ||
      payableDateTo,
  );
  const clearPayableFilters = () => {
    setPayableSearch("");
    setPayableStoreState("");
    setPayableStoreId("");
    setPayableCategoryId("");
    setPayableStatus("");
    setPayableYear("");
    setPayableMonth("");
    setPayableDateFrom("");
    setPayableDateTo("");
  };

  const paymentTabs = [
    ...(canViewPayables ? [{ key: "to-pay", label: "Expenses to pay", count: openBillsData?.total ?? openBills.length }] : []),
    { key: "recorded", label: "Recorded payments", count: data?.total ?? 0 },
  ];

  return (
    <div>
      <PageHeader
        title="Payments"
        actions={
          canCreate || canEditDetails ? (
            <div className="flex flex-wrap items-center gap-2">
              <SpreadsheetImportButton
                entity={canEditDetails ? "paymentDetails" : "payments"}
                alternateEntity={canCreate && canEditDetails ? "payments" : undefined}
                companyId={companyId}
                onDone={load}
              />
              {canCreate && (
                <Button variant="secondary" onClick={() => setBulkOpen(true)}>
                  <Layers className="h-4 w-4" strokeWidth={1.5} /> Record in bulk
                </Button>
              )}
              {canCreate && <Button onClick={() => { setPaymentForBillId(null); setRecordOpen(true); }}>
                <Plus className="h-4 w-4" strokeWidth={1.5} /> Record payment
              </Button>}
            </div>
          ) : undefined
        }
      />

      {error && (
        <Alert tone="error" className="mb-4">
          {error}
        </Alert>
      )}

      <div className="mb-5">
        <TabNav tabs={paymentTabs} active={activeView} onChange={(key) => setActiveView(key as PaymentView)} />
      </div>

      {activeView === "to-pay" ? (
        <>
          {loading && !openBillsData ? (
            <KpiSkeletonStrip count={4} />
          ) : openBillsData ? (
            <div className="ui-kpi-grid mb-6 grid grid-cols-2 gap-4 md:grid-cols-4">
              <StatCard
                label="Expenses in view"
                value={openBillsData.total}
                active={!payableStatus}
                onClick={() => setPayableStatus("")}
              />
              <StatCard
                label="Remaining"
                value={<Money cents={openBillsData.totals?.outstanding ?? openBills.reduce((sum, row) => sum + row.outstandingCents, 0)} />}
                active={!payableStatus}
                onClick={() => setPayableStatus("")}
              />
              <StatCard
                label="Waiting for amount"
                value={openBills.filter((row) => !row.hasAmount).length}
                tone="warning"
                active={payableStatus === "AWAITING_AMOUNT"}
                onClick={() => setPayableStatus((c) => (c === "AWAITING_AMOUNT" ? "" : "AWAITING_AMOUNT"))}
              />
              <StatCard
                label="Overdue"
                value={openBills.filter((row) => row.status === "OVERDUE").length}
                tone="danger"
                active={payableStatus === "OVERDUE"}
                onClick={() => setPayableStatus((c) => (c === "OVERDUE" ? "" : "OVERDUE"))}
              />
            </div>
          ) : null}

          <Card className="overflow-hidden">
            <LoadingBar active={loading && Boolean(openBillsData)} />
            <CardHeader
              title="Expenses to pay"
              action={<span className="text-xs font-medium text-muted-foreground tabular-nums">{openBills.length} shown</span>}
            />
            {loading && !openBillsData ? (
              <TableSkeleton rows={6} columns={7} />
            ) : (
              <Table
                sheetTitle="Open balances"
                empty={
                  openBills.length === 0 ? (
                    <EmptyState
                      title={hasPayableFilters ? "No expenses match these filters" : "No expenses are waiting to be paid"}
                      action={hasPayableFilters ? <Button variant="secondary" onClick={clearPayableFilters}>Clear filters</Button> : undefined}
                    />
                  ) : undefined
                }
                toolbar={
                  <FilterBar active={hasPayableFilters} onClear={clearPayableFilters}>
                    <FilterSearch
                      value={payableSearch}
                      onChange={setPayableSearch}
                      placeholder="Search expenses"
                      ariaLabel="Search expenses to pay"
                    />
                    <FilterDivider />
                    <StateStoreFilter
                      stores={stores}
                      state={payableStoreState}
                      storeId={payableStoreId}
                      onStateChange={setPayableStoreState}
                      onStoreChange={setPayableStoreId}
                    />
                    <FilterDivider />
                    <OptionalPeriodPicker
                      variant="pill"
                      month={payableMonth}
                      year={payableYear}
                      from={payableDateFrom || undefined}
                      to={payableDateTo || undefined}
                      onChange={({ year: y, month: m, from, to }) => {
                        setPayableYear(y);
                        setPayableMonth(m);
                        setPayableDateFrom(from ?? "");
                        setPayableDateTo(to ?? "");
                      }}
                    />
                    <FilterDivider />
                    <FilterPanel
                      active={Boolean(payableCategoryId || payableStatus)}
                      onClear={() => {
                        setPayableCategoryId("");
                        setPayableStatus("");
                      }}
                    >
                      <Select value={payableCategoryId} onChange={(e) => setPayableCategoryId(e.target.value)} className="h-10 w-auto text-sm" aria-label="Filter expenses to pay by category">
                        <option value="">All categories</option>
                        {categories.map((category) => (
                          <option key={category.id} value={category.id}>{category.name}</option>
                        ))}
                      </Select>
                      <Select value={payableStatus} onChange={(e) => setPayableStatus(e.target.value)} className="h-10 w-auto text-sm" aria-label="Filter expenses to pay by status">
                        {OPEN_BILL_STATUS_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>{option.label}</option>
                        ))}
                      </Select>
                    </FilterPanel>
                  </FilterBar>
                }
              >
                <thead>
                  <tr>
                    <Th>Store</Th>
                    <Th>Expense</Th>
                    <Th>Category</Th>
                    <Th>Due</Th>
                    <Th align="right">Total</Th>
                    <Th align="right">Remaining</Th>
                    <Th>Status</Th>
                    <Th align="right" className="w-16">Actions</Th>
                  </tr>
                </thead>
                {openBills.length > 0 && (
                  <tbody>
                    {openBills.map((bill) => (
                    <tr key={bill.id} className="hover:bg-muted/40">
                      <Td className="whitespace-nowrap text-xs font-medium text-foreground">{bill.storeName}</Td>
                      <Td>
                        <span className="block max-w-[260px] truncate text-foreground" title={bill.description}>{bill.description}</span>
                      </Td>
                      <Td className="whitespace-nowrap text-xs text-muted-foreground">{bill.category}</Td>
                      <Td className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">{formatDate(bill.dueDate)}</Td>
                      <Td align="right">
                        {bill.hasAmount ? formatCents(bill.totalAmountCents) : <span className="text-xs text-muted-foreground">No amount</span>}
                      </Td>
                      <Td align="right" className="font-medium tabular-nums">{bill.hasAmount ? formatCents(bill.outstandingCents) : "—"}</Td>
                      <Td><StatusBadge status={bill.status} /></Td>
                      <Td align="right">
                        <RowActions label={`Open actions for ${bill.storeName} expense`}>
                          <DropdownMenuLabel>Expense actions</DropdownMenuLabel>
                          <DropdownMenuSeparator />
                          {bill.hasAmount && bill.outstandingCents > 0 && canCreate && (
                            <DropdownMenuItem onSelect={() => { setPaymentForBillId(bill.id); setRecordOpen(true); }}>
                              Record payment
                            </DropdownMenuItem>
                          )}
                          {!bill.hasAmount && canEditPayables && (
                            <DropdownMenuItem asChild>
                              <Link href={`/payables?category=${encodeURIComponent(bill.categoryCode)}`}>Set expense amount</Link>
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem asChild>
                            <Link href={`/payables?category=${encodeURIComponent(bill.categoryCode)}`}>Open expenses</Link>
                          </DropdownMenuItem>
                        </RowActions>
                      </Td>
                    </tr>
                  ))}
                  </tbody>
                )}
              </Table>
            )}
          </Card>
        </>
      ) : (
        <>
          {loading && !data ? (
            <KpiSkeletonStrip count={4} />
          ) : data ? (
            <div className="ui-kpi-grid mb-6 grid grid-cols-2 gap-4 md:grid-cols-4">
              <StatCard
                label="Payments in view"
                value={data.total}
                active={!state && !unreconciled}
                onClick={() => { setState(""); setUnreconciled(false); }}
              />
              <StatCard
                label="Recorded value"
                value={<Money cents={totalRecorded} />}
                active={!state && !unreconciled}
                onClick={() => { setState(""); setUnreconciled(false); }}
              />
              <StatCard
                label="Confirmed"
                value={<Money cents={totalVerified} />}
                tone="success"
                active={state === "APPROVED" && !unreconciled}
                onClick={() => {
                  setUnreconciled(false);
                  setState((c) => (c === "APPROVED" ? "" : "APPROVED"));
                }}
              />
              <StatCard
                label="Waiting for bank"
                value={<Money cents={totalWaiting} />}
                tone="warning"
                active={unreconciled}
                onClick={() => {
                  setState("");
                  setUnreconciled((c) => !c);
                }}
              />
            </div>
          ) : null}

          <Card className="overflow-hidden">
            <LoadingBar active={loading && Boolean(data)} />
            {loading && !data ? (
              <TableSkeleton rows={6} columns={8} />
            ) : (
              <>
                <DataTable
                  ariaLabel="Recorded payments"
                  tableKey="payments"
                  data={data?.rows ?? []}
                  columns={columns}
                  stickyHeader
                  stickyFirstColumn
                  emptyTitle={hasFilters ? "No payments match these filters" : "No payments found"}
                  emptyAction={hasFilters ? <Button variant="secondary" onClick={clearFilters}>Clear filters</Button> : undefined}
                  toolbar={
                    <FilterBar active={hasFilters} onClear={clearFilters}>
                      <FilterSearch value={search} onChange={setSearch} placeholder="Search payments" ariaLabel="Search payments" />
                      <FilterDivider />
                      <StateStoreFilter stores={stores} state={storeState} storeId={storeId} onStateChange={setStoreState} onStoreChange={setStoreId} />
                      <FilterDivider />
                      <OptionalPeriodPicker
                        variant="pill"
                        month={month}
                        year={year}
                        from={dateFrom || undefined}
                        to={dateTo || undefined}
                        onChange={({ year: y, month: m, from, to }) => {
                          setYear(y);
                          setMonth(m);
                          setDateFrom(from ?? "");
                          setDateTo(to ?? "");
                        }}
                      />
                      <FilterDivider />
                      <FilterPanel
                        active={Boolean(method || state || bankAccountId || unreconciled)}
                        onClear={() => { setMethod(""); setState(""); setBankAccountId(""); setUnreconciled(false); }}
                      >
                        <Select value={method} onChange={(e) => setMethod(e.target.value)} className="h-10 w-auto text-sm" aria-label="Filter by payment method">
                          <option value="">All methods</option>
                          {Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </Select>
                        <Select value={state} onChange={(e) => setState(e.target.value)} className="h-10 w-auto text-sm" aria-label="Filter by payment state">
                          <option value="">All payment statuses</option>
                          <option value="RECORDED">Recorded</option>
                          <option value="APPROVED">Approved</option>
                          <option value="REVERSED">Reversed</option>
                          <option value="FAILED">Failed</option>
                        </Select>
                        <Select value={bankAccountId} onChange={(e) => setBankAccountId(e.target.value)} className="h-10 w-auto text-sm" aria-label="Filter by bank account">
                          <option value="">All bank accounts</option>
                          {accounts.map((a) => <option key={a.id} value={a.id}>{a.nickname} ••••{a.last4}</option>)}
                        </Select>
                        <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm text-muted-foreground">
                          <input type="checkbox" checked={unreconciled} onChange={(e) => setUnreconciled(e.target.checked)} className="size-5 shrink-0 rounded border-border bg-input shadow-neu-inset accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
                          Unmatched only
                        </label>
                      </FilterPanel>
                    </FilterBar>
                  }
                />
                {data && <Pagination page={data.page} pageCount={data.pageCount} total={data.total} onPage={setPage} />}
              </>
            )}
          </Card>
        </>
      )}

      <PaymentForm
        open={recordOpen}
        onClose={() => {
          setRecordOpen(false);
          setPaymentForBillId(null);
        }}
        onSaved={load}
        companyId={companyId}
        preselectedPayableId={paymentForBillId ?? undefined}
      />

      <BulkPaymentsModal
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        onSaved={load}
        companyId={companyId}
      />

      {action && <PaymentActionModal action={action} accounts={accounts} onClose={() => setAction(null)} onDone={load} />}
    </div>
  );
}

function PaymentActionModal({
  action,
  accounts,
  onClose,
  onDone,
}: {
  action: { type: "approve" | "reverse" | "cash" | "detail" | "edit" | "delete"; row: PaymentRow; };
  accounts: BankAccountOption[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { row, type } = action;
  const [note, setNote] = React.useState("");
  const [paymentDate, setPaymentDate] = React.useState(() => toDateInput(row.paymentDate));
  const [method, setMethod] = React.useState(row.method);
  const [bankAccountId, setBankAccountId] = React.useState(row.bankAccountId ?? "");
  const [checkNumber, setCheckNumber] = React.useState(row.checkNumber ?? "");
  const [reference, setReference] = React.useState(row.transactionRef ?? row.achReference ?? "");
  const [memo, setMemo] = React.useState(row.memo ?? "");
  const [allocationAmounts, setAllocationAmounts] = React.useState<Record<string, string>>(() =>
    Object.fromEntries(row.allocations.map((allocation) => [allocation.payableId, (allocation.amountCents / 100).toFixed(2)])),
  );
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (type === "edit") {
        if (!paymentDate) throw new Error("Choose a payment date");
        const allocations = row.allocations.length > 0
          ? row.allocations.map((allocation) => ({
              payableId: allocation.payableId,
              amountCents: parseAmountToCents(allocationAmounts[allocation.payableId]),
            }))
          : undefined;
        await api.patch(`/api/payments/${row.id}`, {
          paymentDate,
          method,
          ...(allocations ? {
            allocations,
            amountCents: allocations.reduce((sum, allocation) => sum + allocation.amountCents, 0),
          } : {}),
          bankAccountId: method === "CASH" ? null : (bankAccountId || null),
          checkNumber: method === "CHECK" ? (checkNumber || null) : null,
          achReference: method === "ACH" ? (reference || null) : null,
          transactionRef: reference || null,
          memo: memo || null,
        });
      }
      if (type === "approve") await api.post(`/api/payments/${row.id}/approve`, { note: note || undefined });
      if (type === "reverse") {
        if (note.trim().length < 3) throw new Error("A reversal reason is required");
        await api.post(`/api/payments/${row.id}/reverse`, { reason: note });
      }
      if (type === "delete") {
        if (note.trim().length < 3) throw new Error("A deletion reason is required");
        await api.del(`/api/payments/${row.id}`, { reason: note });
      }
      if (type === "cash") {
        if (note.trim().length < 5) throw new Error("Describe the cash evidence (at least 5 characters)");
        await api.post(`/api/payments/${row.id}/cash-verify`, { evidenceNote: note });
      }
      onDone();
      toast.success(
        type === "edit"
          ? "Payment updated"
          : type === "approve"
            ? "Payment approved"
            : type === "reverse"
              ? "Payment reversed"
              : type === "delete"
                ? "Payment deleted"
                : "Cash evidence verified",
      );
      onClose();
    } catch (err) {
      const msg = formatApiError(err);
      setError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  if (type === "edit") {
    return (
      <Modal
        open
        onClose={onClose}
        title={`Edit payment · ${row.reference}`}
        width="lg"
        footer={
          <>
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={submit} loading={busy} loadingLabel="Saving…">
              Save changes
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {error && <Alert tone="error">{error}</Alert>}
          <div className="rounded-lg bg-muted/40 px-3 py-2 text-sm tabular-nums">
            <span className="font-medium">{row.reference}</span> · current total {formatCents(row.amountCents)}
          </div>
          <div className="space-y-3 rounded-lg border border-border p-3">
            <div>
              <p className="text-sm font-medium">Amount and allocations</p>
              <p className="text-xs text-muted-foreground">Correct the applied amount before the payment is confirmed.</p>
            </div>
            {row.allocations.length > 0 ? row.allocations.map((allocation) => (
              <Field key={allocation.payableId} label={`${allocation.storeName} · ${allocation.description}`}>
                <Input
                  value={allocationAmounts[allocation.payableId] ?? ""}
                  onChange={(event) => setAllocationAmounts((current) => ({ ...current, [allocation.payableId]: event.target.value }))}
                  inputMode="decimal"
                  aria-label={`Amount for ${allocation.description}`}
                />
              </Field>
            )) : (
              <p className="text-xs text-muted-foreground">This payment has no linked expense allocation. The amount remains unchanged while you edit its details.</p>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Payment date">
              <DatePicker value={paymentDate} onChange={setPaymentDate} required />
            </Field>
            <Field label="Method">
              <Select value={method} onChange={(e) => setMethod(e.target.value)}>
                {Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Bank account" hint={method === "CASH" ? "Not used for cash" : "Optional"}>
              <Select value={bankAccountId} onChange={(e) => setBankAccountId(e.target.value)} disabled={method === "CASH"}>
                <option value="">None</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.nickname} ••••{a.last4}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className={method === "CHECK" ? "grid gap-3 sm:grid-cols-2" : undefined}>
            {method === "CHECK" && (
              <Field label="Check number">
                <Input value={checkNumber} onChange={(e) => setCheckNumber(e.target.value)} placeholder="1042" />
              </Field>
            )}
            <Field label="Reference / bank trace" hint="Optional">
              <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Bank trace or reference" />
            </Field>
          </div>
          <Field label="Memo" hint="Optional">
            <Textarea value={memo} onChange={(e) => setMemo(e.target.value)} className="min-h-[80px]" />
          </Field>
        </div>
      </Modal>
    );
  }

  if (type === "detail") {
    return (
      <Modal
        open
        onClose={onClose}
        title={`Payment ${row.reference}`}
        width="lg"
        footer={<Button variant="secondary" onClick={onClose}>Close</Button>}
      >
        <div className="space-y-3 text-sm">
          <div className="grid gap-2 sm:grid-cols-2">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Date</p>
              <p>{formatDate(row.paymentDate)}</p>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">Method</p>
              <p>{PAYMENT_METHOD_LABELS[row.method] ?? row.method}</p>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">Statement source</p>
              <p>{row.bankAccount ?? "-"}</p>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">Check / bank reference</p>
              <p>{row.checkNumber ?? row.transactionRef ?? row.achReference ?? "-"}</p>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">Recorded by</p>
              <p>{row.recordedBy ?? "-"}</p>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">State</p>
              <StateBadge state={row.state} approvalStatus={row.approvalStatus} />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3 rounded-lg border border-border bg-muted/20 p-3 shadow-neu-inset">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Recorded</p>
              <p className="mt-1 text-sm font-medium text-foreground tabular-nums">{formatCents(row.amountCents)}</p>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">Bank verified</p>
              <p className="mt-1 text-sm font-medium text-success tabular-nums">{formatCents(row.verifiedCents)}</p>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">Cash verified</p>
              <p className="mt-1 text-sm font-medium text-foreground tabular-nums">{formatCents(row.cashVerifiedCents)}</p>
            </div>
          </div>
          <div>
            <p className="mb-1 text-xs font-medium text-muted-foreground">Applied to expenses</p>
            <div className="overflow-hidden rounded-lg border border-border">
              <Table>
                <thead>
                  <tr>
                    <Th>Store</Th>
                    <Th>Expense</Th>
                    <Th>Category</Th>
                    <Th align="right">Amount</Th>
                  </tr>
                </thead>
                <tbody>
                  {row.allocations.map((a) => (
                    <tr key={a.payableId}>
                      <Td className="text-xs">{a.storeName}</Td>
                      <Td className="text-xs">
                        <Link href="/payables" className="text-primary hover:underline">{a.description}</Link>
                      </Td>
                      <Td className="text-xs text-muted-foreground">{a.category}</Td>
                      <Td align="right">{formatCents(a.amountCents)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          </div>
          {row.memo && (
            <div>
              <p className="text-xs font-medium text-muted-foreground">Memo</p>
              <p className="text-muted-foreground">{row.memo}</p>
            </div>
          )}
          {row.proofs.length > 0 && (
            <div>
              <p className="text-xs font-medium text-muted-foreground">Payment proof</p>
              <div className="mt-1 flex flex-wrap gap-2">
                {row.proofs.map((file) => (
                  <a key={file.id} download href={`/api/payments/proof/${encodeURIComponent(file.id)}`} className="text-primary underline" title={file.fileName}>
                    {file.fileName}
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      </Modal>
    );
  }

  const titles: Record<string, string> = {
    approve: "Approve payment",
    reverse: "Reverse payment",
    cash: "Confirm cash payment",
    delete: "Delete payment",
  };
  const warningHints: Record<string, string> = {
    reverse: "Reversing a payment reopens its expense and removes its bank match.",
    delete: "Only an unconfirmed payment can be deleted. Confirmed, reversed, or reconciled records stay in the audit trail.",
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={titles[type]}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant={type === "reverse" || type === "delete" ? "danger" : "primary"} onClick={submit} loading={busy}>
            {type === "delete" ? "Delete payment" : "Confirm"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <Alert tone="error">{error}</Alert>}
        {warningHints[type] && <Alert tone="warning">{warningHints[type]}</Alert>}
        <div className="rounded-lg bg-muted/40 px-3 py-2 text-sm">
          <span className="font-medium">{row.reference}</span> · {formatCents(row.amountCents)} · {PAYMENT_METHOD_LABELS[row.method] ?? row.method}
        </div>
        <Field label={type === "cash" ? "Evidence note" : type === "delete" ? "Deletion reason" : "Note / reason"}>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} className="min-h-[80px]" />
        </Field>
      </div>
    </Modal>
  );
}
