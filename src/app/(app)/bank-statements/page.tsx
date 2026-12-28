"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { SavedImportFiles } from "@/components/imports/saved-import-files";

import { FilterBar, FilterDivider, FilterPanel, FilterSearch } from "@/components/filter-panel";
import * as React from "react";
import { api, downloadFile, formatApiError } from "@/lib/client";
import { useApp } from "@/components/providers";
import { OptionalPeriodPicker, type OptionalPeriodValue } from "@/components/period-picker";
import { STATUS_STYLES } from "@/lib/status";
import { ManualStatementModal } from "@/components/manual-statement-modal";
import { hasPermission } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { formatDate } from "@/lib/dates";
import { statementAccountIds } from "@/lib/statement-account-scope";
import {
  Alert,
  Button,
  Card,
  CardHeader,
  DatePicker,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  EmptyState,
  Field,
  FileName,
  Input,
  KpiSkeletonStrip,
  LoadingBar,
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
  Td,
  Textarea,
  Th,
  toast,
} from "@/components/ui";

interface BankAccountOption {
  id: string;
  nickname: string;
  institution: string;
  last4: string;
  type?: string;
  active?: boolean;
}

interface StatementMeta {
  reason?: string;
  accountPending?: boolean;
  accountIdentityNeedsReview?: boolean;
  combinedSource?: boolean;
  sourceAccountIds?: string[];
}

interface StatementRow {
  id: string;
  bankAccountId?: string;
  fileName: string;
  storedPath?: string | null;
  periodStart: string;
  periodEnd: string;
  openingBalanceCents: number | null;
  closingBalanceCents: number | null;
  status: string;
  uploadedAt: string;
  meta?: StatementMeta | null;
  _count: { transactions: number; };
  bankAccount: { nickname: string; institution: string; last4: string; };
  uploadedBy: { name: string; } | null;
}

interface CoverageAccount {
  id: string;
  nickname: string;
  institution: string;
  last4: string;
  type: string;
  covered: boolean;
  statements: unknown[];
  _count: { transactions: number; };
}

interface StatementsSummary {
  statements: number;
  transactions: number;
  reconciled: number;
  unreconciled: number;
  accounts: number;
}

interface StatementsResponse {
  statements: StatementRow[];
  coverage: CoverageAccount[];
  summary: StatementsSummary;
}

interface ImportResponse {
  accountPending?: boolean;
  imported: number;
  totalTransactions?: number;
  accountCount?: number;
  skippedDuplicates: number;
  duplicateFile: boolean;
  status: string;
  savedForReview?: number;
}

interface TransactionRow {
  id: string;
  transactionDate: string;
  description: string;
  debitCents: number;
  creditCents: number;
  status: string;
  matches: { status: string; payment: { reference: string; } | null; }[];
}

interface StatementDetail {
  id: string;
  notes: string | null;
  fileName: string;
  storedPath?: string | null;
  status: string;
  periodStart: string;
  periodEnd: string;
  openingBalanceCents: number | null;
  closingBalanceCents: number | null;
  meta?: StatementMeta | null;
  bankAccount: { nickname: string; };
  transactions: TransactionRow[];
}

function matchedReference(tx: TransactionRow): string {
  const active =
    tx.matches.find((match) => match.status === "CONFIRMED") ??
    tx.matches.find((match) => match.status === "SUGGESTED");
  return active?.payment?.reference ?? "—";
}

function amountCell(cents: number) {
  return cents > 0 ? <Money cents={cents} /> : <span className="text-muted-foreground">—</span>;
}

