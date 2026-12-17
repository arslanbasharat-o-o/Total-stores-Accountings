"use client";

import { FilterBar, FilterDivider, FilterPanel, FilterSearch } from "@/components/filter-panel";
import * as React from "react";
import { Play } from "lucide-react";
import { api, formatApiError, queryString } from "@/lib/client";
import { formatCents, parseAmountToCents } from "@/lib/money";
import { formatDate } from "@/lib/dates";
import { EXCEPTION_TYPE_LABELS } from "@/lib/status";
import { PERMISSIONS, PAYMENT_METHOD_LABELS } from "@/lib/constants";
import { hasPermission } from "@/lib/auth/access";
import { useApp } from "@/components/providers";
import { statementAccountIds } from "@/lib/statement-account-scope";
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
  Textarea,
  Th,
  toast,
} from "@/components/ui";

interface BankAccount {
  id: string;
  nickname: string;
  institution: string;
  last4: string;
  type: string;
  storeId?: string | null;
}

interface MatchRow {
  id: string;
  amountCents: number;
  confidence: number;
  confidenceBand: string;
  status: string;
  matchType: string;
  scoreReasons: string[] | null;
  createdAt: string;
  payment: { id: string; reference: string; amountCents: number; paymentDate: string; } | null;
  bankTransaction: {
    id: string;
    description: string;
    transactionDate: string;
    debitCents: number;
    bankAccount: BankAccount;
    statement?: { id: string; meta?: unknown } | null;
  };
}

interface UnmatchedTx {
  id: string;
  description: string;
  transactionDate: string;
  debitCents: number;
  reconciledCents: number;
  status: string;
  checkNumber: string | null;
  reference: string | null;
  bankAccount: BankAccount;
  statement?: { id: string; meta?: unknown } | null;
}

interface ExceptionRow {
  id: string;
  type: string;
  severity: string;
  status: string;
  title: string;
  description?: string | null;
  amountCents: number | null;
  store?: { id: string; name: string } | null;
  payment?: { id: string; reference: string; bankAccountId: string | null } | null;
  bankTransaction?: (UnmatchedTx & { bankAccountId: string }) | null;
}

const SEVERITY_LABELS: Record<string, string> = {
  CRITICAL: "Critical",
  HIGH: "High",
  MEDIUM: "Medium",
  LOW: "Low",
};

interface Overview {
  matches: MatchRow[];
  exceptions: ExceptionRow[];
  unmatched: UnmatchedTx[];
  statements: { id: string; fileName: string; status: string; bankAccount: BankAccount; }[];
}

