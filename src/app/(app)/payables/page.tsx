"use client";

import { FilterBar, FilterDivider, FilterPanel, FilterSearch } from "@/components/filter-panel";
import { StateStoreFilter, type StoreFilterOption } from "@/components/state-store-filter";
import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { Plus } from "lucide-react";
import { api, formatApiError, queryString } from "@/lib/client";
import { formatCents, parseAdjustmentToCents, parseAmountToCents } from "@/lib/money";
import { formatDate, MONTH_NAMES, toDateInput } from "@/lib/dates";
import { formatStoreAddress, verifyStoreAddressFields } from "@/lib/address";
import { PAYMENT_METHOD_LABELS, PERMISSIONS } from "@/lib/constants";
import { statusStyle } from "@/lib/status";
import { hasCategoryPermission, hasPermission } from "@/lib/auth/access";
import { useApp } from "@/components/providers";
import { SpreadsheetImportButton } from "@/components/imports/spreadsheet-import-button";
import { BillSchedulesPanel } from "@/components/bills/bill-schedules-panel";
import { OptionalPeriodPicker, PeriodPicker } from "@/components/period-picker";
import { PaymentForm } from "@/components/payment-form";
import { InlineEdit } from "@/components/inline-edit";
import {
  Alert,
  Button,
  Card,
  DataTable,
  DatePicker,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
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
  TabNav,
  Table,
  TableSkeleton,
  Td,
  Th,
  Textarea,
  toast,
} from "@/components/ui";

interface PayableRow {
  id: string;
  storeId: string;
  storeName: string;
  categoryId: string;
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
  billingYear: number;
  billingMonth: number;
  dueDate: string;
  totalAmountCents: number;
  paidCents: number;
  verifiedCents: number;
  cashVerifiedCents: number;
  outstandingCents: number;
  hasAmount: boolean;
  source: string;
  obligationStatus: string;
  paymentCount: number;
  status: string;
  isDraft?: boolean;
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
  { value: "PAYMENT_REVERSED", label: "Payment reversed" },
  { value: "MARKED_PAID", label: "Paid" },
  { value: "AWAITING_BANK_CLEARANCE", label: "Waiting for bank" },
  { value: "BANK_VERIFIED", label: "Confirmed in bank" },
  { value: "CASH_EVIDENCE_VERIFIED", label: "Cash confirmed" },
];

const CORE_CATEGORY_CODES = new Set(["RENT", "ELECTRICITY", "INTERNET", "SALARIES"]);

