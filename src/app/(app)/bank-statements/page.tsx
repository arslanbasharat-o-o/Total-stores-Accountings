"use client";

import { useRouter } from "next/navigation";
import { SavedImportFiles } from "@/components/imports/saved-import-files";

import { FilterBar, FilterDivider, FilterPanel, FilterSearch } from "@/components/filter-panel";
import * as React from "react";
import { api, formatApiError } from "@/lib/client";
import { useApp } from "@/components/providers";
import { OptionalPeriodPicker, type OptionalPeriodValue } from "@/components/period-picker";
import { STATUS_STYLES } from "@/lib/status";
import { ManualStatementModal } from "@/components/manual-statement-modal";
import { hasPermission } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { formatDate } from "@/lib/dates";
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
  LoadingBlock,
  Modal,
  Money,
  PageHeader,
  RowActions,
  Select,
  StatCard,
  StatusBadge,
  Table,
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

interface StatementRow {
  id: string;
  bankAccountId?: string;
  fileName: string;
  periodStart: string;
  periodEnd: string;
  openingBalanceCents: number | null;
  closingBalanceCents: number | null;
  status: string;
  uploadedAt: string;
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
  imported: number;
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
  notes: string | null;
  fileName: string;
  status: string;
  periodStart: string;
  periodEnd: string;
  openingBalanceCents: number | null;
  closingBalanceCents: number | null;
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
  const [bankAccountId, setBankAccountId] = React.useState("");
  const [addSource, setAddSource] = React.useState(false);
  const [sourceInstitution, setSourceInstitution] = React.useState("");
  const [sourceNickname, setSourceNickname] = React.useState("");
  const [sourceLast4, setSourceLast4] = React.useState("");
  const [sourceBusy, setSourceBusy] = React.useState(false);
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
    setBankAccountId(bankAccounts.find(account => account.id === filterBankAccountId && account.active !== false)?.id ?? bankAccounts.find(account => account.active !== false)?.id ?? "");
    setAddSource(false);
    setSourceInstitution("");
    setSourceNickname("");
    setSourceLast4("");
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

