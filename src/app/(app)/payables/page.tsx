"use client";

import { FilterBar, FilterDivider, FilterPanel, FilterSearch } from "@/components/filter-panel";
import { StateStoreFilter, type StoreFilterOption } from "@/components/state-store-filter";
import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { Layers, Plus } from "lucide-react";
import { api, formatApiError, queryString } from "@/lib/client";
import { formatCents, parseAdjustmentToCents, parseAmountToCents } from "@/lib/money";
import { formatDate, toDateInput } from "@/lib/dates";
import { formatStoreAddress, verifyStoreAddressFields } from "@/lib/address";
import { PAYMENT_METHOD_LABELS, PERMISSIONS } from "@/lib/constants";
import { hasPermission } from "@/lib/auth/access";
import { useApp } from "@/components/providers";
import { SpreadsheetImportButton } from "@/components/imports/spreadsheet-import-button";
import { BillSchedulesPanel } from "@/components/bills/bill-schedules-panel";
import { OptionalPeriodPicker, PeriodPicker } from "@/components/period-picker";
import { PaymentForm } from "@/components/payment-form";
import { BulkPayablesModal } from "@/components/payables-bulk-modal";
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
  Money,
  PageHeader,
  Pagination,
  Select,
  StatCard,
  StatusBadge,
  TabNav,
  Table,
  Td,
  Textarea,
  Th,
  toast,
} from "@/components/ui";

interface PayableRow {
  id: string;
  storeName: string;
  category: string;
  categoryCode: string;
  vendor: string | null;
  employee: string | null;
  landlordCompany: string | null;
  landlordName: string | null;
  landlordInfo: string | null;
  landlordBankName: string | null;
  landlordBankAccount: string | null;
  landlordBankRouting: string | null;
  landlordBank: string | null;
  payeeName: string | null;
  payeeAccount: string | null;
  payeeOtherInfo: string | null;
  description: string;
  billingPeriod: string;
  dueDate: string;
  totalAmountCents: number;
  paidCents: number;
  verifiedCents: number;
  cashVerifiedCents: number;
  outstandingCents: number;
  hasAmount: boolean;
  status: string;
}

interface ListResponse {
  rows: PayableRow[];
  total: number;
  page: number;
  pageCount: number;
  totals: { total: number; paid: number; verified: number; outstanding: number; awaiting: number; };
}

interface StoreOption extends StoreFilterOption {
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  postalCode?: string | null;
}

interface Option {
  id: string;
  code?: string;
  name: string;
  state?: string | null;
}

const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "AWAITING_AMOUNT", label: "Waiting for amount" },
  { value: "UPCOMING", label: "Upcoming" },
  { value: "DUE", label: "Due" },
  { value: "OVERDUE", label: "Overdue" },
  { value: "PARTIALLY_PAID", label: "Partially paid" },
  { value: "MARKED_PAID", label: "Paid" },
  { value: "AWAITING_BANK_CLEARANCE", label: "Waiting for bank" },
  { value: "BANK_VERIFIED", label: "Confirmed in bank" },
  { value: "CASH_EVIDENCE_VERIFIED", label: "Cash confirmed" },
];

export default function PayablesPage() {
  return (
    <React.Suspense fallback={<LoadingBlock />}>
      <PayablesPageInner />
    </React.Suspense>
  );
}