function categoryTabKey(category: Option) {
  return category.code && CORE_CATEGORY_CODES.has(category.code) ? category.code : `category:${category.id}`;
}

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
  const [createCategoryOpen, setCreateCategoryOpen] = React.useState(false);
  const [detailTarget, setDetailTarget] = React.useState<{ id: string; mode?: "view" | "edit" } | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<{ id: string; label: string } | null>(null);
  const [paymentFor, setPaymentFor] = React.useState<string | null>(null);
  const [paymentForIds, setPaymentForIds] = React.useState<string[]>([]);
  const [selectedPayableIds, setSelectedPayableIds] = React.useState<string[]>([]);
  const [filtersReady, setFiltersReady] = React.useState(false);
  const [rentView, setRentView] = React.useState<"upcoming" | "all" | "unpaid" | "paid">("all");
  const generatedRentPeriods = React.useRef(new Set<string>());
  const [activeTab, setActiveTab] = React.useState<string>("all");

  const canDelete = hasPermission(user, PERMISSIONS.PAYABLE_DELETE);
  const canPay = hasPermission(user, PERMISSIONS.PAYMENT_CREATE);
  const canViewSchedules = hasPermission(user, PERMISSIONS.RECURRING_VIEW);
  const canManageCategories = hasPermission(user, PERMISSIONS.CATEGORY_MANAGE);

  const coreCategoryMap = React.useMemo(() => {
    const map = new Map<string, Option>();
    for (const c of categories) {
      if (c.code) map.set(c.code, c);
    }
    return map;
  }, [categories]);

  const urlCategoryCode = searchParams.get("category")?.toUpperCase() ?? "";
  const urlCategoryIdParam = searchParams.get("categoryId") ?? "";
  const allExpensesScope = searchParams.get("scope") === "all";
  const missingCategory = Boolean(urlCategoryCode && categories.length && !coreCategoryMap.has(urlCategoryCode));
  const resolvedDefaultCategoryId = React.useMemo(() => {
    for (const code of ["RENT", "ELECTRICITY", "INTERNET", "SALARIES"] as const) {
      const cat = coreCategoryMap.get(code);
      if (cat && hasCategoryPermission(user, code, "view")) return cat.id;
    }
    return categories.find((c) => hasCategoryPermission(user, c.code, "view"))?.id ?? categories[0]?.id ?? "";
  }, [coreCategoryMap, categories, user]);
  const urlBoundCategoryId = urlCategoryCode
    ? coreCategoryMap.get(urlCategoryCode)?.id ?? ""
    : urlCategoryIdParam || (allExpensesScope ? "" : resolvedDefaultCategoryId);
  const effectiveCategoryId = categoryId || urlBoundCategoryId;
  const syncedSearchRef = React.useRef<string | null>(null);
  const loadedCategoryRef = React.useRef<string>("");

  React.useEffect(() => {
    if (!categories.length) return;
    const rawSearch = searchParams.toString();
    const tab = searchParams.get("tab");
    const catCode = searchParams.get("category")?.toUpperCase();
    const cat = searchParams.get("categoryId");
    const monthly = ["RENT", "INTERNET", "ELECTRICITY"].includes(catCode ?? (cat || allExpensesScope ? "" : "RENT"));
    const st = searchParams.get("status") ?? ((!allExpensesScope && (!catCode || catCode === "RENT")) && !cat && !searchParams.has("all") && !searchParams.has("year") && !searchParams.has("from") ? "UPCOMING" : "");
    const q = searchParams.get("search");
    const ss = searchParams.get("storeState");
    const sid = searchParams.get("storeId");
    const pageParam = Number(searchParams.get("page"));
    const fromParam = searchParams.get("from");
    const toParam = searchParams.get("to");
    const y = Number(searchParams.get("year"));
    const m = Number(searchParams.get("month"));

    let nextCategoryId = "";
    if (tab === "schedules") {
      setActiveTab("schedules");
    } else if (catCode) {
      setActiveTab("all");
      nextCategoryId = coreCategoryMap.get(catCode)?.id ?? "";
      setCategoryId(nextCategoryId);
    } else if (cat) {
      setActiveTab("all");
      nextCategoryId = cat;
      setCategoryId(cat);
    } else if (allExpensesScope) {
      setActiveTab("all");
      setCategoryId("");
    } else {
      setActiveTab("all");
      nextCategoryId = resolvedDefaultCategoryId;
      setCategoryId(nextCategoryId);
    }
    if (loadedCategoryRef.current && loadedCategoryRef.current !== nextCategoryId) {
      setData(null);
    }
    setStatus(st ?? "");
    setRentView(st === "UPCOMING" ? "upcoming" : st === "PAID" ? "paid" : st === "UNPAID" ? "unpaid" : "all");
    setSearch(q ?? "");
    setStoreState(ss ?? "");
    setStoreId(sid ?? "");
    setPage(Number.isInteger(pageParam) && pageParam > 0 ? pageParam : 1);
    if (fromParam || toParam) {
      setDateFrom(fromParam ?? "");
      setDateTo(toParam ?? "");
      setYear("");
      setMonth("");
    } else {
      setDateFrom("");
      setDateTo("");
      const upcomingMonth = new Date();
      if (monthly && st === "UPCOMING" && !searchParams.has("all") && !searchParams.has("year") && !searchParams.has("month")) {
        upcomingMonth.setDate(1);
        upcomingMonth.setMonth(upcomingMonth.getMonth() + 1);
      }
      setYear(Number.isInteger(y) && y >= 2000 && y <= 2100 ? y : monthly && !searchParams.has("all") ? upcomingMonth.getFullYear() : "");
      setMonth(Number.isInteger(m) && m >= 1 && m <= 12 ? m : monthly && !searchParams.has("all") ? upcomingMonth.getMonth() + 1 : "");
    }
    syncedSearchRef.current = rawSearch;
    setFiltersReady(true);
  }, [searchParams, coreCategoryMap, categories.length, resolvedDefaultCategoryId, allExpensesScope]);

  React.useEffect(() => {
    if (!companyId || !filtersReady || missingCategory || categories.length === 0) return;
    if (syncedSearchRef.current !== searchParams.toString()) return;
    if (urlCategoryCode && coreCategoryMap.get(urlCategoryCode)?.id && effectiveCategoryId !== coreCategoryMap.get(urlCategoryCode)?.id) {
      return;
    }
    const params = new URLSearchParams();
    if (activeTab === "schedules" && canViewSchedules) {
      params.set("tab", "schedules");
    } else {
      const coreCode = [...coreCategoryMap.entries()].find(([, category]) => category.id === effectiveCategoryId)?.[0];
      if (coreCode) params.set("category", coreCode);
      else if (effectiveCategoryId) params.set("categoryId", effectiveCategoryId);
      else if (allExpensesScope) params.set("scope", "all");
    }
    const values: Record<string, string | number> = {
      search,
      storeState,
      storeId,
      status,
      year: year || "",
      month: month || "",
      from: dateFrom,
      to: dateTo,
    };
    for (const [key, value] of Object.entries(values)) {
      if (value !== "") params.set(key, String(value));
    }
    if (!year && !dateFrom && !dateTo) params.set("all", "1");
    if (page > 1) params.set("page", String(page));
    const nextSearch = params.toString();
    const nextUrl = nextSearch ? `/payables?${nextSearch}` : "/payables";
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      window.history.replaceState(null, "", nextUrl);
    }
  }, [
    filtersReady,
    missingCategory,
    activeTab,
    canViewSchedules,
    categories.length,
    companyId,
    coreCategoryMap,
    dateFrom,
    dateTo,
    effectiveCategoryId,
    allExpensesScope,
    month,
    page,
    search,
    searchParams,
    status,
    storeId,
    storeState,
    urlCategoryCode,
    year,
  ]);

  React.useEffect(() => {
    if (!companyId) return;
    Promise.all([
      api.get<StoreOption[]>(`/api/stores${queryString({ companyId })}`),
      api.get<Option[]>("/api/categories?active=true"),
    ])
      .then(([s, c]) => {
        setStores(s);
        setCategories(c);
      })
      .catch(() => undefined);
  }, [companyId]);

  const requestId = React.useRef(0);
  const load = React.useCallback(async () => {
    if (!companyId) return;
    if (!filtersReady || missingCategory || categories.length === 0 || activeTab === "schedules") return;
    const request = ++requestId.current;
    setLoading(true);
    try {
      const activeCategory = categories.find((entry) => entry.id === effectiveCategoryId);
      const rentPeriod = year && month ? `${year}-${month}` : "";
      if (
        activeCategory?.code === "RENT" && rentPeriod &&
        (hasCategoryPermission(user, "RENT", "create") || hasCategoryPermission(user, "RENT", "edit")) &&
        !generatedRentPeriods.current.has(rentPeriod)
      ) {
        generatedRentPeriods.current.add(rentPeriod);
        try {
          await api.post("/api/payables/monthly-rent", { companyId, year, month });
        } catch (err) {
          generatedRentPeriods.current.delete(rentPeriod);
          throw err;
        }
      }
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
      if (request !== requestId.current) return;
      loadedCategoryRef.current = effectiveCategoryId;
      setData(res);
      if (page > Math.max(1, res.pageCount)) {
        setPage(Math.max(1, res.pageCount));
      }
      setError(null);
    } catch (err) {
      if (request === requestId.current) setError(formatApiError(err));
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  }, [filtersReady, missingCategory, activeTab, companyId, categories, user, storeState, storeId, effectiveCategoryId, status, search, year, month, dateFrom, dateTo, page]);

  React.useEffect(() => {
    void load();
  }, [refreshKey, load]);

  React.useEffect(() => {
    const visibleIds = new Set((data?.rows ?? []).map((row) => row.id));
    setSelectedPayableIds((current) => current.filter((id) => visibleIds.has(id)));
  }, [data]);

  React.useEffect(() => {
    setPage(1);
  }, [storeState, storeId, effectiveCategoryId, status, search, year, month, dateFrom, dateTo]);

  const resolvedTabKey = React.useMemo(() => {
    if (activeTab === "schedules" && canViewSchedules) return "schedules";
    if (!effectiveCategoryId && coreCategoryMap.size === 0) {
      if (urlCategoryCode && CORE_CATEGORY_CODES.has(urlCategoryCode)) return urlCategoryCode;
      return "RENT";
    }
    for (const code of ["RENT", "ELECTRICITY", "INTERNET", "SALARIES"] as const) {
      if (coreCategoryMap.get(code)?.id === effectiveCategoryId) return code;
    }
    if (effectiveCategoryId) {
      const category = categories.find((entry) => entry.id === effectiveCategoryId);
      if (category) return categoryTabKey(category);
    }
    return "ALL";
  }, [activeTab, canViewSchedules, categories, effectiveCategoryId, coreCategoryMap, urlCategoryCode]);

  if (!companyId) return <LoadingBlock />;

  if (missingCategory) return <Alert tone="warning">{urlCategoryCode} is unavailable. Check the active expense categories.</Alert>;

  const activeCategoryName = effectiveCategoryId
    ? categories.find((c) => c.id === effectiveCategoryId)?.name ?? "Expenses"
    : "All expenses";
  const currentCategoryCode = categories.find((category) => category.id === effectiveCategoryId)?.code;
  const categoryFilterId = currentCategoryCode && CORE_CATEGORY_CODES.has(currentCategoryCode)
    ? ""
    : effectiveCategoryId;
  const filterableCategories = categories.filter(
    (category) => (!category.code || !CORE_CATEGORY_CODES.has(category.code)) && hasCategoryPermission(user, category.code, "view"),
  );
  const pageTitle =
    resolvedTabKey === "RENT"
      ? "Rent"
      : resolvedTabKey === "ELECTRICITY"
        ? "Electricity"
        : resolvedTabKey === "INTERNET"
          ? "Internet"
          : resolvedTabKey === "SALARIES"
            ? "Salaries"
            : resolvedTabKey === "schedules"
              ? "Schedules"
              : activeCategoryName;

  const createLabel =
    resolvedTabKey === "RENT"
      ? "Add Rent"
      : resolvedTabKey === "ELECTRICITY"
        ? "Add Electricity"
        : resolvedTabKey === "INTERNET"
          ? "Add Internet"
          : "Add expense";
  const activeCategoryCode = categories.find((entry) => entry.id === effectiveCategoryId)?.code ?? resolvedTabKey;
  const canCreate = hasCategoryPermission(user, activeCategoryCode, "create");
  const canEdit = hasCategoryPermission(user, activeCategoryCode, "edit");
  const canCreateHere = canCreate && !["SALARIES", "schedules"].includes(resolvedTabKey);

  const hasFilters = Boolean(categoryFilterId || search || storeState || storeId || status || year || month || dateFrom || dateTo);
  const clearFilters = () => {
    setCategoryId("");
    setActiveTab("all");
    setSearch("");
    setStoreState("");
    setStoreId("");
    setStatus("");
    setYear("");
    setMonth("");
    setDateFrom("");
    setDateTo("");
    setRentView("all");
  };

  const selectTab = (key: string) => {
    if (key === "schedules") {
      setActiveTab("schedules");
      window.history.replaceState(null, "", "/payables?tab=schedules");
      return;
    }
    setActiveTab("all");
    if (key === "RENT") {
      setRentView("all");
      setStatus("");
    }
    const cat = coreCategoryMap.get(key) ?? categories.find((entry) => categoryTabKey(entry) === key);
    if (cat) {
      setCategoryId(cat.id);
      const queryKey = cat.code && CORE_CATEGORY_CODES.has(cat.code) ? `category=${encodeURIComponent(cat.code)}` : `categoryId=${encodeURIComponent(cat.id)}`;
      window.history.replaceState(null, "", `/payables?${queryKey}`);
    }
  };

  const openPaymentFor = (ids: string[]) => {
    const uniqueIds = [...new Set(ids)];
    if (!uniqueIds.length) return;
    setPaymentForIds(uniqueIds);
    setPaymentFor(uniqueIds[0]);
  };

  const selectRentView = (view: "upcoming" | "all" | "unpaid" | "paid") => {
    setRentView(view);
    setPage(1);
    setStatus(view === "upcoming" ? "UPCOMING" : view === "paid" ? "PAID" : view === "unpaid" ? "UNPAID" : "");
  };

  const updateStoreRent = async (storeId: string, value: string) => {
    const cents = parseAmountToCents(value);
    if (cents <= 0) throw new Error("Monthly rent must be greater than $0.00.");
    await api.patch(`/api/stores/${storeId}/rent`, { rentAmount: value });
  };

  const savePayableAmount = async (row: PayableRow, value: string) => {
    try {
      const cents = parseAmountToCents(value);
      if (cents <= 0) throw new Error("Amount must be greater than $0.00.");
      if (row.categoryCode === "RENT") await updateStoreRent(row.storeId, value);

      if (row.isDraft) {
        await api.post("/api/payables", {
          companyId,
          storeId: row.storeId,
          categoryId: row.categoryId,
          billingYear: row.billingYear,
          billingMonth: row.billingMonth,
          dueDate: row.dueDate,
          description: row.description,
          amountCents: cents,
          source: "MANUAL",
        });
      } else {
        await api.patch(`/api/payables/${row.id}`, {
          amountCents: cents,
          reason: "Updated from monthly expense table",
        });
      }
      toast.success(row.isDraft ? "Record added" : "Record updated");
      await load();
    } catch (err) {
      toast.error(formatApiError(err));
      throw err;
    }
  };

  const storeCol: ColumnDef<PayableRow, unknown> = {
    accessorKey: "storeName",
    header: "Store",
    cell: ({ row }) => row.original.isDraft ? (
      <span className="block whitespace-nowrap text-xs font-medium text-foreground">{row.original.storeName}</span>
    ) : (
      <button
        type="button"
        onClick={() => setDetailTarget({ id: row.original.id })}
        className="block text-left focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`View record for ${row.original.storeName}`}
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
      cell: ({ row }) => row.original.categoryCode === "SALARIES" ? (
        row.original.hasAmount ? formatCents(row.original.totalAmountCents) : <span className="text-xs text-muted-foreground">No amount</span>
      ) : (
        <InlineEdit
          value={row.original.hasAmount ? (row.original.totalAmountCents / 100).toFixed(2) : ""}
          displayValue={row.original.hasAmount ? formatCents(row.original.totalAmountCents) : <span className="text-xs text-muted-foreground">Set amount</span>}
          ariaLabel={`Amount for ${row.original.storeName}`}
          align="right"
          disabled={!hasCategoryPermission(user, row.original.categoryCode, "edit") || row.original.status === "CANCELLED" || row.original.verifiedCents > 0}
          onSave={(value) => savePayableAmount(row.original, value)}
          inputMode="decimal"
          placeholder="0.00"
        />
      ),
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
      cell: ({ row }) => row.original.isDraft ? (
        <span className="text-xs text-muted-foreground">Not entered</span>
      ) : (
        <StatusBadge status={row.original.status} />
      ),
    },
    {
      id: "actions",
      header: "Actions",
      enableSorting: false,
      enableHiding: false,
      meta: { align: "right", width: "4rem" },
      cell: ({ row }) => row.original.isDraft ? (
        <span className="text-xs text-muted-foreground">—</span>
      ) : (
        <RowActions label={`Open actions for ${row.original.description}`}>
            <DropdownMenuLabel>Expense actions</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setDetailTarget({ id: row.original.id, mode: "view" })}>
              View details
            </DropdownMenuItem>
            {canPay && row.original.hasAmount && row.original.outstandingCents > 0 && row.original.status !== "CANCELLED" && (
              <DropdownMenuItem onSelect={() => openPaymentFor([row.original.id])}>
                Record payment
              </DropdownMenuItem>
            )}
            {hasCategoryPermission(user, row.original.categoryCode, "edit") && row.original.verifiedCents === 0 && row.original.status !== "CANCELLED" && (
              <DropdownMenuItem onSelect={() => setDetailTarget({ id: row.original.id, mode: "edit" })}>
                Edit expense
              </DropdownMenuItem>
            )}
            {canDelete && row.original.paymentCount === 0 && (
              <DropdownMenuItem
                onSelect={() => setDeleteTarget({ id: row.original.id, label: `${row.original.storeName} · ${row.original.description}` })}
                className="text-danger focus:bg-destructive/10 focus:text-danger"
              >
                Delete expense
              </DropdownMenuItem>
            )}
        </RowActions>
      ),
    },
  ];

  const columns: ColumnDef<PayableRow, unknown>[] =
    resolvedTabKey === "RENT"
      ? [
          storeCol, periodAndMoneyCols[2], periodAndMoneyCols[1], periodAndMoneyCols[4], periodAndMoneyCols[0], periodAndMoneyCols[5],
          {
            id: "landlordCompany",
            accessorFn: (r) => r.landlordCompany ?? r.vendor ?? "",
            header: "Landlord",
            cell: ({ row }) => (
              <span
                title={row.original.landlordCompany ?? row.original.vendor ?? undefined}
                className="block max-w-[240px] whitespace-normal break-words text-xs font-medium text-foreground"
              >
                {row.original.landlordCompany ?? row.original.vendor ?? "—"}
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
                {row.original.landlordName ?? "—"}
              </span>
            ),
          },
          {
            id: "landlordBankName",
            accessorFn: (r) => r.landlordBankName ?? "",
            header: "Landlord bank",
            cell: ({ row }) => (
              <span
                title={row.original.landlordBankName ?? undefined}
                className="block max-w-[180px] truncate whitespace-nowrap text-xs text-foreground"
              >
                {row.original.landlordBankName ?? "—"}
              </span>
            ),
          },
          {
            id: "landlordBankAccount",
            accessorFn: (r) => r.landlordBankAccount ?? "",
            header: "Landlord bank account",
            cell: ({ row }) => (
              <span className="whitespace-nowrap text-xs text-foreground tabular-nums">
                {row.original.landlordBankAccount ?? "—"}
              </span>
            ),
          },
          {
            id: "landlordBankRouting",
            accessorFn: (r) => r.landlordBankRouting ?? "",
            header: "Routing",
            cell: ({ row }) => (
              <span className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                {row.original.landlordBankRouting ?? "—"}
              </span>
            ),
          },
          periodAndMoneyCols[3], periodAndMoneyCols[6],
        ]
      : resolvedTabKey === "ELECTRICITY" || resolvedTabKey === "INTERNET"
        ? [
            storeCol, periodAndMoneyCols[2], periodAndMoneyCols[1], periodAndMoneyCols[4], periodAndMoneyCols[0], periodAndMoneyCols[5],
            {
              id: "provider",
              accessorFn: (r) => r.payeeName ?? r.vendor ?? "",
              header: "Provider",
              cell: ({ row }) => (
                <span
                  title={row.original.payeeName ?? row.original.vendor ?? undefined}
                  className="block max-w-[220px] whitespace-normal break-words text-xs font-medium text-foreground"
                >
                  {row.original.payeeName ?? row.original.vendor ?? "—"}
                </span>
              ),
            },
            {
              id: "accountNumber",
              accessorFn: (r) => r.payeeAccount ?? "",
              header: "Account #",
              cell: ({ row }) => (
                <span className="whitespace-nowrap text-xs text-foreground tabular-nums">
                  {row.original.payeeAccount ?? "—"}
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
                  {row.original.payeeOtherInfo ?? "—"}
                </span>
              ),
            },
            periodAndMoneyCols[3], periodAndMoneyCols[6],
          ]
        : [
            storeCol, periodAndMoneyCols[2], periodAndMoneyCols[1], periodAndMoneyCols[4], periodAndMoneyCols[0], periodAndMoneyCols[5],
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
                    {row.original.payeeName ?? row.original.vendor ?? row.original.employee ?? "—"}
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
                  {row.original.payeeAccount ?? "—"}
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
                  {row.original.payeeOtherInfo ?? "—"}
                </span>
              ),
            },
            periodAndMoneyCols[3], periodAndMoneyCols[6],
          ];

  const selectableRows = (data?.rows ?? []).filter(
    (row) => canPay && row.hasAmount && row.outstandingCents > 0 && row.status !== "CANCELLED" && row.status !== "BANK_VERIFIED",
  );
  const allSelectableSelected = selectableRows.length > 0 && selectableRows.every((row) => selectedPayableIds.includes(row.id));
  const selectionColumn: ColumnDef<PayableRow, unknown> = {
    id: "select",
    header: () => (
      <input
        type="checkbox"
        checked={allSelectableSelected}
        disabled={!selectableRows.length}
        onChange={(event) => {
          const ids = selectableRows.map((row) => row.id);
          setSelectedPayableIds((current) => event.target.checked ? [...new Set([...current, ...ids])] : current.filter((id) => !ids.includes(id)));
        }}
        aria-label="Select all payable rows ready for payment"
        className="size-4 rounded border-border accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
    ),
    enableSorting: false,
    enableHiding: false,
    meta: { align: "center", width: "3rem" },
    cell: ({ row }) => {
      const selectable = canPay && row.original.hasAmount && row.original.outstandingCents > 0 && row.original.status !== "CANCELLED" && row.original.status !== "BANK_VERIFIED";
      return (
        <input
          type="checkbox"
          checked={selectedPayableIds.includes(row.original.id)}
          disabled={!selectable}
          onChange={() => setSelectedPayableIds((current) => current.includes(row.original.id) ? current.filter((id) => id !== row.original.id) : [...current, row.original.id])}
          aria-label={`Select ${row.original.description}`}
          className="size-4 rounded border-border accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      );
    },
  };
  const tableColumns = canPay ? [selectionColumn, ...columns] : columns;

  return (
    <div>
      <PageHeader
        title={pageTitle}
        actions={
          canCreateHere || canManageCategories || canViewSchedules ? (
            <div className="flex flex-wrap items-center gap-2">
              {canViewSchedules && (
                resolvedTabKey === "schedules" ? (
                  <Button variant="secondary" onClick={() => selectTab("RENT")}>
                    View expenses
                  </Button>
                ) : (
                  <Button variant="secondary" onClick={() => selectTab("schedules")}>
                    Schedules
                  </Button>
                )
              )}
              {canCreateHere && <SpreadsheetImportButton entity="payables" companyId={companyId} onDone={load} />}
              {canManageCategories && (
                <Button variant="secondary" onClick={() => setCreateCategoryOpen(true)}>
                  <Plus className="size-4" strokeWidth={1.5} /> Add category
                </Button>
              )}
              {canCreateHere && (
                <Button onClick={() => setCreateOpen(true)}>
                  <Plus className="size-4" strokeWidth={1.5} /> {createLabel}
                </Button>
              )}
            </div>
          ) : undefined
        }
      />

      {resolvedTabKey === "RENT" && (
        <div className="mb-5">
          <TabNav
            tabs={[
              { key: "upcoming", label: "Upcoming rents" },
              { key: "all", label: "All rents" },
              { key: "unpaid", label: "Unpaid" },
              { key: "paid", label: "Paid" },
            ]}
            active={rentView}
            onChange={(key) => selectRentView(key as "upcoming" | "all" | "unpaid" | "paid")}
          />
        </div>
      )}

      {resolvedTabKey === "schedules" && canViewSchedules ? (
        <BillSchedulesPanel onGenerated={load} />
      ) : (
        <>
          {error && (
            <Alert tone="error" className="mb-4">
              {error}
            </Alert>
          )}

          {loading && !data ? (
            <KpiSkeletonStrip count={5} />
          ) : data ? (
            <div className={`ui-kpi-grid mb-6 grid grid-cols-2 gap-4 ${resolvedTabKey === "RENT" ? "lg:grid-cols-2" : "lg:grid-cols-3 xl:grid-cols-5 [&>*:last-child]:col-span-2 lg:[&>*:last-child]:col-span-1"}`}>
              {resolvedTabKey !== "RENT" && <>
              <StatCard
                label={`Total ${pageTitle.toLowerCase()}`}
                value={<Money cents={data.totals.total} />}
                active={!status}
                onClick={() => { setStatus(""); setRentView("all"); }}
              />
              <StatCard
                label="Recorded paid"
                value={<Money cents={data.totals.paid} />}
                active={status === "PAID"}
                onClick={() => {
                  const next = status === "PAID" ? "" : "PAID";
                  setStatus(next);
                  setRentView(next ? "paid" : "all");
                }}
              />
              </>}
              <StatCard
                label="Confirmed in bank"
                value={<Money cents={data.totals.verified} />}
                tone="success"
                active={status === "BANK_VERIFIED"}
                onClick={() => {
                  setStatus((c) => (c === "BANK_VERIFIED" ? "" : "BANK_VERIFIED"));
                  setRentView("all");
                }}
              />
              <StatCard
                label="Waiting for bank"
                value={<Money cents={data.totals.awaiting} />}
                tone="warning"
                active={status === "AWAITING_BANK_CLEARANCE"}
                onClick={() => {
                  setStatus((c) => (c === "AWAITING_BANK_CLEARANCE" ? "" : "AWAITING_BANK_CLEARANCE"));
                  setRentView("all");
                }}
              />
              {resolvedTabKey !== "RENT" && (
                <StatCard
                  label="Remaining"
                  value={<Money cents={data.totals.outstanding} />}
                  active={status === "UNPAID"}
                  onClick={() => {
                    const next = status === "UNPAID" ? "" : "UNPAID";
                    setStatus(next);
                    setRentView(next ? "unpaid" : "all");
                  }}
                />
              )}
            </div>
          ) : null}

      <Card className="overflow-hidden">
        <LoadingBar active={loading && Boolean(data)} />
        {loading && !data ? (
          <TableSkeleton rows={7} columns={7} />
        ) : (
          <div className={loading ? "opacity-65 transition-opacity duration-150" : "ui-fade-up"}>
            <DataTable
              ariaLabel={pageTitle}
              tableKey={resolvedTabKey === "RENT" ? "payables.rent" : "payables.utilities"}
              data={data?.rows ?? []}
              columns={tableColumns}
              stickyHeader
              stickyFirstColumn
              emptyTitle={hasFilters ? "No records match these filters" : "No records yet"}
              emptyAction={
                hasFilters ? (
                  <Button variant="secondary" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : canCreateHere ? (
                  <Button onClick={() => setCreateOpen(true)}>{createLabel}</Button>
                ) : undefined
              }
              toolbar={
                <>
                  {selectedPayableIds.length > 0 && (
                    <Button variant="secondary" size="sm" onClick={() => openPaymentFor(selectedPayableIds)}>
                      Record selected ({selectedPayableIds.length})
                    </Button>
                  )}
                  <FilterBar active={hasFilters} onClear={clearFilters}>
                    <FilterSearch
                      value={search}
                      onChange={setSearch}
                      placeholder="Search expenses"
                      ariaLabel="Search expenses"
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
                      active={Boolean(categoryFilterId || (resolvedTabKey !== "RENT" && status))}
                      onClear={() => {
                        setCategoryId("");
                        setStatus("");
                        setRentView("all");
                      }}
                    >
                      <Select value={categoryFilterId} onChange={(e) => setCategoryId(e.target.value)} className="h-10 w-auto text-sm" aria-label="Filter by category">
                        <option value="">{currentCategoryCode && CORE_CATEGORY_CODES.has(currentCategoryCode) ? "Other categories" : "All categories"}</option>
                        {filterableCategories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </Select>
                      {resolvedTabKey !== "RENT" && (
                        <Select value={status} onChange={(e) => { setStatus(e.target.value); setRentView("all"); }} className="h-10 w-auto text-sm" aria-label="Filter by status">
                          {STATUS_OPTIONS.map((s) => (
                            <option key={s.value} value={s.value}>
                              {s.label}
                            </option>
                          ))}
                        </Select>
                      )}
                    </FilterPanel>
                  </FilterBar>
                </>
              }
            />
            {data && <Pagination page={data.page} pageCount={data.pageCount} total={data.total} onPage={setPage} />}
          </div>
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
        defaultCategoryId={effectiveCategoryId}
        categoryCode={activeCategoryCode}
      />

      <CreateCategoryModal
        open={createCategoryOpen}
        onClose={() => setCreateCategoryOpen(false)}
        onCreated={(category) => {
          setCategories((current) => [...current, category].sort((a, b) => a.name.localeCompare(b.name)));
          setCategoryId(category.id);
          setActiveTab("all");
          window.history.replaceState(null, "", `/payables?categoryId=${encodeURIComponent(category.id)}`);
          setCreateCategoryOpen(false);
          toast.success(`${category.name} category added`);
        }}
      />

      {detailTarget && (
        <PayableDetailModal
          payableId={detailTarget.id}
          initialMode={detailTarget.mode}
          onClose={() => setDetailTarget(null)}
          onChanged={load}
          onRecordPayment={(id) => {
            setDetailTarget(null);
            openPaymentFor([id]);
          }}
          onRequestDelete={(id, label) => {
            setDetailTarget(null);
            setDeleteTarget({ id, label });
          }}
        />
      )}

      {deleteTarget && (
        <PayableDeleteModal
          target={deleteTarget}
          onClose={() => setDeleteTarget(null)}
          onDeleted={load}
        />
      )}

      <PaymentForm
        open={Boolean(paymentFor)}
        onClose={() => {
          setPaymentFor(null);
          setPaymentForIds([]);
          setSelectedPayableIds([]);
        }}
        onSaved={async () => {
          setSelectedPayableIds([]);
          await load();
        }}
        companyId={companyId}
        preselectedPayableId={paymentFor ?? undefined}
        preselectedPayableIds={paymentForIds}
      />
    </div>
  );
}

function CreateCategoryModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (category: Option) => void;
}) {
  const [name, setName] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setName("");
    setError(null);
  }, [open]);

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Category name is required.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const category = await api.post<Option>("/api/categories", { name: trimmed });
      onCreated(category);
    } catch (err) {
      const message = formatApiError(err);
      setError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add expense category"
      width="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={loading}>Cancel</Button>
          <Button onClick={submit} loading={loading}>Add category</Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        <p className="readable-copy max-w-prose text-xs leading-relaxed text-muted-foreground">
          The category becomes available in Expenses filters and new expense forms.
        </p>
        <Field label="Category name" hint="Use a clear name people can recognize in reports and payment forms.">
          <Input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. Store meals"
            maxLength={80}
            onKeyDown={(event) => {
              if (event.key === "Enter") void submit();
            }}
          />
        </Field>
      </div>
    </Modal>
  );
}

function CreatePayableModal({
  open,
  onClose,
  onSaved,
  companyId,
  stores,
  defaultCategoryId,
  categoryCode,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  companyId: string;
  stores: StoreOption[];
  defaultCategoryId?: string;
  categoryCode?: string;
}) {
  const { user } = useApp();
  const canReadStoreDetails = hasPermission(user, PERMISSIONS.STORE_DETAILS_MANAGE);
  const now = React.useMemo(() => new Date(), []);
  const [form, setForm] = React.useState({
    storeId: "",
    categoryId: defaultCategoryId ?? "",
    billingYear: now.getFullYear(),
    billingMonth: now.getMonth() + 1,
    dueDate: toDateInput(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 30)),
    description: "",
    amount: "",
  });
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [storeDetails, setStoreDetails] = React.useState<Record<string, string> | null>(null);
  React.useEffect(() => {
    if (!open || !companyId) return;
    setError(null);
    setStoreDetails(null);
    setForm({
      storeId: "",
      categoryId: defaultCategoryId ?? "",
      billingYear: now.getFullYear(),
      billingMonth: now.getMonth() + 1,
      dueDate: toDateInput(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 30)),
      description: "",
      amount: "",
    });
    api.get<{ defaultDueDays: number }>(`/api/settings/defaults${queryString({ companyId })}`)
      .then(({ defaultDueDays }) => setForm((current) => ({
        ...current,
        dueDate: toDateInput(new Date(now.getFullYear(), now.getMonth(), now.getDate() + defaultDueDays)),
      })))
      .catch(() => undefined);
  }, [open, companyId, now, defaultCategoryId]);
  const update = (key: keyof typeof form, value: string | number) => setForm((f) => ({ ...f, [key]: value }));

  React.useEffect(() => {
    if (!open || !form.storeId || !canReadStoreDetails) {
      setStoreDetails(null);
      return;
    }
    let active = true;
    api
      .get<Record<string, string>>(`/api/stores/${encodeURIComponent(form.storeId)}/details`)
      .then((details) => {
        if (!active) return;
        setStoreDetails(details);
        if (categoryCode === "RENT") {
          setForm((current) => ({ ...current, amount: details.rentAmount ?? "" }));
        }
      })
      .catch(() => {
        if (active) setStoreDetails(null);
      });
    return () => {
      active = false;
    };
  }, [open, form.storeId, categoryCode, canReadStoreDetails]);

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
        billingYear: form.billingYear,
        billingMonth: form.billingMonth,
        dueDate: form.dueDate,
        description: form.description,
        amountCents,
        source: "MANUAL",
      });
      onSaved();
      if (created.addressVerification && !created.addressVerification.verified) {
        toast.warning(`${modalTitle.replace(/^Add /, "")} added · store address needs review: missing ${created.addressVerification.issues.join(", ")}`);
      } else {
        toast.success(`${modalTitle.replace(/^Add /, "")} added`);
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

  const modalTitle =
    categoryCode === "RENT"
      ? "Add Rent"
      : categoryCode === "ELECTRICITY"
        ? "Add Electricity"
        : categoryCode === "INTERNET"
          ? "Add Internet"
          : "Add expense";
  const detailRows: [string, string | undefined][] = storeDetails
    ? categoryCode === "ELECTRICITY"
      ? [["Provider", storeDetails.electricityProvider], ["Account #", storeDetails.electricityAccount], ["Login / info", storeDetails.electricityLogin]]
      : categoryCode === "INTERNET"
        ? [["Provider", storeDetails.internetProvider], ["Account #", storeDetails.internetAccount], ["Username", storeDetails.internetUsername]]
        : [
            ["Landlord", storeDetails.landlordPayee],
            ["Contact", storeDetails.landlordContact],
            ["Landlord bank", storeDetails.landlordBankName],
            ["Landlord account", storeDetails.landlordBankAccount],
            ["Routing", storeDetails.landlordBankRouting],
            ["Other info", storeDetails.landlordInfo],
            ["Standard rent", storeDetails.rentAmount],
          ]
    : [];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={modalTitle}
      width="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button onClick={submit} loading={loading}>
            Save record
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
        </div>
        {detailRows.some(([, value]) => value) && (
          <div className="rounded-lg border border-border bg-muted/20 p-3">
            <p className="text-xs font-medium text-foreground">Saved store details</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {detailRows.filter(([, value]) => value).map(([label, value]) => (
                <div key={label} className="min-w-0">
                  <p className="text-xs text-muted-foreground">{label}</p>
                  <p className="break-words text-xs text-foreground">{value}</p>
                </div>
              ))}
            </div>
          </div>
        )}
        <Field label="Description">
          <Input value={form.description} onChange={(e) => update("description", e.target.value)} placeholder="e.g. November rent, Store 010" />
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
  onRequestDelete,
}: {
  payableId: string;
  initialMode?: "view" | "edit";
  onClose: () => void;
  onChanged: () => void;
  onRecordPayment: (id: string) => void;
  onRequestDelete?: (id: string, label: string) => void;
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
      toast.success("Record updated");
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
      <Modal open onClose={onClose} title="Expense details" footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
        <Alert tone="error">{error}</Alert>
      </Modal>
    );
  }
  if (!detail) {
    return (
      <Modal open onClose={onClose} title="Expense details" footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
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
    allocations: { id: string; amountCents: number; payment: { id: string; reference: string; paymentDate: string; method: string; state: string; verifiedCents: number; cashVerifiedCents?: number; }; }[];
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
            {hasPermission(user, PERMISSIONS.PAYMENT_CREATE) && row.hasAmount && row.outstandingCents > 0 && row.status !== "CANCELLED" && (
              <Button size="sm" onClick={() => onRecordPayment(row.id)}>
                Record payment
              </Button>
            )}
            {hasPermission(user, PERMISSIONS.PAYABLE_EDIT) && !row.hasAmount && row.status !== "CANCELLED" && (
              <Button size="sm" variant="secondary" onClick={() => setMode("amount")}>
                Set amount
              </Button>
            )}
            {hasPermission(user, PERMISSIONS.PAYABLE_EDIT) && row.status !== "CANCELLED" && row.verifiedCents === 0 && (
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
            {onRequestDelete && hasPermission(user, PERMISSIONS.PAYABLE_DELETE) && row.allocations.length === 0 && (
              <Button
                size="sm"
                variant="danger"
                onClick={() => onRequestDelete(row.id, `${row.store.name} · ${row.description}`)}
              >
                Delete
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
            <p className="text-xs font-medium text-muted-foreground">Period</p>
            <p className="text-foreground">
              {MONTH_NAMES[row.billingMonth - 1] ?? row.billingMonth} {row.billingYear}
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-muted-foreground">Due date</p>
            <p className="text-foreground">{formatDate(row.dueDate)}</p>
          </div>
          {row.storeDetails?.operatingBankAccount && (
            <div>
              <p className="text-xs font-medium text-muted-foreground">Store bank</p>
              <p className="text-foreground tabular-nums">
                {[row.storeDetails.operatingBankName, row.storeDetails.operatingBankAccount].filter(Boolean).join(" · ")}
              </p>
            </div>
          )}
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
              Obligation {statusStyle(row.obligationStatus).label} · Payment {statusStyle(row.paymentStatus).label} · Bank {statusStyle(row.bankStatus).label}
            </p>
          </div>
        </div>

        {mode === "amount" && (
          <Card className="p-3">
            <p className="mb-2 text-xs font-medium text-muted-foreground">Set amount</p>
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
            <div className="grid gap-2 sm:grid-cols-[1fr_2fr_auto] sm:items-start">
              <Field label="Amount" hint="+ to add, - to subtract">
                <Input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="-25.00" inputMode="decimal" />
              </Field>
              <Field label="Reason">
                <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Late fee correction" />
              </Field>
              <div className="flex flex-col gap-1.5">
                <span className="hidden text-xs font-medium leading-normal text-transparent select-none sm:block" aria-hidden>&nbsp;</span>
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
            <p className="mb-2 text-xs font-medium text-muted-foreground">Cancel this record</p>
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
                Cancel record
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
              <Field label="Notes">
                <Input value={edit.notes} onChange={(e) => setEdit((v) => ({ ...v, notes: e.target.value }))} placeholder="Optional notes" />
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
                      notes: edit.notes.trim() || null,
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
                        <Td align="right">
                          {formatCents(a.payment.method === "CASH" ? (a.payment.cashVerifiedCents ?? 0) : a.payment.verifiedCents)}
                        </Td>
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

function PayableDeleteModal({
  target,
  onClose,
  onDeleted,
}: {
  target: { id: string; label: string };
  onClose: () => void;
  onDeleted: () => void | Promise<void>;
}) {
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const submit = async () => {
    if (reason.trim().length < 3) {
      setError("Enter a short reason so the deletion is recorded in the audit log.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.del(`/api/payables/${target.id}`, { reason: reason.trim() });
      toast.success("Expense deleted");
      onClose();
      await onDeleted();
    } catch (err) {
      const message = formatApiError(err);
      setError(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={() => { if (!busy) onClose(); }}
      title="Delete expense"
      width="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Keep expense</Button>
          <Button variant="danger" onClick={submit} loading={busy} loadingLabel="Deleting…">Delete expense</Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        <p className="text-sm text-foreground">
          You are deleting <span className="font-medium">{target.label}</span>. This is available only for expenses with no payment or bank-matching history.
        </p>
        <Field label="Reason" hint="Required for the audit log">
          <Textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Duplicate entry" rows={3} autoFocus />
        </Field>
      </div>
    </Modal>
  );
}
