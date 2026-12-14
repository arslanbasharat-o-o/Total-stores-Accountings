"use client";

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
import { centsToMajorString, parseAmountToCents } from "@/lib/money";
import { formatDate, toDateInput } from "@/lib/dates";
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
  StepProgress,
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

interface PreviewRow {
  index: number;
  transactionDate: string | null;
  description: string;
  debitCents: number;
  creditCents: number;
  balanceCents?: number | null;
  errors: string[];
}

interface StatementPreview {
  rows: PreviewRow[];
  validCount: number;
  errorCount: number;
  duplicateCount: number;
  totalDebitsCents: number;
  totalCreditsCents: number;
  balanceMismatchCents: number | null;
  warnings: string[];
}

interface PreviewResponse {
  fileName: string;
  headers: string[];
  sampleRows: unknown[][];
  mapping: Record<string, number>;
  mappingError?: string | null;
  aiAssisted?: boolean;
  aiPreviewToken?: string;
  aiNotice?: string;
  openingBalanceCents?: number | null;
  closingBalanceCents?: number | null;
  preview: StatementPreview;
}

interface ImportResponse {
  imported: number;
  skippedDuplicates: number;
  duplicateFile: boolean;
  status: string;
  matching?: { autoConfirmed: number; suggested: number } | null;
  matchingError?: string | null;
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
  fileName: string;
  status: string;
  periodStart: string;
  periodEnd: string;
  openingBalanceCents: number | null;
  closingBalanceCents: number | null;
  bankAccount: { nickname: string; };
  transactions: TransactionRow[];
}

const STATEMENT_MAPPING_FIELDS = [
  { key: "date", label: "Transaction date", required: true },
  { key: "postingDate", label: "Posting date" },
  { key: "description", label: "Description", required: true },
  { key: "debit", label: "Debit / money out" },
  { key: "credit", label: "Credit / money in" },
  { key: "amount", label: "Signed amount" },
  { key: "direction", label: "Debit or credit direction" },
  { key: "type", label: "Debit / credit type" },
  { key: "balance", label: "Running balance" },
  { key: "checkNumber", label: "Check number" },
  { key: "reference", label: "Transaction reference" },
] as const;

function mappingsMatch(a: Record<string, number>, b: Record<string, number>) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) => a[key] === b[key]);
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

function statementCell(value: unknown) {
  if (value === null || value === undefined || value === "") return "—";
  if (value instanceof Date) return formatDate(value);
  if (typeof value === "object") {
    const object = value as { text?: unknown; result?: unknown; richText?: { text?: string }[] };
    if (Array.isArray(object.richText)) return object.richText.map((part) => part.text ?? "").join("");
    if (object.text !== undefined) return String(object.text ?? "");
    if (object.result !== undefined) return String(object.result ?? "");
  }
  return String(value);
}