function PayablesPageInner() {
  const { companyId, user, refreshKey } = useApp();
  const searchParams = useSearchParams();
  const [data, setData] = React.useState<ListResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  const [stores, setStores] = React.useState<StoreOption[]>([]);
  const [categories, setCategories] = React.useState<Option[]>([]);
  const [vendors, setVendors] = React.useState<Option[]>([]);
  const [employees, setEmployees] = React.useState<Option[]>([]);

  const [storeState, setStoreState] = React.useState("");
  const [storeId, setStoreId] = React.useState("");
  const [categoryId, setCategoryId] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [year, setYear] = React.useState<number | "">("");
  const [month, setMonth] = React.useState<number | "">("");
  const [dateFrom, setDateFrom] = React.useState("");
  const [dateTo, setDateTo] = React.useState("");
  const [page, setPage] = React.useState(1);

  const [createOpen, setCreateOpen] = React.useState(false);
  const [bulkOpen, setBulkOpen] = React.useState(false);
  const [detailTarget, setDetailTarget] = React.useState<{ id: string; mode?: "view" | "edit" } | null>(null);
  const [paymentFor, setPaymentFor] = React.useState<string | null>(null);
  const [activeTab, setActiveTab] = React.useState<string>("all");

  const canCreate = hasPermission(user, PERMISSIONS.PAYABLE_CREATE);
  const canEdit = hasPermission(user, PERMISSIONS.PAYABLE_EDIT);
  const canPay = hasPermission(user, PERMISSIONS.PAYMENT_CREATE);
  const canViewSchedules = hasPermission(user, PERMISSIONS.RECURRING_VIEW);

  const coreCategoryMap = React.useMemo(() => {
    const map = new Map<string, Option>();
    for (const c of categories) {
      if (c.code) map.set(c.code, c);
    }
    return map;
  }, [categories]);

  React.useEffect(() => {
    const tab = searchParams.get("tab");
    const catCode = searchParams.get("category")?.toUpperCase();
    const cat = searchParams.get("categoryId");
    const st = searchParams.get("status");
    const ss = searchParams.get("storeState");
    const sid = searchParams.get("storeId");
    const fromParam = searchParams.get("from");
    const toParam = searchParams.get("to");
    const y = Number(searchParams.get("year"));
    const m = Number(searchParams.get("month"));

    if (tab === "schedules") {
      setActiveTab("schedules");
    } else if (catCode) {
      setActiveTab("all");
      const matched = coreCategoryMap.get(catCode);
      if (matched) setCategoryId(matched.id);
    } else if (cat) {
      setActiveTab("all");
      setCategoryId(cat);
    } else {
      setActiveTab("all");
      setCategoryId("");
    }
    setStatus(st ?? "");
    setStoreState(ss ?? "");
    setStoreId(sid ?? "");
    if (fromParam || toParam) {
      setDateFrom(fromParam ?? "");
      setDateTo(toParam ?? "");
      setYear("");
      setMonth("");
    } else {
      setDateFrom("");
      setDateTo("");
      setYear(Number.isInteger(y) && y >= 2000 && y <= 2100 ? y : "");
      setMonth(Number.isInteger(m) && m >= 1 && m <= 12 ? m : "");
    }
  }, [searchParams, coreCategoryMap]);

  React.useEffect(() => {
    if (!companyId) return;
    Promise.all([
      api.get<StoreOption[]>(`/api/stores${queryString({ companyId })}`),
      api.get<Option[]>("/api/categories"),
      api.get<Option[]>(`/api/vendors${queryString({ companyId })}`),
      api.get<{ id: string; name: string; }[]>(`/api/employees${queryString({ companyId })}`),
    ])
      .then(([s, c, v, e]) => {
        setStores(s);
        setCategories(c);
        setVendors(v);
        setEmployees(e.map((row) => ({ id: row.id, name: row.name })));
      })
      .catch(() => undefined);
  }, [companyId]);

  const urlCategoryCode = searchParams.get("category")?.toUpperCase() ?? "";
  const effectiveCategoryId = categoryId || (urlCategoryCode ? coreCategoryMap.get(urlCategoryCode)?.id ?? "" : "");

  const load = React.useCallback(async () => {
    if (!companyId) return;
    if (urlCategoryCode && categories.length === 0) return;
    setLoading(true);
    try {
      const q = queryString({
        companyId,
        storeState,
        storeId,
        categoryId: effectiveCategoryId,
        status,
        search,
        year: year || undefined,
        month: month || undefined,
        from: dateFrom || undefined,
        to: dateTo || undefined,
        page,
        pageSize: 50,
      });
      const res = await api.get<ListResponse>(`/api/payables${q}`);
      setData(res);
      if (page > Math.max(1, res.pageCount)) {
        setPage(Math.max(1, res.pageCount));
      }
      setError(null);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [companyId, urlCategoryCode, categories.length, storeState, storeId, effectiveCategoryId, status, search, year, month, dateFrom, dateTo, page]);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    if (refreshKey > 0) void load();
  }, [refreshKey, load]);

  React.useEffect(() => {
    setPage(1);
  }, [storeState, storeId, effectiveCategoryId, status, search, year, month, dateFrom, dateTo]);

  const resolvedTabKey = React.useMemo(() => {
    if (activeTab === "schedules" && canViewSchedules) return "schedules";
    if (!effectiveCategoryId) return "all";
    for (const code of ["RENT", "ELECTRICITY", "INTERNET", "SALARIES"] as const) {
      if (coreCategoryMap.get(code)?.id === effectiveCategoryId) return code;
    }
    return "all";
  }, [activeTab, canViewSchedules, effectiveCategoryId, coreCategoryMap]);

  const billTabs = React.useMemo(() => {
    const items: { key: string; label: string }[] = [];
    for (const [code, label] of [
      ["RENT", "Rent"],
      ["ELECTRICITY", "Electricity"],
      ["INTERNET", "Internet"],
      ["SALARIES", "Salaries"],
    ] as const) {
      if (coreCategoryMap.has(code)) items.push({ key: code, label });
    }
    items.push({ key: "all", label: "All bills" });
    if (canViewSchedules) items.push({ key: "schedules", label: "Schedules" });
    return items;
  }, [coreCategoryMap, canViewSchedules]);

  if (!companyId) return <LoadingBlock />;

  const pageTitle =
    resolvedTabKey === "RENT"
      ? "Rent"
      : resolvedTabKey === "ELECTRICITY"
        ? "Electricity"
        : resolvedTabKey === "INTERNET"
          ? "Internet"
          : resolvedTabKey === "SALARIES"
            ? "Salaries"
            : "Bills";

  const hasFilters = Boolean(search || storeState || storeId || effectiveCategoryId || status || month || dateFrom);
  const clearFilters = () => {
    setSearch("");
    setStoreState("");
    setStoreId("");
    setCategoryId("");
    setStatus("");
    setYear("");
    setMonth("");
    setDateFrom("");
    setDateTo("");
  };

  const selectTab = (key: string) => {
    if (key === "schedules") {
      setActiveTab("schedules");
      window.history.replaceState(null, "", "/payables?tab=schedules");
      return;
    }
    setActiveTab("all");
    if (key === "all") {
      setCategoryId("");
      window.history.replaceState(null, "", "/payables");
      return;
    }
    const cat = coreCategoryMap.get(key);
    if (cat) {
      setCategoryId(cat.id);
      window.history.replaceState(null, "", `/payables?category=${encodeURIComponent(key)}`);
    }
  };

  const storeCol: ColumnDef<PayableRow, unknown> = {
    accessorKey: "storeName",
    header: "Store",
    cell: ({ row }) => (
      <button
        type="button"
        onClick={() => setDetailTarget({ id: row.original.id })}
        className="block text-left focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`View bill for ${row.original.storeName}`}
      >
        <span className="block whitespace-nowrap text-xs font-medium text-foreground hover:underline">
          {row.original.storeName}
        </span>
      </button>
    ),
  };

  const periodAndMoneyCols: ColumnDef<PayableRow, unknown>[] = [
    {
      accessorKey: "billingPeriod",
      header: "Period",
      cell: ({ row }) => <span className="whitespace-nowrap text-xs text-muted-foreground">{row.original.billingPeriod}</span>,
    },
    {
      accessorKey: "dueDate",
      header: "Due",
      cell: ({ row }) => <span className="whitespace-nowrap text-xs text-muted-foreground">{formatDate(row.original.dueDate)}</span>,
    },
    {
      accessorKey: "totalAmountCents",
      header: "Total",
      meta: { align: "right" },
      cell: ({ row }) => (row.original.hasAmount ? formatCents(row.original.totalAmountCents) : <span className="text-xs text-muted-foreground">No amount</span>),
    },
    {
      accessorKey: "paidCents",
      header: "Paid",
      meta: { align: "right" },
      cell: ({ row }) => formatCents(row.original.paidCents),
    },
    {
      accessorKey: "outstandingCents",
      header: "Remaining",
      meta: { align: "right" },
      cell: ({ row }) => formatCents(row.original.outstandingCents),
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
      cell: ({ row }) => (
        <div className="flex justify-end gap-1">
          {canPay && row.original.hasAmount && row.original.outstandingCents > 0 && row.original.status !== "CANCELLED" && (
            <Button
              size="sm"
              onClick={() => setPaymentFor(row.original.id)}
            >
              Record payment
            </Button>
          )}
          {canEdit && row.original.verifiedCents === 0 && row.original.status !== "CANCELLED" && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setDetailTarget({ id: row.original.id, mode: "edit" })}
            >
              Edit
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setDetailTarget({ id: row.original.id, mode: "view" })}>
            View
          </Button>
        </div>
      ),
    },
  ];

  const columns: ColumnDef<PayableRow, unknown>[] =
    resolvedTabKey === "RENT"
      ? [
          storeCol,
          {
            id: "landlordCompany",
            accessorFn: (r) => r.landlordCompany ?? r.vendor ?? "",
            header: "Landlord",
            cell: ({ row }) => (
              <span
                title={row.original.landlordCompany ?? row.original.vendor ?? undefined}
                className="block max-w-[240px] whitespace-normal break-words text-xs font-medium text-foreground"
              >
                {row.original.landlordCompany ?? row.original.vendor ?? "-"}
              </span>
            ),
          },
          {
            id: "landlordName",
            accessorFn: (r) => r.landlordName ?? "",
            header: "Landlord contact",
            cell: ({ row }) => (
              <span
                title={row.original.landlordName ?? undefined}
                className="block max-w-[240px] whitespace-normal break-words text-xs text-muted-foreground"
              >
                {row.original.landlordName ?? "-"}
              </span>
            ),
          },
          {
            id: "landlordBankName",
            accessorFn: (r) => r.landlordBankName ?? "",
            header: "Landlord bank",
            cell: ({ row }) => (
              <span className="whitespace-nowrap text-xs text-foreground">
                {row.original.landlordBankName ?? "-"}
              </span>
            ),
          },
          {
            id: "landlordBankAccount",
            accessorFn: (r) => r.landlordBankAccount ?? "",
            header: "Landlord bank account",
            cell: ({ row }) => (
              <span className="whitespace-nowrap text-xs text-foreground tabular-nums">
                {row.original.landlordBankAccount ?? "-"}
              </span>
            ),
          },
          {
            id: "landlordBankRouting",
            accessorFn: (r) => r.landlordBankRouting ?? "",
            header: "Routing",
            cell: ({ row }) => (
              <span className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                {row.original.landlordBankRouting ?? "-"}
              </span>
            ),
          },
          {
            id: "landlordOtherInfo",
            accessorFn: (r) => r.payeeOtherInfo ?? r.description ?? "",
            header: "Other info",
            cell: ({ row }) => (
              <span
                title={row.original.payeeOtherInfo ?? undefined}
                className="block max-w-[220px] whitespace-normal break-words text-xs text-muted-foreground"
              >
                {row.original.payeeOtherInfo ?? "-"}
              </span>
            ),
          },
          ...periodAndMoneyCols,
        ]
      : resolvedTabKey === "ELECTRICITY" || resolvedTabKey === "INTERNET"
        ? [
            storeCol,
            {
              id: "provider",
              accessorFn: (r) => r.payeeName ?? r.vendor ?? "",
              header: "Provider",
              cell: ({ row }) => (
                <span
                  title={row.original.payeeName ?? row.original.vendor ?? undefined}
                  className="block max-w-[220px] whitespace-normal break-words text-xs font-medium text-foreground"
                >
                  {row.original.payeeName ?? row.original.vendor ?? "-"}
                </span>
              ),
            },
            {
              id: "accountNumber",
              accessorFn: (r) => r.payeeAccount ?? "",
              header: "Account #",
              cell: ({ row }) => (
                <span className="whitespace-nowrap text-xs text-foreground tabular-nums">
                  {row.original.payeeAccount ?? "-"}
                </span>
              ),
            },
            {
              id: "otherInfo",
              accessorFn: (r) => r.payeeOtherInfo ?? r.description ?? "",
              header: "Login / Info",
              cell: ({ row }) => (
                <span
                  title={row.original.payeeOtherInfo ?? undefined}
                  className="block max-w-[220px] whitespace-normal break-words text-xs text-muted-foreground"
                >
                  {row.original.payeeOtherInfo ?? "-"}
                </span>
              ),
            },
            ...periodAndMoneyCols,
          ]
        : [
            storeCol,
            {
              accessorKey: "category",
              header: "Category",
              cell: ({ row }) => (
                <span className="whitespace-nowrap text-xs font-medium text-foreground">{row.original.category}</span>
              ),
            },
            {
              id: "payeeName",
              accessorFn: (r) => r.payeeName ?? r.vendor ?? r.employee ?? "",
              header: "Landlord / Payee",
              cell: ({ row }) => (
                <div
                  className="min-w-[160px] max-w-[240px] whitespace-normal break-words"
                  title={[row.original.payeeName, row.original.landlordName].filter(Boolean).join(" · ")}
                >
                  <p className="text-xs font-medium text-foreground">
                    {row.original.payeeName ?? row.original.vendor ?? row.original.employee ?? "-"}
                  </p>
                  {row.original.categoryCode === "RENT" && row.original.landlordCompany && row.original.landlordName && (
                    <p className="text-xs text-muted-foreground">{row.original.landlordName}</p>
                  )}
                </div>
              ),
            },
            {
              id: "payeeAccount",
              accessorFn: (r) => r.payeeAccount ?? "",
              header: "Bank / Account",
              cell: ({ row }) => (
                <span
                  title={row.original.payeeAccount ?? undefined}
                  className="block max-w-[220px] whitespace-normal break-words text-xs text-foreground tabular-nums"
                >
                  {row.original.payeeAccount ?? "-"}
                </span>
              ),
            },
            {
              id: "otherInfo",
              accessorFn: (r) => r.payeeOtherInfo ?? "",
              header: "Other info",
              cell: ({ row }) => (
                <span
                  title={row.original.payeeOtherInfo ?? undefined}
                  className="block max-w-[220px] whitespace-normal break-words text-xs text-muted-foreground"
                >
                  {row.original.payeeOtherInfo ?? "-"}
                </span>
              ),
            },
            ...periodAndMoneyCols,
          ];

  return (
    <div>
      <PageHeader
        title={pageTitle}
        actions={
          canCreate && resolvedTabKey !== "schedules" ? (
            <div className="flex flex-wrap items-center gap-2">
              <SpreadsheetImportButton entity="payables" companyId={companyId} onDone={load} />
              <Button variant="secondary" onClick={() => setBulkOpen(true)}>
                <Layers className="h-4 w-4" strokeWidth={1.5} /> Add in bulk
              </Button>
              <Button onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" strokeWidth={1.5} /> New bill
              </Button>
            </div>
          ) : undefined
        }
      />

      <div className="mb-5">
        <TabNav tabs={billTabs} active={resolvedTabKey} onChange={selectTab} />
      </div>

      {resolvedTabKey === "schedules" && canViewSchedules ? (
        <BillSchedulesPanel onGenerated={load} />
      ) : (
        <>
          {error && (
            <Alert tone="error" className="mb-4">
              {error}
            </Alert>
          )}

          {data && (
            <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-5">
              <StatCard label="Total bills" value={<Money cents={data.totals.total} />} />
              <StatCard label="Recorded paid" value={<Money cents={data.totals.paid} />} />
              <StatCard label="Confirmed in bank" value={<Money cents={data.totals.verified} />} tone="success" />
              <StatCard label="Waiting for bank" value={<Money cents={data.totals.awaiting} />} tone="warning" />
              <StatCard label="Remaining" value={<Money cents={data.totals.outstanding} />} />
            </div>
          )}

      <Card className="overflow-hidden">
        {loading && !data ? (
          <LoadingBlock />
        ) : (
          <>
            <DataTable
              ariaLabel="Bills"
              data={data?.rows ?? []}
              columns={columns}
              stickyHeader
              emptyTitle={hasFilters ? "No bills match these filters" : "No bills yet"}
              emptyAction={
                hasFilters ? (
                  <Button variant="secondary" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : canCreate ? (
                  <Button onClick={() => setCreateOpen(true)}>New bill</Button>
                ) : undefined
              }
              toolbar={
                <FilterBar active={hasFilters} onClear={clearFilters}>
                  <FilterSearch
                    value={search}
                    onChange={setSearch}
                    placeholder="Search bills"
                    ariaLabel="Search bills"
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
                    active={Boolean(categoryId || status)}
                    onClear={() => {
                      setCategoryId("");
                      setStatus("");
                    }}
                  >
                    <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="h-10 w-auto text-sm" aria-label="Filter by category">
                      <option value="">All categories</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </Select>
                    <Select value={status} onChange={(e) => setStatus(e.target.value)} className="h-10 w-auto text-sm" aria-label="Filter by status">
                      {STATUS_OPTIONS.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </Select>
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

      <CreatePayableModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onSaved={load}
        companyId={companyId}
        stores={stores}
        categories={categories}
        vendors={vendors}
        employees={employees}
        defaultCategoryId={effectiveCategoryId}
      />

      <BulkPayablesModal
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        onSaved={load}
        companyId={companyId}
        stores={stores}
        categories={categories}
        defaultCategoryId={effectiveCategoryId}
      />

      {detailTarget && (
        <PayableDetailModal
          payableId={detailTarget.id}
          initialMode={detailTarget.mode}
          onClose={() => setDetailTarget(null)}
          onChanged={load}
          onRecordPayment={(id) => {
            setDetailTarget(null);
            setPaymentFor(id);
          }}
        />
      )}

      <PaymentForm
        open={Boolean(paymentFor)}
        onClose={() => setPaymentFor(null)}
        onSaved={load}
        companyId={companyId}
        preselectedPayableId={paymentFor ?? undefined}
      />
    </div>
  );
}

function CreatePayableModal({
  open,
  onClose,
  onSaved,
  companyId,
  stores,
  categories,
  vendors,
  employees,
  defaultCategoryId,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  companyId: string;
  stores: StoreOption[];
  categories: Option[];
  vendors: Option[];
  employees: Option[];
  defaultCategoryId?: string;
}) {
  const now = React.useMemo(() => new Date(), []);
  const [form, setForm] = React.useState({
    storeId: "",
    categoryId: defaultCategoryId ?? "",
    vendorId: "",
    employeeId: "",
    billingYear: now.getFullYear(),
    billingMonth: now.getMonth() + 1,
    dueDate: toDateInput(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 30)),
    description: "",
    amount: "",
    invoiceNumber: "",
    notes: "",
  });
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!open || !companyId) return;
    setForm((current) => ({ ...current, categoryId: defaultCategoryId ?? "" }));
    api.get<{ defaultDueDays: number }>(`/api/settings/defaults${queryString({ companyId })}`)
      .then(({ defaultDueDays }) => setForm((current) => ({
        ...current,
        dueDate: toDateInput(new Date(now.getFullYear(), now.getMonth(), now.getDate() + defaultDueDays)),
      })))
      .catch(() => undefined);
  }, [open, companyId, now, defaultCategoryId]);
  const update = (key: keyof typeof form, value: string | number) => setForm((f) => ({ ...f, [key]: value }));

  const selectedStore = stores.find((s) => s.id === form.storeId);
  const selectedAddressCheck = selectedStore ? verifyStoreAddressFields(selectedStore) : null;
  const selectedFormattedAddress = selectedStore ? formatStoreAddress(selectedStore) : "";

  const submit = async () => {
    setError(null);
    if (!form.storeId || !form.description || !form.dueDate) {
      setError("Store, description and due date are required.");
      return;
    }
    let amountCents: number | null = null;
    if (form.amount.trim()) {
      try {
        amountCents = parseAmountToCents(form.amount);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Invalid amount");
        return;
      }
    }
    setLoading(true);
    try {
      const created = await api.post<{ addressVerification?: { verified: boolean; issues: string[] } }>("/api/payables", {
        companyId,
        storeId: form.storeId,
        categoryId: form.categoryId || "AUTO",
        vendorId: form.vendorId || null,
        employeeId: form.employeeId || null,
        billingYear: form.billingYear,
        billingMonth: form.billingMonth,
        dueDate: form.dueDate,
        description: form.description,
        amountCents,
        invoiceNumber: form.invoiceNumber || null,
        notes: form.notes || null,
        source: "MANUAL",
      });
      onSaved();
      if (created.addressVerification && !created.addressVerification.verified) {
        toast.warning(`Bill added · store address needs review: missing ${created.addressVerification.issues.join(", ")}`);
      } else {
        toast.success("Bill added");
      }
      onClose();
    } catch (err) {
      const msg = formatApiError(err);
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New bill"
      width="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button onClick={submit} loading={loading}>
            Create payable
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <Alert tone="error">{error}</Alert>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label="Store"
            hint={
              selectedStore && selectedAddressCheck
                ? selectedAddressCheck.verified
                  ? `Verified address: ${selectedFormattedAddress}`
                  : `Address needs review: missing ${selectedAddressCheck.issues.join(", ")}`
                : undefined
            }
          >
            <Select value={form.storeId} onChange={(e) => update("storeId", e.target.value)}>
              <option value="">Select store…</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Category" hint="Leave blank to classify automatically">
            <Select value={form.categoryId} onChange={(e) => update("categoryId", e.target.value)}>
              <option value="">Auto-classify from description</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Vendor">
            <Select value={form.vendorId} onChange={(e) => update("vendorId", e.target.value)}>
              <option value="">None</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Employee">
            <Select value={form.employeeId} onChange={(e) => update("employeeId", e.target.value)}>
              <option value="">None</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Billing period">
            <PeriodPicker
              year={form.billingYear}
              month={form.billingMonth}
              allowRange={false}
              onChange={({ year: y, month: m }) => {
                update("billingYear", y);
                update("billingMonth", m);
              }}
              compact
            />
          </Field>
          <Field label="Due date">
            <DatePicker value={form.dueDate} onChange={(val) => update("dueDate", val)} required />
          </Field>
          <Field label="Amount" hint="Optional · open amount if blank">
            <Input value={form.amount} onChange={(e) => update("amount", e.target.value)} placeholder="0.00" inputMode="decimal" />
          </Field>
          <Field label="Invoice number" hint="Optional">
            <Input value={form.invoiceNumber} onChange={(e) => update("invoiceNumber", e.target.value)} />
          </Field>
        </div>
        <Field label="Description">
          <Input value={form.description} onChange={(e) => update("description", e.target.value)} placeholder="e.g. November rent - Store 010" />
        </Field>
        <Field label="Notes" hint="Optional">
          <Textarea value={form.notes} onChange={(e) => update("notes", e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function PayableDetailModal({
  payableId,
  initialMode = "view",
  onClose,
  onChanged,
  onRecordPayment,
}: {
  payableId: string;
  initialMode?: "view" | "edit";
  onClose: () => void;
  onChanged: () => void;
  onRecordPayment: (id: string) => void;
}) {
  const { user, refreshKey } = useApp();
  const [detail, setDetail] = React.useState<Record<string, unknown> | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [mode, setMode] = React.useState<"view" | "amount" | "adjust" | "cancel" | "edit">(initialMode);
  const [amount, setAmount] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [edit, setEdit] = React.useState({ description: "", billingYear: 0, billingMonth: 0, dueDate: "", invoiceNumber: "", amount: "", notes: "" });
  const [formError, setFormError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    try {
      const row = await api.get<Record<string, unknown>>(`/api/payables/${payableId}`);
      setDetail(row);
      setEdit({
        description: String(row.description ?? ""),
        billingYear: Number(row.billingYear),
        billingMonth: Number(row.billingMonth),
        dueDate: toDateInput(row.dueDate as string),
        invoiceNumber: String(row.invoiceNumber ?? ""),
        amount: row.totalAmountCents ? (Number(row.totalAmountCents) / 100).toFixed(2) : "",
        notes: String(row.notes ?? ""),
      });
      setError(null);
    } catch (err) {
      setError(formatApiError(err));
    }
  }, [payableId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    if (refreshKey > 0) void load();
  }, [refreshKey, load]);

  const after = async () => {
    await load();
    onChanged();
    setMode("view");
  };

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setFormError(null);
    try {
      await fn();
      await after();
      toast.success("Bill updated");
    } catch (err) {
      const msg = formatApiError(err);
      setFormError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  if (error && !detail) {
    return (
      <Modal open onClose={onClose} title="Bill" footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
        <Alert tone="error">{error}</Alert>
      </Modal>
    );
  }
  if (!detail) {
    return (
      <Modal open onClose={onClose} title="Bill" footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
        <LoadingBlock />
      </Modal>
    );
  }

  const row = detail as {
    id: string;
    description: string;
    status: string;
    obligationStatus: string;
    paymentStatus: string;
    bankStatus: string;
    billingYear: number;
    billingMonth: number;
    hasAmount: boolean;
    totalAmountCents: number;
    paidCents: number;
    verifiedCents: number;
    cashVerifiedCents: number;
    outstandingCents: number;
    awaitingClearanceCents: number;
    dueDate: string;
    invoiceNumber: string | null;
    notes: string | null;
    source: string;
    store: { code: string; name: string; };
    category: { code?: string; name: string; };
    vendor: { name: string; } | null;
    employee: { name: string; } | null;
    storeDetails?: {
      landlordCompany: string | null;
      landlordName: string | null;
      landlordInfo: string | null;
      landlordBankName: string | null;
      landlordBankAccount: string | null;
      landlordBankRouting: string | null;
      landlordBank: string | null;
      electricityProvider: string | null;
      electricityAccount: string | null;
      electricityLogin: string | null;
      internetProvider: string | null;
      internetAccount: string | null;
      internetUsername: string | null;
      securityProvider: string | null;
      securityAccount: string | null;
      operatingBankName: string | null;
      operatingBankAccount: string | null;
      operatingBankRouting: string | null;
    } | null;
    adjustments: { id: string; amountCents: number; reason: string; createdAt: string; }[];
    allocations: { id: string; amountCents: number; payment: { id: string; reference: string; paymentDate: string; method: string; state: string; verifiedCents: number; }; }[];
  };

  const detailPayee =
    row.category.code === "RENT"
      ? row.storeDetails?.landlordCompany ?? row.storeDetails?.landlordName ?? row.vendor?.name ?? "-"
      : row.category.code === "ELECTRICITY"
        ? row.storeDetails?.electricityProvider ?? row.vendor?.name ?? "-"
        : row.category.code === "INTERNET"
          ? row.storeDetails?.internetProvider ?? row.vendor?.name ?? "-"
          : row.category.code === "ALARM"
            ? row.storeDetails?.securityProvider ?? row.vendor?.name ?? "-"
            : row.category.code === "SALARIES"
              ? row.employee?.name ?? row.vendor?.name ?? "-"
              : row.vendor?.name ?? row.employee?.name ?? "-";

  return (
    <Modal
      open
      onClose={onClose}
      title={`${row.store.name} · ${row.category.name}`}
      width="xl"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <StatusBadge status={row.status} />
          <div className="flex flex-wrap gap-2">
            {hasPermission(user, PERMISSIONS.PAYMENT_CREATE) && row.hasAmount && row.outstandingCents > 0 && (
              <Button size="sm" onClick={() => onRecordPayment(row.id)}>
                Record payment
              </Button>
            )}
            {hasPermission(user, PERMISSIONS.PAYABLE_EDIT) && !row.hasAmount && (
              <Button size="sm" variant="secondary" onClick={() => setMode("amount")}>
                Set amount
              </Button>
            )}
            {hasPermission(user, PERMISSIONS.PAYABLE_EDIT) && (
              <>
                <Button size="sm" variant="secondary" onClick={() => setMode("edit")}>
                  Edit
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setMode("adjust")}>
                  Adjust
                </Button>
              </>
            )}
            {hasPermission(user, PERMISSIONS.PAYABLE_CANCEL) && row.obligationStatus !== "CANCELLED" && (
              <Button size="sm" variant="danger" onClick={() => setMode("cancel")}>
                Cancel
              </Button>
            )}
            <Button size="sm" variant="secondary" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {formError && <Alert tone="error">{formError}</Alert>}
        <div>
          <p className="text-xs font-medium text-muted-foreground">Description</p>
          <p className="text-sm text-foreground">{row.description}</p>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-border p-3">
            <p className="text-xs font-medium text-muted-foreground">Total</p>
            <p className="mt-1 text-sm font-medium text-foreground tabular-nums">{row.hasAmount ? formatCents(row.totalAmountCents) : "Waiting for amount"}</p>
          </div>
          <div className="rounded-lg border border-border p-3">
            <p className="text-xs font-medium text-muted-foreground">Recorded paid</p>
            <p className="mt-1 text-sm font-medium text-foreground tabular-nums">{formatCents(row.paidCents)}</p>
          </div>
          <div className="rounded-lg border border-border p-3">
            <p className="text-xs font-medium text-muted-foreground">Confirmed in bank</p>
            <p className="mt-1 text-sm font-medium text-success tabular-nums">{formatCents(row.verifiedCents)}</p>
            <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">Cash {formatCents(row.cashVerifiedCents)}</p>
          </div>
          <div className="rounded-lg border border-border p-3">
            <p className="text-xs font-medium text-muted-foreground">Remaining</p>
            <p className="mt-1 text-sm font-medium text-foreground tabular-nums">{formatCents(row.outstandingCents)}</p>
            <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">Waiting {formatCents(row.awaitingClearanceCents)}</p>
          </div>
        </div>

        <div className="grid gap-3 text-sm sm:grid-cols-3">
          <div>
            <p className="text-xs font-medium text-muted-foreground">Store</p>
            <p className="text-foreground">{row.store.name}</p>
          </div>
          <div>
            <p className="text-xs font-medium text-muted-foreground">Payee</p>
            <p className="text-foreground">{detailPayee}</p>
          </div>
          <div>
            <p className="text-xs font-medium text-muted-foreground">Due date</p>
            <p className="text-foreground">{formatDate(row.dueDate)}</p>
          </div>
          {row.category.code === "RENT" && row.storeDetails && (
            <>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Landlord</p>
                <p className="text-foreground">{row.storeDetails.landlordCompany ?? "-"}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Landlord contact</p>
                <p className="text-foreground">{row.storeDetails.landlordName ?? "-"}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Landlord bank</p>
                <p className="text-foreground">{row.storeDetails.landlordBankName ?? "-"}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Landlord bank account</p>
                <p className="text-foreground tabular-nums">{row.storeDetails.landlordBankAccount ?? "-"}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Landlord routing</p>
                <p className="text-foreground tabular-nums">{row.storeDetails.landlordBankRouting ?? "-"}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Other info</p>
                <p className="text-foreground">{row.storeDetails.landlordInfo ?? "-"}</p>
              </div>
            </>
          )}
          {row.category.code === "ELECTRICITY" && row.storeDetails && (
            <>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Electricity provider</p>
                <p className="text-foreground">{row.storeDetails.electricityProvider ?? "-"}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Account number</p>
                <p className="text-foreground tabular-nums">{row.storeDetails.electricityAccount ?? "-"}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Portal login</p>
                <p className="text-foreground">{row.storeDetails.electricityLogin ?? "-"}</p>
              </div>
            </>
          )}
          {row.category.code === "INTERNET" && row.storeDetails && (
            <>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Internet provider</p>
                <p className="text-foreground">{row.storeDetails.internetProvider ?? "-"}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Account number</p>
                <p className="text-foreground tabular-nums">{row.storeDetails.internetAccount ?? "-"}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Username</p>
                <p className="text-foreground">{row.storeDetails.internetUsername ?? "-"}</p>
              </div>
            </>
          )}
          <div>
            <p className="text-xs font-medium text-muted-foreground">Invoice</p>
            <p className="text-foreground">{row.invoiceNumber ?? "-"}</p>
          </div>
          <div>
            <p className="text-xs font-medium text-muted-foreground">Added from</p>
            <p className="text-foreground">{row.source}</p>
          </div>
          <div>
            <p className="text-xs font-medium text-muted-foreground">Stages</p>
            <p className="text-xs text-muted-foreground">
              Bill {row.obligationStatus} · Payment {row.paymentStatus} · Bank {row.bankStatus}
            </p>
          </div>
        </div>

        {mode === "amount" && (
          <Card className="p-3">
            <p className="mb-2 text-xs font-medium text-muted-foreground">Set bill amount</p>
            <div className="flex items-end gap-2">
              <Field label="Amount" className="flex-1">
                <Input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" inputMode="decimal" />
              </Field>
              <Button
                loading={busy}
                onClick={() =>
                  run(async () => {
                    const cents = parseAmountToCents(amount);
                    await api.post(`/api/payables/${row.id}/amount`, { amountCents: cents });
                  })
                }
              >
                Save amount
              </Button>
            </div>
          </Card>
        )}

        {mode === "adjust" && (
          <Card className="p-3">
            <p className="mb-2 text-xs font-medium text-muted-foreground">Adjust the amount</p>
            <div className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]">
              <Field label="Amount" hint="+ to add, - to subtract">
                <Input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="-25.00" inputMode="decimal" />
              </Field>
              <Field label="Reason">
                <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Late fee correction" />
              </Field>
              <div className="flex items-end">
                <Button
                  loading={busy}
                  onClick={() =>
                    run(async () => {
                      const cents = parseAdjustmentToCents(amount);
                      if (!cents) throw new Error("Enter a non-zero adjustment");
                      if (reason.trim().length < 3) throw new Error("A reason is required");
                      await api.post(`/api/payables/${row.id}/adjustments`, { amountCents: cents, reason });
                    })
                  }
                >
                  Apply
                </Button>
              </div>
            </div>
          </Card>
        )}

        {mode === "cancel" && (
          <Card className="p-3">
            <p className="mb-2 text-xs font-medium text-muted-foreground">Cancel this bill</p>
            <div className="flex items-end gap-2">
              <Field label="Reason" className="flex-1">
                <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Duplicate / entered in error" />
              </Field>
              <Button
                variant="danger"
                loading={busy}
                onClick={() =>
                  run(async () => {
                    if (reason.trim().length < 3) throw new Error("A cancellation reason is required");
                    await api.post(`/api/payables/${row.id}/cancel`, { reason });
                  })
                }
              >
                Cancel bill
              </Button>
            </div>
          </Card>
        )}

        {mode === "edit" && (
          <Card className="p-3">
            <div className="grid gap-2 sm:grid-cols-2">
              <Field label="Description">
                <Input value={edit.description} onChange={(e) => setEdit((v) => ({ ...v, description: e.target.value }))} />
              </Field>
              <Field label="Due date">
                <DatePicker value={edit.dueDate} onChange={(val) => setEdit((v) => ({ ...v, dueDate: val }))} />
              </Field>
              <Field label="Billing period">
                <PeriodPicker
                  year={edit.billingYear}
                  month={edit.billingMonth}
                  allowRange={false}
                  compact
                  onChange={({ year, month }) => setEdit((v) => ({ ...v, billingYear: year, billingMonth: month }))}
                />
              </Field>
              <Field label="Invoice number">
                <Input value={edit.invoiceNumber} onChange={(e) => setEdit((v) => ({ ...v, invoiceNumber: e.target.value }))} />
              </Field>
              <Field label="Amount">
                <Input value={edit.amount} onChange={(e) => setEdit((v) => ({ ...v, amount: e.target.value }))} inputMode="decimal" />
              </Field>
              <Field label="Reason for change" className="sm:col-span-2">
                <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason for update" />
              </Field>
            </div>
            <div className="mt-2 flex justify-end">
              <Button
                loading={busy}
                onClick={() =>
                  run(async () => {
                    if (reason.trim().length < 3) throw new Error("A reason is required for edits");
                    const payload: Record<string, unknown> = {
                      description: edit.description,
                      billingYear: edit.billingYear,
                      billingMonth: edit.billingMonth,
                      dueDate: edit.dueDate,
                      invoiceNumber: edit.invoiceNumber || null,
                      reason,
                    };
                    if (edit.amount.trim()) payload.amountCents = parseAmountToCents(edit.amount);
                    await api.patch(`/api/payables/${row.id}`, payload);
                  })
                }
              >
                Save changes
              </Button>
            </div>
          </Card>
        )}

        <div className="grid gap-4 lg:grid-cols-2">
          <div>
            <p className="mb-2 text-xs font-medium text-muted-foreground">Payment history</p>
            <div className="overflow-hidden rounded-lg border border-border">
              {row.allocations.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">No payments recorded yet.</p>
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Reference</Th>
                      <Th>Date</Th>
                      <Th>Method</Th>
                      <Th align="right">Amount</Th>
                      <Th align="right">Verified</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {row.allocations.map((a) => (
                      <tr key={a.id}>
                        <Td>
                          <Link href={`/payments?focus=${a.payment.id}`} className="text-primary hover:underline">
                            {a.payment.reference}
                          </Link>
                        </Td>
                        <Td className="text-xs">{formatDate(a.payment.paymentDate)}</Td>
                        <Td className="text-xs">{PAYMENT_METHOD_LABELS[a.payment.method] ?? a.payment.method}</Td>
                        <Td align="right">{formatCents(a.amountCents)}</Td>
                        <Td align="right">{formatCents(a.payment.verifiedCents)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </div>
          </div>
          <div>
            <p className="mb-2 text-xs font-medium text-muted-foreground">Adjustments</p>
            <div className="rounded-lg border border-border">
              {row.adjustments.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">No adjustments.</p>
              ) : (
                <ul className="divide-y divide-border text-sm">
                  {row.adjustments.map((a) => (
                    <li key={a.id} className="flex items-center justify-between gap-2 px-3 py-2">
                      <span className="text-muted-foreground">{a.reason}</span>
                      <span className={a.amountCents < 0 ? "tabular-nums text-danger" : "tabular-nums text-primary"}>{formatCents(a.amountCents)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>

        {row.notes && (
          <div>
            <p className="mb-1 text-xs font-medium text-muted-foreground">Notes</p>
            <p className="text-sm text-muted-foreground">{row.notes}</p>
          </div>
        )}
      </div>
    </Modal>
  );
}