export default function BankStatementsPage() {
  const { companyId, user, refreshKey } = useApp();
  const router = useRouter();
  const canUpload = hasPermission(user, PERMISSIONS.STATEMENT_UPLOAD);
  const canAddSource = hasPermission(user, PERMISSIONS.BANKACCOUNT_MANAGE);
  const now = React.useMemo(() => new Date(), []);
  const [period, setPeriod] = React.useState<OptionalPeriodValue>(() => ({
    year: now.getFullYear(),
    month: now.getMonth() + 1,
  }));

  const [bankAccounts, setBankAccounts] = React.useState<BankAccountOption[]>([]);
  const [data, setData] = React.useState<StatementsResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");
  const [filterBankAccountId, setFilterBankAccountId] = React.useState("");
  const [filterStatus, setFilterStatus] = React.useState("");

  React.useEffect(() => {
    const preselected = new URLSearchParams(window.location.search).get("bankAccountId");
    if (preselected) setFilterBankAccountId(preselected);
  }, []);

  // Upload flow state.
  const [uploadOpen, setUploadOpen] = React.useState(false);
  const [manualOpen, setManualOpen] = React.useState(false);
  const [periodStart, setPeriodStart] = React.useState("");
  const [periodEnd, setPeriodEnd] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [files, setFiles] = React.useState<File[]>([]);
  const [fileInputKey, setFileInputKey] = React.useState(0);
  const [importBusy, setImportBusy] = React.useState(false);
  const [uploadError, setUploadError] = React.useState<string | null>(null);
  const [uploadResults, setUploadResults] = React.useState<{ fileName: string; result?: ImportResponse; error?: string }[]>([]);
  const [uploadProgress, setUploadProgress] = React.useState("");

  // Detail modal state.
  const [detailId, setDetailId] = React.useState<string | null>(null);
  const [detail, setDetail] = React.useState<StatementDetail | null>(null);
  const [detailLoading, setDetailLoading] = React.useState(false);
  const [detailError, setDetailError] = React.useState<string | null>(null);
  const [detailPage, setDetailPage] = React.useState(1);
  const [reprocessingId, setReprocessingId] = React.useState<string | null>(null);

  // Edit bank account state.
  const [editingAccount, setEditingAccount] = React.useState<CoverageAccount | null>(null);
  const [accountForm, setAccountForm] = React.useState({
    nickname: "",
    institution: "",
    last4: "",
    type: "CHECKING",
    active: true,
  });
  const [accountSaving, setAccountSaving] = React.useState(false);
  const [accountError, setAccountError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!companyId) return;
    api
      .get<BankAccountOption[]>(`/api/bank-accounts?companyId=${companyId}`)
      .then(setBankAccounts)
      .catch(() => setBankAccounts([]));
  }, [companyId]);

  const load = React.useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    try {
      const q = new URLSearchParams({ companyId });
      if (period.year) q.set("year", String(period.year));
      if (period.month) q.set("month", String(period.month));
      if (period.from) q.set("from", period.from);
      if (period.to) q.set("to", period.to);
      setData(await api.get<StatementsResponse>(`/api/statements?${q.toString()}`));
      setError(null);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [companyId, period.year, period.month, period.from, period.to]);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    if (refreshKey > 0) void load();
  }, [refreshKey, load]);

  const openUpload = () => {
    const fallbackYear = typeof period.year === "number" ? period.year : now.getFullYear();
    const fallbackMonth = typeof period.month === "number" ? period.month : now.getMonth() + 1;
    const monthPrefix = `${fallbackYear}-${String(fallbackMonth).padStart(2, "0")}`;
    setPeriodStart(`${monthPrefix}-01`);
    setPeriodEnd(`${monthPrefix}-${new Date(fallbackYear, fallbackMonth, 0).getDate()}`);
    setNotes("");
    setFiles([]);
    setUploadResults([]);
    setFileInputKey(key => key + 1);
    setUploadError(null);
    setUploadOpen(true);
  };

  const closeUpload = () => {
    if (importBusy) return;
    setUploadOpen(false);
    setUploadResults([]);
    setUploadError(null);
    setFiles([]);
  };

  const openEditAccount = (account: CoverageAccount) => {
    const matched = bankAccounts.find((item) => item.id === account.id);
    setEditingAccount(account);
    setAccountForm({
      nickname: account.nickname,
      institution: account.institution,
      last4: account.last4,
      type: account.type || "CHECKING",
      active: matched?.active ?? true,
    });
    setAccountError(null);
  };

  const saveAccount = async () => {
    if (!editingAccount || accountSaving) return;
    setAccountError(null);
    setAccountSaving(true);
    try {
      const updated = await api.patch<BankAccountOption>(`/api/bank-accounts/${editingAccount.id}`, {
        nickname: accountForm.nickname.trim(),
        institution: accountForm.institution.trim(),
        last4: accountForm.last4.trim(),
        type: accountForm.type,
        active: accountForm.active,
      });
      setBankAccounts((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      setEditingAccount(null);
      toast.success("Bank account updated");
      await load();
    } catch (err) {
      const msg = formatApiError(err);
      setAccountError(msg);
      toast.error(msg);
    } finally {
      setAccountSaving(false);
    }
  };

  const runImport = async (event: React.FormEvent) => {
    event.preventDefault();
    if (importBusy) return;
    setUploadError(null);
    if (!companyId || !files.length || !periodStart || !periodEnd) {
      setUploadError("Choose statement files and the start and end dates.");
      return;
    }
    if (periodEnd < periodStart) {
      setUploadError("Period end cannot be before period start.");
      return;
    }
    setImportBusy(true);
    setUploadResults([]);
    const failed: File[] = [];
    try {
      for (const [index, file] of files.entries()) {
        setUploadProgress(`Uploading ${index + 1} of ${files.length}`);
        try {
          const fd = new FormData();
          fd.append("companyId", companyId);
          fd.append("periodStart", periodStart);
          fd.append("periodEnd", periodEnd);
          fd.append("file", file);
          if (notes.trim()) fd.append("notes", notes.trim());
          const result = await api.upload<ImportResponse>("/api/statements/import", fd);
          setUploadResults(current => [...current, { fileName: file.name, result }]);
        } catch (err) {
          failed.push(file);
          setUploadResults(current => [...current, { fileName: file.name, error: formatApiError(err) }]);
        }
      }
      setFiles(failed);
      setFileInputKey(key => key + 1);
      await load();
      if (!failed.length) toast.success("Statements uploaded");
    } finally {
      setImportBusy(false);
      setUploadProgress("");
    }
  };

  const openDetail = async (id: string) => {
    setDetailId(id);
    setDetail(null);
    setDetailError(null);
    setDetailPage(1);
    setDetailLoading(true);
    try {
      setDetail(await api.get<StatementDetail>(`/api/statements/${id}`));
    } catch (err) {
      setDetailError(formatApiError(err));
    } finally {
      setDetailLoading(false);
    }
  };

  const reprocessStatement = async (id: string) => {
    if (reprocessingId) return;
    setReprocessingId(id);
    try {
      const result = await api.post<ImportResponse>(`/api/statements/${id}/reprocess`);
      const accountSummary = result.accountCount && result.accountCount > 1 ? ` across ${result.accountCount} accounts` : "";
      toast.success(`${result.imported} transactions imported${accountSummary}`);
      if (detailId === id) closeDetail();
      await load();
    } catch (err) {
      toast.error(formatApiError(err));
    } finally {
      setReprocessingId(null);
    }
  };

  const closeDetail = () => {
    setDetailId(null);
    setDetail(null);
    setDetailError(null);
  };

  if (!companyId) return <Alert tone="warning">This account is not linked to a company.</Alert>;

  const summary = data?.summary;
  const selectedFilterAccount = bankAccounts.find((a) => a.id === filterBankAccountId);
  const statusOptions = Array.from(new Set((data?.statements ?? []).map((s) => s.status)));
  const q = search.trim().toLowerCase();
  const filteredStatements = (data?.statements ?? []).filter((statement) => {
    if (filterBankAccountId) {
      const matchesAccount =
        statementAccountIds(statement.bankAccountId ?? "", statement.meta).includes(filterBankAccountId) ||
        (selectedFilterAccount
          ? statement.bankAccount.nickname === selectedFilterAccount.nickname &&
            statement.bankAccount.last4 === selectedFilterAccount.last4
          : false);
      if (!matchesAccount) return false;
    }
    if (filterStatus && statement.status !== filterStatus) return false;
    if (!q) return true;
    return (
      statement.fileName.toLowerCase().includes(q) ||
      statement.bankAccount.nickname.toLowerCase().includes(q) ||
      statement.bankAccount.institution.toLowerCase().includes(q) ||
      statement.bankAccount.last4.toLowerCase().includes(q) ||
      (statement.uploadedBy?.name ?? "").toLowerCase().includes(q)
    );
  });
  const hasFilters = Boolean(
    search ||
      filterBankAccountId ||
      filterStatus ||
      period.from ||
      period.year !== now.getFullYear() ||
      period.month !== now.getMonth() + 1,
  );
  const clearFilters = () => {
    const current = new Date();
    setSearch("");
    setFilterBankAccountId("");
    setFilterStatus("");
    setPeriod({ year: current.getFullYear(), month: current.getMonth() + 1 });
  };

  return (
    <div>
      <PageHeader
        title="Statements"
        actions={
          canUpload ? (
            <div className="flex flex-wrap items-center gap-2">
              {hasPermission(user, PERMISSIONS.RECONCILIATION_VIEW) && (
                <Button
                  variant="secondary"
                  onClick={() => router.push(`/reconciliation${filterBankAccountId ? `?bankAccountId=${encodeURIComponent(filterBankAccountId)}` : ""}`)}
                >
                  Find matches
                </Button>
              )}
              <Button variant="secondary" onClick={openUpload}>
                Upload statement
              </Button>
              <Button onClick={() => setManualOpen(true)}>
                <Plus className="h-4 w-4" strokeWidth={1.5} /> Add statement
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

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <FilterBar active={hasFilters} onClear={clearFilters}>
          <FilterSearch
            value={search}
            onChange={setSearch}
            placeholder="Search statements"
            ariaLabel="Search bank statements"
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
          <FilterDivider />
          <FilterPanel
            active={Boolean(filterBankAccountId || filterStatus)}
            onClear={() => {
              setFilterBankAccountId("");
              setFilterStatus("");
            }}
          >
            <Select
              value={filterBankAccountId}
              onChange={(e) => setFilterBankAccountId(e.target.value)}
              className="h-10 w-auto text-sm"
              aria-label="Filter statements by bank account"
            >
              <option value="">All bank accounts</option>
              {bankAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.nickname} ••••{a.last4}
                </option>
              ))}
            </Select>
            <Select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="h-10 w-auto text-sm"
              aria-label="Filter statements by status"
            >
              <option value="">All statuses</option>
              {(statusOptions.length > 0 ? statusOptions : ["IMPORTED", "NEEDS_REVIEW", "PROCESSING", "UPLOADED", "FAILED"]).map((st) => (
                <option key={st} value={st}>
                  {STATUS_STYLES[st]?.label ?? st.replaceAll("_", " ")}
                </option>
              ))}
            </Select>
          </FilterPanel>
        </FilterBar>
      </div>

      {loading && !data ? (
        <KpiSkeletonStrip count={5} />
      ) : summary ? (
        <div className="ui-kpi-grid mb-6 grid grid-cols-2 gap-4 lg:grid-cols-5 [&>*:last-child]:col-span-2 lg:[&>*:last-child]:col-span-1">
          <StatCard
            label="Statements"
            value={summary.statements}
            active={!filterStatus}
            onClick={() => setFilterStatus("")}
          />
          <StatCard
            label="Transactions"
            value={summary.transactions}
            onClick={() => document.getElementById("uploaded-statements-card")?.scrollIntoView({ behavior: "smooth", block: "start" })}
          />
          <StatCard
            label="Matched"
            value={summary.reconciled}
            tone="success"
            href="/reconciliation"
          />
          <StatCard
            label="Unmatched"
            value={summary.unreconciled}
            tone="warning"
            href="/reconciliation"
          />
          <StatCard label="Accounts" value={summary.accounts} href="/bank-accounts" />
        </div>
      ) : null}

      <div className="grid gap-4">
        <Card id="uploaded-statements-card" className="overflow-hidden">
          <LoadingBar active={loading && Boolean(data)} />
          <CardHeader title="Uploaded statements" />
          {loading && !data ? (
            <TableSkeleton rows={5} columns={8} showToolbar={false} />
          ) : filteredStatements.length === 0 ? (
            <EmptyState
              title={hasFilters && (data?.statements.length ?? 0) > 0 ? "No statements match these filters" : "No statements uploaded"}
              action={
                hasFilters && (data?.statements.length ?? 0) > 0 ? (
                  <Button variant="secondary" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : canUpload ? (
                  <Button onClick={openUpload}>
                    Upload statement
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <Table tableKey="statements" sheetTitle="Bank statements">
              <thead>
                <tr>
                  <Th>Account</Th>
                  <Th>Bank</Th>
                  <Th>Account #</Th>
                  <Th>File</Th>
                  <Th>Period</Th>
                  <Th align="right">Opening</Th>
                  <Th align="right">Closing</Th>
                  <Th align="right">Transactions</Th>
                  <Th>Status</Th>
                  <Th>Uploaded</Th>
                  <Th>Uploaded by</Th>
                  <Th align="right" className="w-16">Actions</Th>
                </tr>
              </thead>
              <tbody>
                {filteredStatements.map((statement) => (
                  <tr
                    key={statement.id}
                    className="cursor-pointer hover:bg-muted/40"
                    onClick={() => void openDetail(statement.id)}
                  >
                    <Td className="max-w-[200px] font-medium text-foreground">
                      {statement.bankAccount.nickname}
                    </Td>
                    <Td className="text-xs text-muted-foreground">
                      {statement.bankAccount.institution}
                    </Td>
                    <Td className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                      ••••{statement.bankAccount.last4}
                    </Td>
                    <Td className="max-w-[200px]">
                      <FileName name={statement.fileName} className="text-foreground" />
                    </Td>
                    <Td className="text-xs text-muted-foreground">
                      {formatDate(statement.periodStart)} – {formatDate(statement.periodEnd)}
                    </Td>
                    <Td align="right">
                      {statement.openingBalanceCents === null ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <Money cents={statement.openingBalanceCents} />
                      )}
                    </Td>
                    <Td align="right">
                      {statement.closingBalanceCents === null ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <Money cents={statement.closingBalanceCents} />
                      )}
                    </Td>
                    <Td align="right">{statement._count.transactions}</Td>
                    <Td className="whitespace-nowrap">
                      <StatusBadge status={statement.status} />
                    </Td>
                    <Td className="text-xs text-muted-foreground">
                      {formatDate(statement.uploadedAt)}
                    </Td>
                    <Td className="text-xs text-muted-foreground">
                      {statement.uploadedBy?.name ?? "—"}
                    </Td>
                    <Td align="right">
                      <div className="inline-flex" onClick={(event) => event.stopPropagation()}>
                        <RowActions label={`Open actions for ${statement.fileName}`}>
                          <DropdownMenuLabel>Statement actions</DropdownMenuLabel>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onSelect={() => void openDetail(statement.id)}>View statement</DropdownMenuItem>
                          {statement.storedPath && (
                            <DropdownMenuItem onSelect={() => void downloadFile(`/api/statements/${statement.id}/file`)}>
                              Download original
                            </DropdownMenuItem>
                          )}
                          {canUpload && statement.meta?.accountPending && (
                            <DropdownMenuItem
                              disabled={reprocessingId === statement.id}
                              onSelect={() => void reprocessStatement(statement.id)}
                            >
                              {reprocessingId === statement.id ? "Processing…" : "Process statement"}
                            </DropdownMenuItem>
                          )}
                        </RowActions>
                      </div>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>

        <Card className="overflow-hidden">
          <CardHeader
            title="Bank accounts"
            action={canAddSource ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => router.push("/bank-accounts")}
              >
                Add bank account
              </Button>
            ) : undefined}
          />
          {!data || data.coverage.length === 0 ? (
            <EmptyState title="No bank accounts used in this period" />
          ) : (
            <ul className="grid grid-cols-1 gap-3 p-5 sm:grid-cols-2 xl:grid-cols-3">
              {data.coverage.map((account) => (
                <li key={account.id} className="flex min-w-0 items-start justify-between gap-3 rounded-lg border border-border p-4">
                  <div className="min-w-0">
                    <p className="break-words text-sm font-medium text-foreground">{account.nickname}</p>
                    <p className="break-words text-xs text-muted-foreground">
                      {account.institution} ••••{account.last4} · {account.type.toLowerCase().replaceAll("_", " ")}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                      {account._count.transactions} {account._count.transactions === 1 ? "transaction" : "transactions"}
                      {account.statements.length > 0 ? ` · ${account.statements.length} ${account.statements.length === 1 ? "statement" : "statements"}` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-xs font-medium">
                      <StatusBadge status={account.covered ? "COVERED" : "MISSING"} />
                    </span>
                    {canAddSource && (
                      <RowActions label={`Open actions for ${account.nickname}`}>
                        <DropdownMenuLabel>Bank account actions</DropdownMenuLabel>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={() => openEditAccount(account)}>Edit account</DropdownMenuItem>
                      </RowActions>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* Upload modal */}
      <Modal
        open={uploadOpen}
        onClose={closeUpload}
        title="Upload statements"
        width="lg"
        footer={<div className="flex w-full flex-wrap items-center justify-end gap-2">
          <Button variant="secondary" onClick={closeUpload} disabled={importBusy}>Done</Button>
          {uploadResults.some(entry => entry.result) && hasPermission(user, PERMISSIONS.RECONCILIATION_VIEW) && <Button variant="secondary" disabled={importBusy} onClick={() => router.push("/reconciliation")}>Find matches</Button>}
          <Button type="submit" form="statement-upload-form" loading={importBusy} loadingLabel={uploadProgress || "Uploading…"} disabled={importBusy || !files.length}>Upload statements</Button>
        </div>}
      >
        {uploadResults.length > 0 && <ul className="mb-4 space-y-2" aria-live="polite">
          {uploadResults.map((entry, index) => {
            const res = entry.result;
            const tone = entry.error
              ? "error"
              : res?.savedForReview || res?.accountPending || res?.status === "NEEDS_REVIEW"
                ? "warning"
                : "success";
            let message = entry.error ?? "";
            if (!entry.error && res) {
              if (res.duplicateFile) {
                message = "Already uploaded. No duplicate transactions added.";
              } else if (res.accountPending) {
                message = "File uploaded. Account could not be uniquely identified; the original is saved for review.";
              } else if (res.accountCount && res.accountCount > 1) {
                message = `${res.imported} transactions imported across ${res.accountCount} accounts.${res.skippedDuplicates ? ` ${res.skippedDuplicates} duplicates skipped.` : ""}${res.status === "NEEDS_REVIEW" ? " Some accounts need review." : ""}`;
              } else {
                message = `${res.imported} transactions imported.${res.skippedDuplicates ? ` ${res.skippedDuplicates} duplicates skipped.` : ""}${res.savedForReview ? ` ${res.savedForReview} rows saved for review.` : ""}`;
              }
            }
            return (
              <li key={index}>
                <Alert className="break-words" tone={tone} title={entry.fileName}>
                  {message}
                </Alert>
              </li>
            );
          })}
        </ul>}
          <form id="statement-upload-form" onSubmit={runImport} className="min-w-0 space-y-4">
            {uploadError && <Alert tone="error">{uploadError}</Alert>}

              <Field label="Statement files" hint="CSV, XLSX, or PDF">
                <Input
                  key={fileInputKey}
                  type="file"
                  multiple
                  disabled={importBusy}
                  accept=".csv,.xlsx,.pdf"
                  className="py-1.5 file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1 file:text-xs file:font-medium file:text-foreground"
                  onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
                  required={!files.length}
                />
                {files.length > 0 && <p className="mt-2 break-words text-xs text-muted-foreground">{files.map(file => file.name).join(", ")}</p>}
              </Field>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Period start">
                <DatePicker disabled={importBusy} value={periodStart} onChange={setPeriodStart} required />
              </Field>
              <Field label="Period end">
                <DatePicker disabled={importBusy} value={periodEnd} onChange={setPeriodEnd} required />
              </Field>
            </div>

            <Field label="Notes" hint="Optional">
              <Textarea maxLength={2000} disabled={importBusy} value={notes} onChange={(event) => setNotes(event.target.value)} />
            </Field>
          </form>
        {uploadOpen && <SavedImportFiles companyId={companyId} kind="statements" refreshKey={uploadResults.length} />}
      </Modal>

      {/* Statement detail modal */}
      <Modal
        open={detailId !== null}
        onClose={closeDetail}
        title={detail ? <FileName name={detail.fileName} className="text-foreground" /> : "Statement detail"}
        width="xl"
        footer={
          <>
            {canUpload && detail?.meta?.accountPending && detailId && (
              <Button
                variant="primary"
                loading={reprocessingId === detailId}
                loadingLabel="Processing…"
                onClick={() => void reprocessStatement(detailId)}
              >
                Process statement
              </Button>
            )}
            {detail?.storedPath && detailId && (
              <Button variant="secondary" onClick={() => void downloadFile(`/api/statements/${detailId}/file`)}>
                Download original
              </Button>
            )}
            <Button variant="secondary" onClick={closeDetail}>Close</Button>
          </>
        }
      >
        {detailLoading ? (
          <div className="rounded-xl border border-border overflow-hidden">
            <TableSkeleton rows={4} columns={4} showToolbar={false} />
          </div>
        ) : detailError ? (
          <Alert tone="error">{detailError}</Alert>
        ) : detail ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <div>
                <p className="text-xs font-medium text-muted-foreground">Source</p>
                <p className="mt-1">{detail.bankAccount.nickname}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Period</p>
                <p className="mt-1">{formatDate(detail.periodStart)} – {formatDate(detail.periodEnd)}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Opening</p>
                <p className="mt-1">
                  {detail.openingBalanceCents === null ? (
                    <span className="text-muted-foreground">—</span>
                  ) : (
                    <Money cents={detail.openingBalanceCents} />
                  )}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Closing</p>
                <p className="mt-1">
                  {detail.closingBalanceCents === null ? (
                    <span className="text-muted-foreground">—</span>
                  ) : (
                    <Money cents={detail.closingBalanceCents} />
                  )}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Transactions</p>
                <p className="mt-1 text-sm font-medium tabular-nums text-foreground">{detail.transactions.length}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Status</p>
                <p className="mt-1">
                  <StatusBadge status={detail.status} />
                </p>
              </div>
            </div>

            {(detail.meta?.accountPending || detail.meta?.accountIdentityNeedsReview || detail.meta?.reason) && (
              <Alert tone="warning">
                {detail.meta?.reason ??
                  (detail.meta?.accountIdentityNeedsReview
                    ? "Multiple saved bank accounts share these last 4 digits with conflicting full account numbers. Review before confirming matches."
                    : "Account identification is pending.")}
              </Alert>
            )}

            {detail.notes && <div><p className="text-xs font-medium text-muted-foreground">Notes</p><p className="mt-1 whitespace-pre-wrap text-sm">{detail.notes}</p></div>}

            {detail.transactions.length === 0 ? (
              <EmptyState title="No transactions" />
            ) : (
              <div className="overflow-hidden rounded-lg border border-border">
                <Table scrollClassName="max-h-[45vh] overflow-y-auto">
                  <thead>
                    <tr>
                      <Th>Date</Th>
                      <Th>Description</Th>
                      <Th align="right">Debit</Th>
                      <Th align="right">Credit</Th>
                      <Th>Status</Th>
                      <Th>Matched payment</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.transactions.slice((detailPage - 1) * 50, detailPage * 50).map((tx) => (
                      <tr key={tx.id} className="hover:bg-muted/40">
                        <Td>
                          <span className="whitespace-nowrap text-xs">{formatDate(tx.transactionDate)}</span>
                        </Td>
                        <Td>
                          <span className="line-clamp-2 max-w-[300px] break-words hyphens-auto text-pretty text-foreground">{tx.description}</span>
                        </Td>
                        <Td align="right">{amountCell(tx.debitCents)}</Td>
                        <Td align="right">{amountCell(tx.creditCents)}</Td>
                        <Td>
                          <StatusBadge status={tx.status} />
                        </Td>
                        <Td>
                          <span className="text-xs text-muted-foreground">{matchedReference(tx)}</span>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                <Pagination
                  page={detailPage}
                  pageCount={Math.ceil(detail.transactions.length / 50)}
                  total={detail.transactions.length}
                  onPage={setDetailPage}
                />
              </div>
            )}
          </div>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(editingAccount)}
        onClose={() => !accountSaving && setEditingAccount(null)}
        title={editingAccount ? `Edit ${editingAccount.nickname}` : "Edit bank account"}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditingAccount(null)} disabled={accountSaving}>
              Cancel
            </Button>
            <Button onClick={saveAccount} loading={accountSaving} loadingLabel="Saving…">
              Save changes
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {accountError && <Alert tone="error">{accountError}</Alert>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Nickname">
              <Input
                value={accountForm.nickname}
                onChange={(e) => setAccountForm((f) => ({ ...f, nickname: e.target.value }))}
                maxLength={120}
              />
            </Field>
            <Field label="Institution">
              <Input
                value={accountForm.institution}
                onChange={(e) => setAccountForm((f) => ({ ...f, institution: e.target.value }))}
                maxLength={120}
              />
            </Field>
            <Field label="Last 4 digits">
              <Input
                value={accountForm.last4}
                onChange={(e) => setAccountForm((f) => ({ ...f, last4: e.target.value.replace(/\D/g, "").slice(0, 4) }))}
                maxLength={4}
              />
            </Field>
            <Field label="Account type">
              <Select value={accountForm.type} onChange={(e) => setAccountForm((f) => ({ ...f, type: e.target.value }))}>
                <option value="CHECKING">Checking</option>
                <option value="SAVINGS">Savings</option>
                <option value="CREDIT_CARD">Credit card</option>
                <option value="DEBIT_CARD">Debit card</option>
                <option value="OTHER">Other</option>
              </Select>
            </Field>
          </div>
          <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={accountForm.active}
              onChange={(e) => setAccountForm((f) => ({ ...f, active: e.target.checked }))}
              className="size-4 rounded border-border accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            Active account
          </label>
        </div>
      </Modal>

      <ManualStatementModal
        open={manualOpen}
        onClose={() => setManualOpen(false)}
        onDone={load}
        bankAccounts={bankAccounts}
      />
    </div>
  );
}