export default function BankStatementsPage() {
  const { companyId, user, refreshKey } = useApp();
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
  const [step, setStep] = React.useState<"form" | "preview">("form");
  const [bankAccountId, setBankAccountId] = React.useState("");
  const [addSource, setAddSource] = React.useState(false);
  const [sourceInstitution, setSourceInstitution] = React.useState("");
  const [sourceNickname, setSourceNickname] = React.useState("");
  const [sourceLast4, setSourceLast4] = React.useState("");
  const [sourceBusy, setSourceBusy] = React.useState(false);
  const [periodStart, setPeriodStart] = React.useState("");
  const [periodEnd, setPeriodEnd] = React.useState("");
  const [opening, setOpening] = React.useState("");
  const [closing, setClosing] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [file, setFile] = React.useState<File | null>(null);
  const [previewData, setPreviewData] = React.useState<PreviewResponse | null>(null);
  const [mapping, setMapping] = React.useState<Record<string, number>>({});
  const [previewBusy, setPreviewBusy] = React.useState(false);
  const [importBusy, setImportBusy] = React.useState(false);
  const [uploadError, setUploadError] = React.useState<string | null>(null);
  const [importResult, setImportResult] = React.useState<ImportResponse | null>(null);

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

  const applyDetectedStatementDetails = (statementPreview: StatementPreview) => {
    const validRows = statementPreview.rows.filter((row) => row.transactionDate && row.errors.length === 0);
    const datedRows = validRows
      .map((row) => ({ row, time: new Date(row.transactionDate!).getTime() }))
      .filter(({ time }) => Number.isFinite(time))
      .sort((a, b) => a.time - b.time);
    if (datedRows.length) {
      setPeriodStart(toDateInput(new Date(datedRows[0].time)));
      setPeriodEnd(toDateInput(new Date(datedRows[datedRows.length - 1].time)));
    }
    const balancedRows = datedRows.filter(({ row }) => row.balanceCents !== null && row.balanceCents !== undefined);
    if (balancedRows.length) {
      const first = balancedRows[0].row;
      const last = balancedRows[balancedRows.length - 1].row;
      setOpening((current) => current.trim() || centsToMajorString((first.balanceCents ?? 0) - first.creditCents + first.debitCents));
      setClosing((current) => current.trim() || centsToMajorString(last.balanceCents ?? 0));
    }
  };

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
    setStep("form");
    setBankAccountId(bankAccounts[0]?.id ?? "");
    setAddSource(false);
    setSourceInstitution("");
    setSourceNickname("");
    setSourceLast4("");
    setPeriodStart(toDateInput(new Date(fallbackYear, fallbackMonth - 1, 1)));
    setPeriodEnd(toDateInput(new Date(fallbackYear, fallbackMonth, 0)));
    setOpening("");
    setClosing("");
    setNotes("");
    setFile(null);
    setPreviewData(null);
    setMapping({});
    setImportResult(null);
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
    if (previewBusy || importBusy) return;
    setUploadOpen(false);
    setPreviewData(null);
    setMapping({});
    setImportResult(null);
    setUploadError(null);
    setFile(null);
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

  const buildBaseForm = (): FormData => {
    const fd = new FormData();
    fd.append("bankAccountId", bankAccountId);
    if (opening.trim()) fd.append("openingBalanceCents", String(parseAmountToCents(opening)));
    if (closing.trim()) fd.append("closingBalanceCents", String(parseAmountToCents(closing)));
    if (Object.keys(mapping).length) fd.append("mapping", JSON.stringify(mapping));
    if (previewData?.aiPreviewToken) fd.append("aiPreviewToken", previewData.aiPreviewToken);
    return fd;
  };

  const runPreview = async (event: React.FormEvent) => {
    event.preventDefault();
    setUploadError(null);
    if (!bankAccountId) {
      setUploadError("Choose a bank account.");
      return;
    }
    if (!file) {
      setUploadError("Choose a statement file to upload.");
      return;
    }

    setPreviewBusy(true);
    try {
      const fd = buildBaseForm();
      fd.append("file", file);
      const result = await api.upload<PreviewResponse>("/api/statements/preview", fd);
      setPreviewData(result);
      setMapping(result.mapping);
      if (!opening.trim() && result.openingBalanceCents !== null && result.openingBalanceCents !== undefined) setOpening(centsToMajorString(result.openingBalanceCents));
      if (!closing.trim() && result.closingBalanceCents !== null && result.closingBalanceCents !== undefined) setClosing(centsToMajorString(result.closingBalanceCents));
      applyDetectedStatementDetails(result.preview);
      setStep("preview");
    } catch (err) {
      setUploadError(formatApiError(err));
    } finally {
      setPreviewBusy(false);
    }
  };

  const updateMappingPreview = async () => {
    if (!file || !bankAccountId) return;
    setUploadError(null);
    setPreviewBusy(true);
    try {
      const fd = buildBaseForm();
      fd.append("file", file);
      fd.append("mapping", JSON.stringify(mapping));
      const result = await api.upload<PreviewResponse>("/api/statements/preview", fd);
      setPreviewData(result);
      setMapping(result.mapping);
      if (!opening.trim() && result.openingBalanceCents !== null && result.openingBalanceCents !== undefined) setOpening(centsToMajorString(result.openingBalanceCents));
      if (!closing.trim() && result.closingBalanceCents !== null && result.closingBalanceCents !== undefined) setClosing(centsToMajorString(result.closingBalanceCents));
      applyDetectedStatementDetails(result.preview);
      if (result.mappingError) setUploadError(result.mappingError);
    } catch (err) {
      setUploadError(formatApiError(err));
    } finally {
      setPreviewBusy(false);
    }
  };

  const runImport = async () => {
    setUploadError(null);
    if (!file) {
      setUploadError("Choose a statement file to upload.");
      return;
    }
    if (!periodStart || !periodEnd) {
      setUploadError("Statement period start and end are required.");
      return;
    }
    if (periodEnd < periodStart) {
      setUploadError("Period end cannot be before period start.");
      return;
    }

    setImportBusy(true);
    try {
      const fd = buildBaseForm();
      fd.append("periodStart", periodStart);
      fd.append("periodEnd", periodEnd);
      fd.append("file", file);
      fd.append("mapping", JSON.stringify(mapping));
      if (notes.trim()) fd.append("notes", notes.trim());
      const result = await api.upload<ImportResponse>("/api/statements/import", fd);
      setImportResult(result);
      if (result.savedForReview) toast.warning(`${result.savedForReview} rows saved for review`);
      else toast.success(
        result.duplicateFile
          ? "Statement file already imported"
          : `Imported ${result.imported} ${result.imported === 1 ? "transaction" : "transactions"}${result.matching ? ` · ${result.matching.autoConfirmed} matched, ${result.matching.suggested} to review` : ""}`,
      );
      void load();
    } catch (err) {
      const msg = formatApiError(err);
      setUploadError(msg);
      toast.error(msg);
    } finally {
      setImportBusy(false);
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
  const preview = previewData?.preview;
  const mappingDirty = Boolean(previewData && !mappingsMatch(mapping, previewData.mapping));
  const missingMapping = mapping.date === undefined || mapping.description === undefined || (mapping.debit === undefined && mapping.credit === undefined && mapping.amount === undefined);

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
        title="Upload a statement"
        width="xl"
        footer={
          importResult ? (
            <Button onClick={closeUpload}>Done</Button>
          ) : step === "preview" ? (
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  setStep("form");
                  setUploadError(null);
                }}
                disabled={importBusy}
              >
                Change details
              </Button>
              {(mappingDirty || previewData?.mappingError) && (
                <Button variant="secondary" onClick={updateMappingPreview} loading={previewBusy} disabled={previewBusy || missingMapping}>
                  Update preview
                </Button>
              )}
              <Button onClick={runImport} loading={importBusy} disabled={importBusy || previewBusy || mappingDirty || missingMapping}>
                {preview?.validCount === 0 ? "Save for review" : `Import ${preview ? `${preview.validCount} ${preview.validCount === 1 ? "transaction" : "transactions"}` : "transactions"}`}
              </Button>
            </>
          ) : (
            <>
              <Button variant="secondary" onClick={closeUpload} disabled={previewBusy}>
                Cancel
              </Button>
              <Button type="submit" form="statement-upload-form" loading={previewBusy} disabled={previewBusy}>
                Preview
              </Button>
            </>
          )
        }
      >
        <StepProgress step={importResult ? 3 : step === "preview" ? 2 : 1} total={3} label={importResult ? "Import complete" : step === "preview" ? "Review transactions" : "Add statement details"} />
        {uploadOpen && <SavedImportFiles companyId={companyId} kind="statements" file={importResult ? null : file} refreshKey={importResult ? 1 : 0} />}
        {importResult ? (
          <div className="space-y-4">
            <Alert tone={importResult.duplicateFile || importResult.savedForReview ? "warning" : "success"} title={importResult.duplicateFile ? "File already imported" : importResult.imported === 0 && importResult.savedForReview ? "Saved for review" : "Statement imported"}>
              {importResult.duplicateFile
                ? "This exact file was already imported for the selected source. No duplicate transactions were created."
                : `${importResult.imported} ${importResult.imported === 1 ? "transaction" : "transactions"} imported, ${importResult.skippedDuplicates} ${importResult.skippedDuplicates === 1 ? "duplicate" : "duplicates"} skipped.`}
            </Alert>
            {Boolean(importResult.savedForReview) && <Alert tone="warning">{importResult.savedForReview} rows were saved for review. Complete the missing details before importing them.</Alert>}
            {importResult.matchingError && <Alert tone="warning" title="Matching did not finish">{importResult.matchingError}</Alert>}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div>
                <p className="text-xs font-medium text-muted-foreground">Imported</p>
                <p className="mt-1 text-lg font-medium tabular-nums text-foreground">{importResult.imported}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Skipped duplicates</p>
                <p className="mt-1 text-lg font-medium tabular-nums text-foreground">{importResult.skippedDuplicates}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Status</p>
                <p className="mt-1 text-sm font-medium text-foreground"><StatusBadge status={importResult.status} /></p>
              </div>
            </div>
          </div>
        ) : step === "preview" && previewData && preview ? (
          <div className="space-y-4">
            {uploadError && <Alert tone="error">{uploadError}</Alert>}
            {previewData.mappingError && <Alert tone="warning">{previewData.mappingError}</Alert>}
            {previewData.aiAssisted && <Alert tone="warning">Review the extracted dates, amounts, and debit or credit direction before importing.</Alert>}
            {previewData.aiNotice && !previewData.aiAssisted && <Alert tone="info">{previewData.aiNotice}</Alert>}
            <section className="space-y-3 border-b border-border/60 pb-4">
              <h3 className="text-sm font-medium text-foreground">Match the statement columns</h3>
              <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
                {STATEMENT_MAPPING_FIELDS.map((field) => (
                  <Field key={field.key} label={field.label} hint={"required" in field && field.required ? "Required" : undefined}>
                    <Select
                      value={mapping[field.key] === undefined ? "" : String(mapping[field.key])}
                      onChange={(event) => setMapping((current) => {
                        const next = { ...current };
                        if (event.target.value === "") delete next[field.key];
                        else next[field.key] = Number(event.target.value);
                        return next;
                      })}
                    >
                      <option value="">Not in this sheet</option>
                      {previewData.headers.map((header, index) => <option key={`${index}-${header}`} value={index}>{header || `Column ${index + 1}`}</option>)}
                    </Select>
                  </Field>
                ))}
              </div>
              {mappingDirty && <Alert tone="info">The preview uses the previous column matches. Update the preview before importing.</Alert>}
            </section>
            {previewData.sampleRows.length > 0 && (
              <section className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">Sample from the uploaded file</p>
                <div className="max-h-48 overflow-auto rounded-lg border border-border">
                  <Table>
                    <thead><tr>{previewData.headers.map((header, index) => <Th key={`${index}-${header}`}>{header || `Column ${index + 1}`}</Th>)}</tr></thead>
                    <tbody>{previewData.sampleRows.map((row, rowIndex) => (
                      <tr key={rowIndex}>{previewData.headers.map((_, columnIndex) => {
                        const cell = statementCell(row[columnIndex]);
                        return <Td key={columnIndex} className="max-w-48 truncate text-xs"><span title={String(cell ?? "")}>{cell}</span></Td>;
                      })}</tr>
                    ))}</tbody>
                  </Table>
                </div>
              </section>
            )}
            {preview.warnings.length > 0 && (
              <Alert tone="warning" title="Warnings">
                <ul className="list-disc space-y-1 pl-4">
                  {preview.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              </Alert>
            )}

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <div>
                <p className="text-xs font-medium text-muted-foreground">Valid</p>
                <p className="mt-1 text-lg font-medium tabular-nums text-success">{preview.validCount}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Errors</p>
                <p className="mt-1 text-lg font-medium tabular-nums text-danger">{preview.errorCount}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Duplicates</p>
                <p className="mt-1 text-lg font-medium tabular-nums text-warning">{preview.duplicateCount}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Debits</p>
                <p className="mt-1 text-sm font-medium">
                  <Money cents={preview.totalDebitsCents} />
                </p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Credits</p>
                <p className="mt-1 text-sm font-medium">
                  <Money cents={preview.totalCreditsCents} />
                </p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Balance diff</p>
                <p className="mt-1 text-sm font-medium">
                  {preview.balanceMismatchCents === null ? (
                    <span className="text-muted-foreground">—</span>
                  ) : (
                    <Money cents={preview.balanceMismatchCents} />
                  )}
                </p>
              </div>
            </div>

            <div className="max-h-80 overflow-y-auto rounded-lg border border-border">
              <Table>
                <thead>
                  <tr>
                    <Th>Date</Th>
                    <Th>Description</Th>
                    <Th align="right">Debit</Th>
                    <Th align="right">Credit</Th>
                    <Th>Errors</Th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((row) => (
                    <tr key={row.index} className={row.errors.length > 0 ? "bg-destructive/5" : "hover:bg-muted/40"}>
                      <Td>
                        <span className="whitespace-nowrap text-xs">{formatDate(row.transactionDate)}</span>
                      </Td>
                      <Td>
                        <span className="line-clamp-2 max-w-[320px] break-words hyphens-auto text-pretty text-foreground">{row.description}</span>
                      </Td>
                      <Td align="right">{amountCell(row.debitCents)}</Td>
                      <Td align="right">{amountCell(row.creditCents)}</Td>
                      <Td>
                        {row.errors.length === 0 ? (
                          <span className="text-xs text-success">OK</span>
                        ) : (
                          <span className="text-xs text-danger">{row.errors.join("; ")}</span>
                        )}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          </div>
        ) : (
          <form id="statement-upload-form" onSubmit={runPreview} className="space-y-4">
            {uploadError && <Alert tone="error">{uploadError}</Alert>}

            <div className="grid items-start gap-3 sm:grid-cols-2">
              <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                  <Field label="Bank account">
                    <Select
                      value={bankAccountId}
                      onChange={(event) => setBankAccountId(event.target.value)}
                      required
                    >
                      <option value="">Choose an account</option>
                      {bankAccounts.map((account) => (
                        <option key={account.id} value={account.id}>
                          {account.nickname} · {account.institution} ••••{account.last4}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                {canAddSource && !addSource && (
                  <Button type="button" variant="secondary" className="h-11 shrink-0" onClick={() => setAddSource(true)}>
                    Add account
                  </Button>
                )}
              </div>
              <Field label="Statement" hint="CSV, XLSX, or PDF">
                <Input
                  type="file"
                  accept=".csv,.xlsx,.pdf"
                  className="py-1.5 file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1 file:text-xs file:font-medium file:text-foreground"
                  onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                  required
                />
              </Field>
            </div>

            <p className="text-xs leading-5 text-muted-foreground">
              Check every date, amount, and debit or credit direction against the original file before importing.
            </p>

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

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Period start">
                <DatePicker value={periodStart} onChange={setPeriodStart} required />
              </Field>
              <Field label="Period end">
                <DatePicker value={periodEnd} onChange={setPeriodEnd} required />
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Opening balance" hint="Optional">
                <Input
                  value={opening}
                  onChange={(event) => setOpening(event.target.value)}
                  inputMode="decimal"
                  placeholder="0.00"
                />
              </Field>
              <Field label="Closing balance" hint="Optional">
                <Input
                  value={closing}
                  onChange={(event) => setClosing(event.target.value)}
                  inputMode="decimal"
                  placeholder="0.00"
                />
              </Field>
            </div>

            <Field label="Notes" hint="Optional">
              <Textarea value={notes} onChange={(event) => setNotes(event.target.value)} />
            </Field>
          </form>
        )}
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
          <div className="grid gap-3 sm:grid-cols-2">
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
