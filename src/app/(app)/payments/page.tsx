"use client";

import { FilterBar, FilterDivider, FilterPanel, FilterSearch } from "@/components/filter-panel";
import { StateStoreFilter, type StoreFilterOption } from "@/components/state-store-filter";
import * as React from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { Plus } from "lucide-react";
import { api, formatApiError, queryString } from "@/lib/client";
import { formatCents } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { PERMISSIONS, PAYMENT_METHOD_LABELS } from "@/lib/constants";
import { hasPermission } from "@/lib/auth/access";
import { useApp } from "@/components/providers";
import { OptionalPeriodPicker } from "@/components/period-picker";
import { PaymentForm } from "@/components/payment-form";
import { SpreadsheetImportButton } from "@/components/imports/spreadsheet-import-button";
import {
  Alert,
  Button,
  Card,
  DataTable,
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
  Table,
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
  memo: string | null;
  vendor: string | null;
  employee: string | null;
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
}

interface BankAccountOption {
  id: string;
  nickname: string;
  last4: string;
}

function StateBadge({ state, approvalStatus }: { state: string; approvalStatus: string; }) {
  const label = state === "RECORDED" && approvalStatus === "PENDING" ? "Pending approval" : undefined;
  return <StatusBadge status={state} label={label} />;
}

export default function PaymentsPage() {
  const { companyId, user, refreshKey } = useApp();
  const [data, setData] = React.useState<ListResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  const [stores, setStores] = React.useState<StoreFilterOption[]>([]);
  const [accounts, setAccounts] = React.useState<BankAccountOption[]>([]);
  const [storeState, setStoreState] = React.useState("");
  const [storeId, setStoreId] = React.useState("");
  const [method, setMethod] = React.useState("");
  const [state, setState] = React.useState("");
  const [bankAccountId, setBankAccountId] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [unreconciled, setUnreconciled] = React.useState(false);
  const [year, setYear] = React.useState<number | "">("");
  const [month, setMonth] = React.useState<number | "">("");
  const [dateFrom, setDateFrom] = React.useState("");
  const [dateTo, setDateTo] = React.useState("");
  const [page, setPage] = React.useState(1);

  const [recordOpen, setRecordOpen] = React.useState(false);
  const [action, setAction] = React.useState<{ type: "approve" | "reverse" | "cash" | "detail"; row: PaymentRow; } | null>(null);

  const canEditDetails = hasPermission(user, PERMISSIONS.STORE_DETAILS_MANAGE);
  const canCreate = hasPermission(user, PERMISSIONS.PAYMENT_CREATE);

  React.useEffect(() => {
    if (!companyId) return;
    Promise.all([
      api.get<StoreFilterOption[]>(`/api/stores${queryString({ companyId })}`),
      api.get<BankAccountOption[]>(`/api/bank-accounts${queryString({ companyId })}`),
    ])
      .then(([s, a]) => {
        setStores(s);
        setAccounts(a);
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
      const res = await api.get<ListResponse>(`/api/payments${q}`);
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
  }, [companyId, storeState, storeId, method, state, bankAccountId, search, page, unreconciled, year, month, dateFrom, dateTo]);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    if (refreshKey > 0) void load();
  }, [refreshKey, load]);

  React.useEffect(() => {
    setPage(1);
  }, [storeState, storeId, method, state, bankAccountId, search, unreconciled, year, month, dateFrom, dateTo]);

  const totalRecorded = data?.rows.reduce((s, r) => s + r.amountCents, 0) ?? 0;
  const totalVerified = data?.rows.reduce((s, r) => s + r.verifiedCents, 0) ?? 0;

  if (!companyId) return <LoadingBlock />;

  const columns: ColumnDef<PaymentRow, unknown>[] = [
    {
      accessorKey: "reference",
      header: "Reference",
      cell: ({ row }) => (
        <button
          type="button"
          onClick={() => setAction({ type: "detail", row: row.original })}
          className="inline-flex min-h-10 items-center whitespace-nowrap text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {row.original.reference}
        </button>
      ),
    },
    {
      id: "checkNumber",
      accessorFn: (r) => r.checkNumber ?? "",
      header: "Check #",
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
          {row.original.checkNumber || "-"}
        </span>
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
        <span className="whitespace-nowrap text-foreground">
          {row.original.vendor ?? row.original.employee ?? "-"}
        </span>
      ),
    },
    {
      id: "store",
      accessorFn: (r) => [...new Set(r.allocations.map((a) => a.storeName))].join(", "),
      header: "Store",
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-xs text-muted-foreground">
          {[...new Set(row.original.allocations.map((a) => a.storeName))].join(", ") || "-"}
        </span>
      ),
    },
    {
      id: "bill",
      accessorFn: (r) => r.allocations.map((a) => a.description).join(", "),
      header: "Bill",
      cell: ({ row }) => (
        <span className="line-clamp-2 max-w-[240px] break-words hyphens-auto text-pretty text-xs text-muted-foreground">
          {row.original.allocations.length === 0
            ? "-"
            : row.original.allocations.length === 1
              ? row.original.allocations[0].description
              : `${row.original.allocations.length} bills`}
        </span>
      ),
    },
    {
      id: "proof",
      header: "Proof",
      enableSorting: false,
      cell: ({ row }) => row.original.proofs.length ? row.original.proofs.map((file) => (
        <a key={file.id} download href={`/api/payments/proof/${encodeURIComponent(file.id)}`} className="block max-w-40 truncate text-xs text-primary underline" title={file.fileName}>{file.fileName}</a>
      )) : "—",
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
      id: "bankAccount",
      accessorFn: (r) => r.bankAccount ?? "",
      header: "Bank account",
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-xs text-muted-foreground">
          {row.original.bankAccount ?? "-"}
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
      id: "unmatched",
      accessorFn: (r) => (r.method === "CASH" ? 0 : r.unverifiedCents),
      header: "Unmatched",
      meta: { align: "right" },
      cell: ({ row }) =>
        row.original.method !== "CASH" && row.original.unverifiedCents > 0 ? (
          <span className="text-warning">{formatCents(row.original.unverifiedCents)}</span>
        ) : (
          <span className="text-muted-foreground">-</span>
        ),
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
      meta: { align: "right" },
      cell: ({ row }) => (
        <div className="flex flex-wrap justify-end gap-1">
          {row.original.approvalStatus === "PENDING" && hasPermission(user, PERMISSIONS.PAYMENT_APPROVE) && (
            <Button size="sm" variant="secondary" onClick={() => setAction({ type: "approve", row: row.original })}>
              Approve
            </Button>
          )}
          {row.original.state === "APPROVED" &&
            row.original.method !== "CASH" &&
            row.original.unverifiedCents > 0 &&
            hasPermission(user, PERMISSIONS.RECONCILIATION_APPROVE) && (
              <Link
                href="/reconciliation"
                className="inline-flex h-10 items-center rounded-lg px-3 text-sm font-medium text-primary transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Match to bank
              </Link>
            )}
          {row.original.method === "CASH" &&
            row.original.cashVerifiedCents < row.original.amountCents &&
            hasPermission(user, PERMISSIONS.PAYMENT_APPROVE) && (
              <Button size="sm" variant="secondary" onClick={() => setAction({ type: "cash", row: row.original })}>
                Verify cash
              </Button>
            )}
          {row.original.state !== "REVERSED" && hasPermission(user, PERMISSIONS.PAYMENT_REVERSE) && (
            <Button size="sm" variant="ghost" onClick={() => setAction({ type: "reverse", row: row.original })}>
              Reverse
            </Button>
          )}
        </div>
      ),
    },
  ];

  const hasFilters = Boolean(search || storeState || storeId || method || state || bankAccountId || month || dateFrom || unreconciled);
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
              {canCreate && <Button onClick={() => setRecordOpen(true)}>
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

      {data && (
        <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-4">
          <StatCard label="Payments in view" value={data.total} />
          <StatCard label="Recorded value" value={<Money cents={totalRecorded} />} />
          <StatCard label="Confirmed in bank" value={<Money cents={totalVerified} />} tone="success" />
          <StatCard label="Waiting for bank" value={<Money cents={Math.max(0, totalRecorded - totalVerified)} />} tone="warning" />
        </div>
      )}

      <Card className="overflow-hidden">
        {loading && !data ? (
          <LoadingBlock />
        ) : (
          <>
            <DataTable
              ariaLabel="Payments"
              data={data?.rows ?? []}
              columns={columns}
              stickyHeader
              emptyTitle={hasFilters ? "No payments match these filters" : "No payments found"}
              emptyAction={
                hasFilters ? (
                  <Button variant="secondary" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : undefined
              }
              toolbar={
                <FilterBar active={hasFilters} onClear={clearFilters}>
                  <FilterSearch
                    value={search}
                    onChange={setSearch}
                    placeholder="Search payments"
                    ariaLabel="Search payments"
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
                    active={Boolean(method || state || bankAccountId || unreconciled)}
                    onClear={() => {
                      setMethod("");
                      setState("");
                      setBankAccountId("");
                      setUnreconciled(false);
                    }}
                  >
                    <Select value={method} onChange={(e) => setMethod(e.target.value)} className="h-10 w-auto text-sm" aria-label="Filter by payment method">
                      <option value="">All methods</option>
                      {Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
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
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.nickname} ••••{a.last4}
                        </option>
                      ))}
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

      <PaymentForm open={recordOpen} onClose={() => setRecordOpen(false)} onSaved={load} companyId={companyId} />

      {action && <PaymentActionModal action={action} onClose={() => setAction(null)} onDone={load} />}
    </div>
  );
}