export default function ReconciliationPage() {
  const { companyId, user, refreshKey } = useApp();
  const [data, setData] = React.useState<Overview | null>(null);
  const [accounts, setAccounts] = React.useState<BankAccount[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [tab, setTab] = React.useState("matches");
  const [bankAccountId, setBankAccountId] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [matchStatus, setMatchStatus] = React.useState("");
  const [running, setRunning] = React.useState(false);
  const [runResult, setRunResult] = React.useState<string | null>(null);
  const [action, setAction] = React.useState<{ type: "reverse"; match: MatchRow; } | { type: "missing" | "manual"; tx: UnmatchedTx; } | null>(null);
  const [page, setPage] = React.useState(1);

  React.useEffect(() => {
    setPage(1);
  }, [tab, bankAccountId, search, matchStatus]);

  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const accountId = params.get("bankAccountId");
    const urlTab = params.get("tab");
    const urlStatus = params.get("status");
    if (accountId) setBankAccountId(accountId);
    if (urlTab === "matches" || urlTab === "unmatched" || urlTab === "exceptions") setTab(urlTab);
    if (urlStatus) setMatchStatus(urlStatus);
  }, []);

  const canRun = hasPermission(user, PERMISSIONS.RECONCILIATION_RUN);

  const load = React.useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    try {
      setData(await api.get<Overview>(`/api/reconciliation${queryString({ companyId })}`));
      setError(null);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    if (refreshKey > 0) void load();
  }, [refreshKey, load]);

  React.useEffect(() => {
    if (!companyId) return;
    api
      .get<BankAccount[]>(`/api/bank-accounts${queryString({ companyId })}`)
      .then(setAccounts)
      .catch(() => undefined);
  }, [companyId]);

  const run = async () => {
    if (!companyId) return;
    setRunning(true);
    setRunResult(null);
    setError(null);
    try {
      const result = await api.post<{
        paymentsScanned: number;
        transactionsScanned: number;
        autoConfirmed: number;
        suggested: number;
        ambiguous: number;
        unmatchedTransactions: number;
        exceptionsCreated: number;
        aiReviewed: number;
        aiReviewStatus: "reviewed" | "no_recommendation" | "not_needed" | "not_configured" | "unavailable";
      }>("/api/reconciliation/run", { companyId, bankAccountId: bankAccountId || undefined });
      const extraNote = result.aiReviewStatus === "reviewed"
        ? ` Reviewed ${result.aiReviewed} close candidate groups; all suggestions still need your approval.`
        : "";
      setRunResult(
        `Checked ${result.paymentsScanned} payments and ${result.transactionsScanned} statement transactions. ${result.autoConfirmed} matched; ${result.suggested} need review.${extraNote}`,
      );
      toast.success(`Matching complete: ${result.autoConfirmed} matched, ${result.suggested} to review`);
      void load();
    } catch (err) {
      const msg = formatApiError(err);
      setError(msg);
      toast.error(msg);
    } finally {
      setRunning(false);
    }
  };

  const confirm = async (match: MatchRow) => {
    try {
      await api.post(`/api/reconciliation/matches/${match.id}/confirm`);
      toast.success("Match confirmed");
      await load();
    } catch (err) {
      const msg = formatApiError(err);
      setError(msg);
      toast.error(msg);
    }
  };

  if (!companyId) return <LoadingBlock />;

  const q = search.trim().toLowerCase();
  const filteredMatches = (data?.matches ?? []).filter((m) => {
    if (bankAccountId && !statementAccountIds(m.bankTransaction.bankAccount.id, m.bankTransaction.statement?.meta).includes(bankAccountId)) return false;
    if (matchStatus && m.status !== matchStatus) return false;
    if (!q) return true;
    return (
      (m.payment?.reference ?? "").toLowerCase().includes(q) ||
      m.bankTransaction.description.toLowerCase().includes(q) ||
      m.bankTransaction.bankAccount.nickname.toLowerCase().includes(q)
    );
  });
  const filteredUnmatched = (data?.unmatched ?? []).filter((t) => {
    if (bankAccountId && !statementAccountIds(t.bankAccount.id, t.statement?.meta).includes(bankAccountId)) return false;
    if (!q) return true;
    return (
      t.description.toLowerCase().includes(q) ||
      (t.checkNumber ?? "").toLowerCase().includes(q) ||
      (t.reference ?? "").toLowerCase().includes(q) ||
      t.bankAccount.nickname.toLowerCase().includes(q)
    );
  });
  const filteredExceptions = (data?.exceptions ?? []).filter((e) => {
    if (bankAccountId) {
      const txAccId = e.bankTransaction?.bankAccountId ?? e.bankTransaction?.bankAccount?.id;
      const matchesAccount =
        (txAccId ? statementAccountIds(txAccId, e.bankTransaction?.statement?.meta).includes(bankAccountId) : false) ||
        e.payment?.bankAccountId === bankAccountId;
      if (!matchesAccount) return false;
    }
    if (!q) return true;
    return (
      e.title.toLowerCase().includes(q) ||
      (e.description ?? "").toLowerCase().includes(q) ||
      (e.store?.name ?? "").toLowerCase().includes(q) ||
      (e.payment?.reference ?? "").toLowerCase().includes(q) ||
      (e.bankTransaction?.description ?? "").toLowerCase().includes(q) ||
      (EXCEPTION_TYPE_LABELS[e.type] ?? e.type).toLowerCase().includes(q)
    );
  });
  const hasFilters = Boolean(search || bankAccountId || matchStatus);
  const clearFilters = () => {
    setSearch("");
    setBankAccountId("");
    setMatchStatus("");
  };

  const suggested = filteredMatches.filter((m) => m.status === "SUGGESTED");
  const confirmed = filteredMatches.filter((m) => m.status === "CONFIRMED");
  const unmatchedValue = filteredUnmatched.reduce((s, t) => s + (t.debitCents - t.reconciledCents), 0);
  const PAGE_SIZE = 50;
  const pagedMatches = filteredMatches.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const pagedUnmatched = filteredUnmatched.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const pagedExceptions = filteredExceptions.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div>
      <PageHeader
        title="Match payments"
        actions={
          canRun ? (
            <Button onClick={run} loading={running} loadingLabel="Finding matches…">
              <Play className="h-4 w-4" strokeWidth={1.5} /> Find matches
            </Button>
          ) : undefined
        }
      />

      {error && <Alert tone="error" className="mb-4">{error}</Alert>}
      {runResult && <Alert tone="success" className="mb-4">{runResult}</Alert>}

      {loading && !data ? (
        <KpiSkeletonStrip count={4} />
      ) : data ? (
        <div className="ui-kpi-grid mb-6 grid grid-cols-2 gap-4 md:grid-cols-4">
          <StatCard
            label="Suggested matches"
            value={suggested.length}
            tone="warning"
            active={tab === "matches" && matchStatus === "SUGGESTED"}
            onClick={() => {
              setTab("matches");
              setMatchStatus((c) => (c === "SUGGESTED" ? "" : "SUGGESTED"));
            }}
          />
          <StatCard
            label="Confirmed matches"
            value={confirmed.length}
            tone="success"
            active={tab === "matches" && matchStatus === "CONFIRMED"}
            onClick={() => {
              setTab("matches");
              setMatchStatus((c) => (c === "CONFIRMED" ? "" : "CONFIRMED"));
            }}
          />
          <StatCard
            label="Unmatched bank entries"
            value={filteredUnmatched.length}
            active={tab === "unmatched"}
            onClick={() => setTab("unmatched")}
          />
          <StatCard
            label="Unmatched amount"
            value={<Money cents={unmatchedValue} />}
            active={tab === "unmatched"}
            onClick={() => setTab("unmatched")}
          />
        </div>
      ) : null}

      <div className="mb-5">
        <TabNav
          tabs={[
            { key: "matches", label: "Matches", count: filteredMatches.length },
            { key: "unmatched", label: "Unmatched entries", count: filteredUnmatched.length },
            { key: "exceptions", label: "Needs review", count: filteredExceptions.length },
          ]}
          active={tab}
          onChange={setTab}
          persistKey="reconciliation.tab"
        />
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <FilterBar active={hasFilters} onClear={clearFilters}>
          <FilterSearch
            value={search}
            onChange={setSearch}
            placeholder="Search matches"
            ariaLabel="Search reconciliation entries"
          />
          <FilterDivider />
          <Select
            value={bankAccountId}
            onChange={(e) => setBankAccountId(e.target.value)}
            className="h-8 w-auto max-w-52 rounded-full border-0 bg-transparent px-2.5 text-xs font-medium shadow-none hover:bg-muted/70 focus-visible:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring/20 sm:text-xs"
            aria-label="Filter matches by bank account"
          >
            <option value="">All bank accounts</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.nickname} ••••{a.last4}
              </option>
            ))}
          </Select>
          {tab === "matches" && (
            <>
              <FilterDivider />
              <FilterPanel active={Boolean(matchStatus)} onClear={() => setMatchStatus("")}>
                <Select
                  value={matchStatus}
                  onChange={(e) => setMatchStatus(e.target.value)}
                  className="h-10 w-auto text-sm"
                  aria-label="Filter by match status"
                >
                  <option value="">All match statuses</option>
                  <option value="SUGGESTED">Suggested</option>
                  <option value="CONFIRMED">Confirmed</option>
                  <option value="REVERSED">Reversed</option>
                </Select>
              </FilterPanel>
            </>
          )}
        </FilterBar>
      </div>

      <LoadingBar active={loading && Boolean(data)} />
      {loading && !data ? (
        <Card className="overflow-hidden">
          <TableSkeleton rows={6} columns={6} showToolbar={false} />
        </Card>
      ) : !data ? null : tab === "matches" ? (
        <Card className="overflow-hidden">
          <CardHeader title="Payment matches" />
          {filteredMatches.length === 0 ? (
            <EmptyState
              title={hasFilters ? "No matches match these filters" : "No matches yet"}
              action={
                hasFilters ? (
                  <Button variant="secondary" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Payment</Th>
                  <Th>Type</Th>
                  <Th>Bank date</Th>
                  <Th>Bank account</Th>
                  <Th>Bank entry</Th>
                  <Th align="right">Amount</Th>
                  <Th>Match</Th>
                  <Th>Score</Th>
                  <Th>Reasons</Th>
                  <Th>Status</Th>
                  <Th align="right" className="w-16">Actions</Th>
                </tr>
              </thead>
              <tbody>
                {pagedMatches.map((m) => (
                  <tr key={m.id} className="hover:bg-muted/40">
                    <Td className="whitespace-nowrap text-xs">
                      {m.payment ? <span className="font-medium text-foreground">{m.payment.reference}</span> : <StatusBadge status="PENDING" label="No payment" />}
                    </Td>
                    <Td className="whitespace-nowrap text-xs text-muted-foreground">
                      {m.scoreReasons?.some((r) => r.startsWith("Manually matched"))
                        ? "Manual"
                        : m.matchType === "CROSS_MONTH"
                          ? "Cross-month"
                          : m.matchType === "PARTIAL"
                            ? "Partial"
                            : m.matchType === "MISSING_PAYMENT"
                              ? "Missing payment"
                              : "Exact match"}
                    </Td>
                    <Td className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                      {formatDate(m.bankTransaction.transactionDate)}
                    </Td>
                    <Td className="whitespace-nowrap text-xs text-muted-foreground">
                      {m.bankTransaction.bankAccount.nickname}
                    </Td>
                    <Td className="text-xs">
                      <span className="line-clamp-2 max-w-[240px] break-words hyphens-auto text-pretty text-foreground">
                        {m.bankTransaction.description}
                      </span>
                    </Td>
                    <Td align="right">{formatCents(m.amountCents)}</Td>
                    <Td>
                      <StatusBadge
                        status={m.confidenceBand}
                        label={m.confidenceBand === "HIGH" ? "Strong" : m.confidenceBand === "MEDIUM" ? "Possible" : "Low"}
                      />
                    </Td>
                    <Td className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{m.confidence}%</Td>
                    <Td className="max-w-[220px] text-xs text-muted-foreground">
                      {m.scoreReasons && m.scoreReasons.length > 0 ? m.scoreReasons.slice(0, 2).join(", ") : "—"}
                    </Td>
                    <Td>
                      <StatusBadge status={m.status} />
                    </Td>
                    <Td align="right">
                      {(m.status === "SUGGESTED" && hasPermission(user, PERMISSIONS.RECONCILIATION_APPROVE)) ||
                      (m.status === "CONFIRMED" && hasPermission(user, PERMISSIONS.RECONCILIATION_REVERSE)) ? (
                        <RowActions label={`Open actions for ${m.payment?.reference ?? m.bankTransaction.description}`}>
                          <DropdownMenuLabel>Match actions</DropdownMenuLabel>
                          <DropdownMenuSeparator />
                          {m.status === "SUGGESTED" && hasPermission(user, PERMISSIONS.RECONCILIATION_APPROVE) && (
                            <DropdownMenuItem onSelect={() => void confirm(m)}>Confirm match</DropdownMenuItem>
                          )}
                          {m.status === "CONFIRMED" && hasPermission(user, PERMISSIONS.RECONCILIATION_REVERSE) && (
                            <DropdownMenuItem onSelect={() => setAction({ type: "reverse", match: m })}>Reverse match</DropdownMenuItem>
                          )}
                        </RowActions>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          <Pagination
            page={page}
            pageCount={Math.ceil(filteredMatches.length / PAGE_SIZE)}
            total={filteredMatches.length}
            onPage={setPage}
          />
        </Card>
      ) : tab === "unmatched" ? (
        <Card className="overflow-hidden">
          <CardHeader title="Unmatched bank entries" />
          {filteredUnmatched.length === 0 ? (
            <EmptyState
              title={hasFilters ? "No unmatched entries match these filters" : "Everything is matched"}
              action={
                hasFilters ? (
                  <Button variant="secondary" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Date</Th>
                  <Th>Check #</Th>
                  <Th>Description</Th>
                  <Th>Bank account</Th>
                  <Th align="right">Amount</Th>
                  <Th align="right">Remaining</Th>
                  <Th align="right" className="w-16">Actions</Th>
                </tr>
              </thead>
              <tbody>
                {pagedUnmatched.map((t) => (
                  <tr key={t.id} className="hover:bg-muted/40">
                    <Td className="whitespace-nowrap text-xs">{formatDate(t.transactionDate)}</Td>
                    <Td className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                      {t.checkNumber ? `#${t.checkNumber}` : "—"}
                    </Td>
                    <Td className="max-w-[300px] text-xs">
                      <span className="line-clamp-2 break-words hyphens-auto text-pretty text-foreground">{t.description}</span>
                    </Td>
                    <Td className="text-xs">{t.bankAccount.nickname}</Td>
                    <Td align="right">{formatCents(t.debitCents)}</Td>
                    <Td align="right">{formatCents(t.debitCents - t.reconciledCents)}</Td>
                    <Td align="right">
                      {hasPermission(user, PERMISSIONS.RECONCILIATION_APPROVE) ? (
                        <RowActions label={`Open actions for ${t.description}`}>
                          <DropdownMenuLabel>Bank entry actions</DropdownMenuLabel>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onSelect={() => setAction({ type: "missing", tx: t })}>Record payment</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => setAction({ type: "manual", tx: t })}>Manual match</DropdownMenuItem>
                        </RowActions>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          <Pagination
            page={page}
            pageCount={Math.ceil(filteredUnmatched.length / PAGE_SIZE)}
            total={filteredUnmatched.length}
            onPage={setPage}
          />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <CardHeader title="Items to review" />
          {filteredExceptions.length === 0 ? (
            <EmptyState
              title={hasFilters ? "No review items match these filters" : "Nothing to review"}
              action={
                hasFilters ? (
                  <Button variant="secondary" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Priority</Th>
                  <Th>Title</Th>
                  <Th>Store / Account</Th>
                  <Th>Type</Th>
                  <Th align="right">Amount</Th>
                  <Th>Status</Th>
                  {hasPermission(user, PERMISSIONS.RECONCILIATION_APPROVE) && <Th align="right" className="w-16">Actions</Th>}
                </tr>
              </thead>
              <tbody>
                {pagedExceptions.map((e) => {
                  const openTx = e.bankTransaction && e.bankTransaction.reconciledCents < e.bankTransaction.debitCents
                    ? e.bankTransaction
                    : null;
                  return (
                    <tr key={e.id}>
                      <Td>
                        <StatusBadge
                          status={e.severity === "CRITICAL" || e.severity === "HIGH" ? "FAILED" : e.severity === "MEDIUM" ? "PENDING" : "LOW"}
                          label={SEVERITY_LABELS[e.severity] ?? e.severity}
                        />
                      </Td>
                      <Td className="max-w-[300px] text-xs">
                        <p className="font-medium text-foreground">{e.title}</p>
                        {e.description && (
                          <p className="mt-0.5 line-clamp-2 break-words text-muted-foreground">{e.description}</p>
                        )}
                      </Td>
                      <Td className="text-xs text-muted-foreground">
                        {e.store?.name ?? e.bankTransaction?.bankAccount?.nickname ?? "—"}
                      </Td>
                      <Td className="whitespace-nowrap text-xs text-muted-foreground">{EXCEPTION_TYPE_LABELS[e.type] ?? e.type}</Td>
                      <Td align="right">{e.amountCents ? formatCents(e.amountCents) : "—"}</Td>
                      <Td><StatusBadge status={e.status} /></Td>
                      {hasPermission(user, PERMISSIONS.RECONCILIATION_APPROVE) && (
                        <Td align="right">
                          {openTx ? (
                            <RowActions label={`Open actions for ${e.title}`}>
                              <DropdownMenuLabel>Review actions</DropdownMenuLabel>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem onSelect={() => setAction({ type: "missing", tx: openTx })}>Record payment</DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => setAction({ type: "manual", tx: openTx })}>Manual match</DropdownMenuItem>
                            </RowActions>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </Td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          )}
          <Pagination
            page={page}
            pageCount={Math.ceil(filteredExceptions.length / PAGE_SIZE)}
            total={filteredExceptions.length}
            onPage={setPage}
          />
        </Card>
      )}

      {action && <ReconActionModal action={action} onClose={() => setAction(null)} onDone={load} companyId={companyId} accounts={accounts} />}
    </div>
  );
}

function ReconActionModal({
  action,
  onClose,
  onDone,
  companyId,
  accounts,
}: {
  action: { type: "reverse"; match: MatchRow; } | { type: "missing" | "manual"; tx: UnmatchedTx; };
  onClose: () => void;
  onDone: () => void;
  companyId: string;
  accounts: BankAccount[];
}) {
  const [note, setNote] = React.useState("");
  const [amount, setAmount] = React.useState("");
  const [payableId, setPayableId] = React.useState("");
  const [paymentId, setPaymentId] = React.useState("");
  const [method, setMethod] = React.useState("ACH");
  const [payables, setPayables] = React.useState<{ id: string; storeName: string; category: string; billingPeriod: string; description: string; outstandingCents: number; }[]>([]);
  const [payments, setPayments] = React.useState<{ id: string; reference: string; paymentDate: string; method: string; state: string; vendor: string | null; employee: string | null; amountCents: number; verifiedCents: number; bankAccountId: string | null; }[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (action.type === "reverse") return;
    const storeScope = action.type === "missing" ? action.tx.bankAccount.storeId ?? undefined : undefined;
    Promise.all([
      api.get<{ rows: { id: string; storeName: string; category: string; billingPeriod: string; description: string; outstandingCents: number; hasAmount: boolean; status: string; }[]; }>(
        `/api/payables${queryString({ companyId, storeId: storeScope, openOnly: "true", readyToPayOnly: "true", pageSize: 500 })}`,
      ),
      api.get<{ rows: { id: string; reference: string; paymentDate: string; method: string; state: string; vendor: string | null; employee: string | null; amountCents: number; verifiedCents: number; bankAccountId: string | null; }[]; }>(
        `/api/payments${queryString({ companyId, unreconciled: "true", pageSize: 500 })}`,
      ),
    ])
      .then(([p, pay]) => {
        setPayables(
          p.rows
            .filter((r) => r.hasAmount && r.outstandingCents > 0 && r.status !== "CANCELLED")
            .map((r) => ({
              id: r.id,
              storeName: r.storeName,
              category: r.category,
              billingPeriod: r.billingPeriod,
              description: r.description,
              outstandingCents: r.outstandingCents,
            })),
        );
        setPayments(
          pay.rows.filter(
            (r) =>
              r.state !== "REVERSED" &&
              r.state !== "FAILED" &&
              r.method !== "CASH" &&
              r.amountCents - r.verifiedCents > 0,
          ),
        );
      })
      .catch(() => undefined);
  }, [action, companyId]);

  const tx = action.type === "reverse" ? null : action.tx;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (action.type === "reverse") {
        if (note.trim().length < 3) throw new Error("A reversal reason is required");
        await api.post(`/api/reconciliation/matches/${action.match.id}/reverse`, { reason: note });
      } else if (action.type === "missing") {
        if (!payableId) throw new Error("Select the expense this bank payment covers");
        if (note.trim().length < 3) throw new Error("Review notes are required");
        await api.post("/api/reconciliation/missing-payment", {
          payableId,
          bankTransactionId: action.tx.id,
          amountCents: amount.trim() ? parseAmountToCents(amount) : undefined,
          method,
          notes: note,
        });
      } else {
        if (!paymentId) throw new Error("Select the payment to match");
        await api.post("/api/reconciliation/manual", {
          paymentId,
          bankTransactionId: action.tx.id,
          amountCents: amount.trim() ? parseAmountToCents(amount) : undefined,
          notes: note || undefined,
        });
      }
      onDone();
      toast.success(
        action.type === "reverse"
          ? "Match reversed"
          : action.type === "missing"
            ? "Payment recorded and matched"
            : "Payment matched",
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

  const title =
    action.type === "reverse" ? "Reverse match" : action.type === "missing" ? "Record missing payment" : "Manually match payment";

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      width="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant={action.type === "reverse" ? "danger" : "primary"} onClick={submit} loading={busy}>
            Confirm
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <Alert tone="error">{error}</Alert>}
        {action.type === "reverse" && (
          <Alert tone="warning">This removes the statement match and reopens the expense.</Alert>
        )}
        {tx && (
          <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm shadow-neu-inset">
            <p className="text-xs font-medium text-foreground">{formatDate(tx.transactionDate)} · {formatCents(tx.debitCents)}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{tx.description}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {tx.bankAccount.nickname} ••••{tx.bankAccount.last4} · remaining {formatCents(tx.debitCents - tx.reconciledCents)}
            </p>
          </div>
        )}

        {action.type === "missing" && (
          <>
            <Field label="Expense">
              <Select value={payableId} onChange={(e) => setPayableId(e.target.value)}>
                <option value="">Select an expense…</option>
                {payables.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.storeName} · {p.category} · {p.billingPeriod} · {p.description} · {formatCents(p.outstandingCents)}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Amount" hint="Optional · max remaining">
                <Input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0.00" />
              </Field>
              <Field label="Method">
                <Select value={method} onChange={(e) => setMethod(e.target.value)}>
                  {Object.entries(PAYMENT_METHOD_LABELS)
                    .filter(([value]) => value !== "CASH")
                    .map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                </Select>
              </Field>
            </div>
          </>
        )}

        {action.type === "manual" && (
          <>
            <Field label="Existing payment">
              <Select value={paymentId} onChange={(e) => setPaymentId(e.target.value)}>
                <option value="">Select a payment…</option>
                {payments
                  .filter(
                    (p) =>
                      !p.bankAccountId ||
                      (tx ? statementAccountIds(tx.bankAccount.id, tx.statement?.meta).includes(p.bankAccountId) : false),
                  )
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.reference} · {formatDate(p.paymentDate)} · {PAYMENT_METHOD_LABELS[p.method] ?? p.method}
                      {p.vendor || p.employee ? ` · ${p.vendor ?? p.employee}` : ""} · {formatCents(p.amountCents - p.verifiedCents)} unmatched
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label="Amount" hint="Optional · max matchable">
              <Input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0.00" />
            </Field>
          </>
        )}

        <Field label={action.type === "reverse" ? "Reason" : "Notes"}>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} className="min-h-[80px]" />
        </Field>
        {accounts.length === 0 && <p className="text-xs text-muted-foreground">No bank accounts added yet</p>}
      </div>
    </Modal>
  );
}