  const createSource = async () => {
    if (!companyId) return;
    setUploadError(null);
    setSourceBusy(true);
    try {
      const source = await api.post<BankAccountOption>("/api/bank-accounts", {
        companyId,
        institution: sourceInstitution.trim(),
        nickname: sourceNickname.trim(),
        last4: sourceLast4,
        type: "CHECKING",
      });
      setBankAccounts((current) => [...current, source]);
      setBankAccountId(source.id);
      setAddSource(false);
      toast.success("Bank account added");
    } catch (err) {
      setUploadError(formatApiError(err));
    } finally {
      setSourceBusy(false);
    }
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
    if (!bankAccountId || !files.length || !periodStart || !periodEnd) {
      setUploadError("Choose a bank account, statement files, and the start and end dates.");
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
          fd.append("bankAccountId", bankAccountId);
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
    setDetailLoading(true);
    try {
      setDetail(await api.get<StatementDetail>(`/api/statements/${id}`));
    } catch (err) {
      setDetailError(formatApiError(err));
    } finally {
      setDetailLoading(false);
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
        statement.bankAccountId === filterBankAccountId ||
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
              <Button variant="secondary" onClick={openUpload}>
                Upload statement
              </Button>
              <Button onClick={() => setManualOpen(true)}>
                Add statement
              </Button>
              {hasPermission(user, PERMISSIONS.RECONCILIATION_VIEW) && <Button variant="secondary" onClick={() => router.push(`/reconciliation${filterBankAccountId ? `?bankAccountId=${encodeURIComponent(filterBankAccountId)}` : ""}`)}>Find matches</Button>}
            </div>
          ) : undefined
        }
      />

      {error && (
        <Alert tone="error" className="mb-4">
          {error}
        </Alert>
      )}

      <div className="mb-6 flex flex-wrap items-center gap-2">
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

      {summary && (
        <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-5">
          <StatCard label="Statements" value={summary.statements} />
          <StatCard label="Transactions" value={summary.transactions} />
          <StatCard label="Matched" value={summary.reconciled} tone="success" />
          <StatCard label="Unmatched" value={summary.unreconciled} tone="warning" />
          <StatCard label="Accounts" value={summary.accounts} />
        </div>
      )}

      <div className="grid gap-4">
        <Card className="overflow-hidden">
          <CardHeader title="Uploaded statements" />
          {loading && !data ? (
            <LoadingBlock />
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
            <Table>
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
                    <Td className="whitespace-nowrap font-medium text-foreground">
                      {statement.bankAccount.nickname}
                    </Td>
                    <Td className="whitespace-nowrap text-xs text-muted-foreground">
                      {statement.bankAccount.institution}
                    </Td>
                    <Td className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                      ••••{statement.bankAccount.last4}
                    </Td>
                    <Td className="max-w-[300px]">
                      <FileName name={statement.fileName} className="text-foreground" />
                    </Td>
                    <Td>
                      <span className="whitespace-nowrap text-xs text-muted-foreground">
                        {formatDate(statement.periodStart)} – {formatDate(statement.periodEnd)}
                      </span>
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
                    <Td>
                      <StatusBadge status={statement.status} />
                    </Td>
                    <Td className="whitespace-nowrap text-xs text-muted-foreground">
                      {formatDate(statement.uploadedAt)}
                    </Td>
                    <Td className="whitespace-nowrap text-xs text-muted-foreground">
                      {statement.uploadedBy?.name ?? "—"}
                    </Td>
                    <Td align="right">
                      <div className="inline-flex" onClick={(event) => event.stopPropagation()}>
                        <RowActions label={`Open actions for ${statement.fileName}`}>
                          <DropdownMenuLabel>Statement actions</DropdownMenuLabel>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onSelect={() => void openDetail(statement.id)}>View statement</DropdownMenuItem>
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
                onClick={() => {
                  openUpload();
                  setAddSource(true);
                }}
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
          {uploadResults.some(entry => entry.result) && hasPermission(user, PERMISSIONS.RECONCILIATION_VIEW) && <Button variant="secondary" disabled={importBusy} onClick={() => router.push(`/reconciliation?bankAccountId=${encodeURIComponent(bankAccountId)}`)}>Find matches</Button>}
          <Button type="submit" form="statement-upload-form" loading={importBusy} loadingLabel={uploadProgress || "Uploading…"} disabled={importBusy || !files.length}>Upload statements</Button>
        </div>}
      >
        {uploadResults.length > 0 && <ul className="mb-4 space-y-2" aria-live="polite">
          {uploadResults.map((entry, index) => <li key={index}><Alert className="break-words" tone={entry.error ? "error" : entry.result?.savedForReview ? "warning" : "success"} title={entry.fileName}>
            {entry.error ?? (entry.result?.duplicateFile ? "Already uploaded. No duplicate transactions added." : `${entry.result?.imported ?? 0} transactions imported.${entry.result?.savedForReview ? ` ${entry.result.savedForReview} rows saved for review.` : ""}`)}
          </Alert></li>)}
        </ul>}
          <form id="statement-upload-form" onSubmit={runImport} className="min-w-0 space-y-4">
            {uploadError && <Alert tone="error">{uploadError}</Alert>}

            <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
              <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                  <Field label="Bank account">
                    <Select
                      disabled={importBusy}
                      value={bankAccountId}
                      onChange={(event) => setBankAccountId(event.target.value)}
                      required
                    >
                      <option value="">Choose an account</option>
                      {bankAccounts.filter(account => account.active !== false).map((account) => (
                        <option key={account.id} value={account.id}>
                          {account.nickname} · {account.institution} ••••{account.last4}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                {canAddSource && !addSource && (
                  <Button type="button" variant="secondary" className="h-11 shrink-0" onClick={() => setAddSource(true)} disabled={importBusy}>
                    Add account
                  </Button>
                )}
              </div>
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
            </div>

            {addSource && canAddSource && (
              <div className="rounded-lg border border-border bg-muted/20 p-4 shadow-neu-inset">
                <p className="mb-3 text-sm font-medium">New bank account</p>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Bank or card"><Input value={sourceInstitution} onChange={(event) => setSourceInstitution(event.target.value)} required /></Field>
                  <Field label="Account name"><Input value={sourceNickname} onChange={(event) => setSourceNickname(event.target.value)} placeholder="Main checking" required /></Field>
                  <Field label="Last 4 digits"><Input value={sourceLast4} onChange={(event) => setSourceLast4(event.target.value.replace(/\D/g, "").slice(0, 4))} inputMode="numeric" maxLength={4} required /></Field>
                </div>
                <div className="mt-3 flex justify-end gap-2">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setAddSource(false)} disabled={sourceBusy}>Cancel</Button>
                  <Button type="button" size="sm" onClick={() => void createSource()} loading={sourceBusy} disabled={sourceBusy || !sourceInstitution.trim() || !sourceNickname.trim() || sourceLast4.length !== 4}>Save account</Button>
                </div>
              </div>
            )}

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
        footer={<Button variant="secondary" onClick={closeDetail}>Close</Button>}
      >
        {detailLoading ? (
          <LoadingBlock label="Loading transactions…" />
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

            {detail.notes && <div><p className="text-xs font-medium text-muted-foreground">Notes</p><p className="mt-1 whitespace-pre-wrap text-sm">{detail.notes}</p></div>}

            {detail.transactions.length === 0 ? (
              <EmptyState title="No transactions" />
            ) : (
              <div className="overflow-hidden rounded-lg border border-border">
                <Table>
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
                    {detail.transactions.map((tx) => (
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