function PaymentActionModal({
  action,
  onClose,
  onDone,
}: {
  action: { type: "approve" | "reverse" | "cash" | "detail"; row: PaymentRow; };
  onClose: () => void;
  onDone: () => void;
}) {
  const { row, type } = action;
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (type === "approve") await api.post(`/api/payments/${row.id}/approve`, { note: note || undefined });
      if (type === "reverse") {
        if (note.trim().length < 3) throw new Error("A reversal reason is required");
        await api.post(`/api/payments/${row.id}/reverse`, { reason: note });
      }
      if (type === "cash") {
        if (note.trim().length < 5) throw new Error("Describe the cash evidence (at least 5 characters)");
        await api.post(`/api/payments/${row.id}/cash-verify`, { evidenceNote: note });
      }
      onDone();
      toast.success(
        type === "approve"
          ? "Payment approved"
          : type === "reverse"
            ? "Payment reversed"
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
            <p className="mb-1 text-xs font-medium text-muted-foreground">Applied to bills</p>
            <div className="overflow-hidden rounded-lg border border-border">
              <Table>
                <thead>
                  <tr>
                    <Th>Store</Th>
                    <Th>Bill</Th>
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
        </div>
      </Modal>
    );
  }

  const titles: Record<string, string> = {
    approve: "Approve payment",
    reverse: "Reverse payment",
    cash: "Confirm cash payment",
  };
  const warningHints: Record<string, string> = {
    reverse: "Reversing a payment reopens its bill and removes its bank match.",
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
          <Button variant={type === "reverse" ? "danger" : "primary"} onClick={submit} loading={busy}>
            Confirm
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
        <Field label={type === "cash" ? "Evidence note" : "Note / reason"}>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} className="min-h-[80px]" />
        </Field>
      </div>
    </Modal>
  );
}
