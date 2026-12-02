"use client";

import * as React from "react";
import { Download, Search, Upload } from "lucide-react";
import { api, downloadFile, formatApiError, queryString } from "@/lib/client";
import { formatCents } from "@/lib/money";
import { formatDate, MONTH_NAMES } from "@/lib/dates";
import { PERMISSIONS } from "@/lib/constants";
import { hasPermission } from "@/lib/auth/access";
import { useApp } from "@/components/providers";
import { OptionalPeriodPicker, PeriodPicker } from "@/components/period-picker";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  FileName,
  Input,
  LoadingBlock,
  Modal,
  Money,
  PageHeader,
  Select,
  StatCard,
  StatusBadge,
  StepProgress,
  Table,
  Td,
  Th,
  toast,
} from "@/components/ui";

interface SalaryRecord {
  id: string;
  periodYear: number;
  periodMonth: number;
  netSalaryCents: number;
  status: string;
  employee: { id: string; name: string; status: string; };
  store: { id: string; name: string; };
  payable: { id: string; paymentStatus: string; bankStatus: string; totalAmountCents: number; paidCents: number; } | null;
}

interface SalaryImport {
  id: string;
  fileName: string;
  periodYear: number;
  periodMonth: number;
  status: string;
  createdAt: string;
  uploadedBy: { name: string; email: string; } | null;
  _count: { rows: number; salaryRecords: number; };
}

interface SalaryData {
  imports: SalaryImport[];
  records: SalaryRecord[];
  overview: { imports: number; records: number; totalNetSalaryCents: number; };
}

interface PreviewRow {
  index: number;
  rowNumber: number;
  employeeName: string;
  storeName: string;
  netSalaryCents: number | null;
  action: string;
  errors: string[];
  warnings: string[];
}

interface SalaryPreview {
  rows: PreviewRow[];
  validCount: number;
  errorCount: number;
  createCount: number;
  updateCount: number;
  adjustCount: number;
  duplicateCount: number;
  totalSalaryCents: number;
  periodYear: number;
  periodMonth: number;
  warnings: string[];
}

const now = new Date();

export default function SalariesPage() {
  const { companyId, user } = useApp();
  const [data, setData] = React.useState<SalaryData | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  const [year, setYear] = React.useState<number | "">(now.getFullYear());
  const [month, setMonth] = React.useState<number | "">(now.getMonth() + 1);
  const [dateFrom, setDateFrom] = React.useState("");
  const [dateTo, setDateTo] = React.useState("");
  const [storeId, setStoreId] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [stores, setStores] = React.useState<{ id: string; name: string; }[]>([]);
  const [uploadOpen, setUploadOpen] = React.useState(false);

  const canImport = hasPermission(user, PERMISSIONS.SALARY_IMPORT);

  React.useEffect(() => {
    if (!companyId) return;
    api
      .get<{ id: string; name: string; }[]>(`/api/stores${queryString({ companyId })}`)
      .then(setStores)
      .catch(() => undefined);
  }, [companyId]);

  const load = React.useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    try {
      const q = queryString({
        companyId,
        year: year || undefined,
        month: month || undefined,
        from: dateFrom || undefined,
        to: dateTo || undefined,
        storeId,
        status,
        search,
      });
      setData(await api.get<SalaryData>(`/api/salaries${q}`));
      setError(null);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [companyId, year, month, dateFrom, dateTo, storeId, status, search]);

  React.useEffect(() => {
    void load();
  }, [load]);

  if (!companyId) return <LoadingBlock />;

  return (
    <div>
      <PageHeader
        title="Salaries"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => downloadFile("/api/salaries/template")}>
              <Download className="h-4 w-4" strokeWidth={1.5} /> Sample sheet
            </Button>
            {canImport && (
              <Button onClick={() => setUploadOpen(true)}>
                <Upload className="h-4 w-4" strokeWidth={1.5} /> Upload salary sheet
              </Button>
            )}
          </div>
        }
      />

      {error && <Alert tone="error" className="mb-4">{error}</Alert>}

      {data && (
        <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-3">
          <StatCard label="Salary records" value={data.overview.records} />
          <StatCard label="Import batches" value={data.overview.imports} />
          <StatCard label="Total net salary" value={<Money cents={data.overview.totalNetSalaryCents} />} tone="success" />
        </div>
      )}

      <Card className="mb-6 overflow-hidden">
        <CardHeader title="Salary records" />
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search employees" aria-label="Search salary records by employee" className="h-10 w-56 pl-9 text-sm" />
          </div>
          <Select value={storeId} onChange={(e) => setStoreId(e.target.value)} className="h-10 w-auto text-sm" aria-label="Filter by store">
            <option value="">All stores</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <Select value={status} onChange={(e) => setStatus(e.target.value)} className="h-10 w-auto text-sm" aria-label="Filter by salary status">
            <option value="">All statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="ADJUSTED">Adjusted</option>
            <option value="CANCELLED">Cancelled</option>
          </Select>
          <OptionalPeriodPicker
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
        </div>
        {loading && !data ? (
          <LoadingBlock />
        ) : !data || data.records.length === 0 ? (
          <EmptyState title="No salary records" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Employee</Th>
                <Th>Store</Th>
                <Th>Period</Th>
                <Th align="right">Net salary</Th>
                <Th>Record</Th>
                <Th align="right">Paid</Th>
                <Th align="right">Bill total</Th>
                <Th>Payment status</Th>
                <Th>Bank status</Th>
              </tr>
            </thead>
            <tbody>
              {data.records.map((row) => (
                <tr key={row.id} className="hover:bg-muted/40">
                  <Td className="whitespace-nowrap font-medium text-foreground">{row.employee.name}</Td>
                  <Td className="whitespace-nowrap text-xs text-foreground">{row.store.name}</Td>
                  <Td className="whitespace-nowrap text-xs text-muted-foreground">
                    {MONTH_NAMES[row.periodMonth - 1]} {row.periodYear}
                  </Td>
                  <Td align="right">{formatCents(row.netSalaryCents)}</Td>
                  <Td>
                    <Badge className="small-caps" tone={row.status === "ACTIVE" ? "blue" : row.status === "ADJUSTED" ? "amber" : "neutral"}>{row.status}</Badge>
                  </Td>
                  <Td align="right">{row.payable ? formatCents(row.payable.paidCents) : "-"}</Td>
                  <Td align="right">{row.payable ? formatCents(row.payable.totalAmountCents) : "-"}</Td>
                  <Td>
                    {row.payable ? (
                      <StatusBadge status={row.payable.paymentStatus} />
                    ) : (
                      <span className="text-xs text-muted-foreground">-</span>
                    )}
                  </Td>
                  <Td>
                    {row.payable ? (
                      <StatusBadge status={row.payable.bankStatus} />
                    ) : (
                      <span className="text-xs text-muted-foreground">-</span>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="Import history" />
        {!data || data.imports.length === 0 ? (
          <EmptyState title="No imports yet" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>File</Th>
                <Th>Period</Th>
                <Th>Status</Th>
                <Th align="right">Rows</Th>
                <Th align="right">Records</Th>
                <Th>Uploaded</Th>
                <Th>Uploaded by</Th>
              </tr>
            </thead>
            <tbody>
              {data.imports.map((row) => (
                <tr key={row.id} className="hover:bg-muted/40">
                  <Td className="max-w-[260px] text-xs"><FileName name={row.fileName} /></Td>
                  <Td className="whitespace-nowrap text-xs">
                    {MONTH_NAMES[row.periodMonth - 1]} {row.periodYear}
                  </Td>
                  <Td>
                    <Badge className="small-caps" tone={row.status === "CONFIRMED" ? "blue" : row.status === "FAILED" ? "red" : "amber"}>{row.status}</Badge>
                  </Td>
                  <Td align="right">{row._count.rows}</Td>
                  <Td align="right">{row._count.salaryRecords}</Td>
                  <Td className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{formatDate(row.createdAt)}</Td>
                  <Td className="whitespace-nowrap text-xs text-muted-foreground">{row.uploadedBy?.name ?? "-"}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <UploadSalaryModal open={uploadOpen} onClose={() => setUploadOpen(false)} onDone={load} companyId={companyId} />
    </div>
  );
}

function UploadSalaryModal({ open, onClose, onDone, companyId }: { open: boolean; onClose: () => void; onDone: () => void; companyId: string; }) {
  const [file, setFile] = React.useState<File | null>(null);
  const [year, setYear] = React.useState(now.getFullYear());
  const [month, setMonth] = React.useState(now.getMonth() + 1);
  const [preview, setPreview] = React.useState<SalaryPreview | null>(null);
  const [mapping, setMapping] = React.useState<Record<string, number> | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);

  const reset = () => {
    setFile(null);
    setPreview(null);
    setMapping(null);
    setError(null);
    setDone(null);
  };

  const buildForm = (withMapping: boolean) => {
    const form = new FormData();
    form.set("companyId", companyId);
    form.set("year", String(year));
    form.set("month", String(month));
    if (file) form.set("file", file);
    if (withMapping && mapping) form.set("mapping", JSON.stringify(mapping));
    return form;
  };

  const doPreview = async () => {
    if (!file) {
      setError("Choose a salary file first.");
      return;
    }
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const result = await api.upload<{ fileName: string; mapping: Record<string, number>; preview: SalaryPreview; }>(
        "/api/salaries/preview",
        buildForm(false),
      );
      setPreview(result.preview);
      setMapping(result.mapping);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const doImport = async () => {
    if (!file || !preview) return;
    if (preview.validCount === 0) {
      setError("Fix the row issues above or choose another file. There are no valid salary records to import yet.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await api.upload<{ created: number; updated: number; adjusted: number; skipped: number; duplicateFile?: boolean; }>(
        "/api/salaries/import",
        buildForm(true),
      );
      setDone(
        result.duplicateFile
          ? "This exact file has already been imported."
          : `Imported: ${result.created} created, ${result.updated} updated, ${result.adjusted} adjusted, ${result.skipped} skipped.`,
      );
      onDone();
    } catch (err) {
      const msg = formatApiError(err);
      setError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        reset();
        onClose();
      }}
      title="Upload salary sheet"
      width="xl"
      footer={
        <>
          <Button
            variant="secondary"
            onClick={() => {
              if (done) {
                reset();
                onClose();
              } else if (preview) {
                setFile(null);
                setPreview(null);
                setMapping(null);
                setError(null);
                setDone(null);
              } else {
                reset();
                onClose();
              }
            }}
            disabled={busy}
          >
            {done ? "Done" : preview ? "Choose another file" : "Close"}
          </Button>
          <Button
            onClick={preview ? doImport : doPreview}
            loading={busy}
            disabled={busy || Boolean(done)}
            success={Boolean(done)}
            successLabel="Imported"
          >
            {preview ? `Confirm import (${preview.validCount})` : "Review file"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <StepProgress step={done ? 3 : preview ? 2 : 1} total={3} label={done ? "Import complete" : preview ? "Review salary records" : "Choose payroll file"} />
        {error && <Alert tone="error">{error}</Alert>}
        {done && <Alert tone="success">{done}</Alert>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Billing period">
            <PeriodPicker
              year={year}
              month={month}
              allowRange={false}
              onChange={({ year: y, month: m }) => {
                setYear(y);
                setMonth(m);
              }}
            />
          </Field>
          <Field label="Salary file (.xlsx / .csv)">
            <input
              type="file"
              accept=".xlsx,.csv"
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setPreview(null);
                setMapping(null);
                setError(null);
                setDone(null);
              }}
              className="block min-h-11 w-full rounded-lg text-sm text-muted-foreground file:mr-2 file:rounded-md file:border-0 file:bg-primary file:px-3 file:py-2 file:text-sm file:font-medium file:text-primary-foreground"
            />
          </Field>
        </div>

        {preview && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              <div className="min-h-16 rounded-lg border border-border bg-card p-3 text-center shadow-neu-inset">
                <p className="text-sm font-medium text-success tabular-nums">{preview.validCount}</p>
                <p className="text-xs font-medium text-muted-foreground">Valid</p>
              </div>
              <div className="min-h-16 rounded-lg border border-border bg-card p-3 text-center shadow-neu-inset">
                <p className="text-sm font-medium text-danger tabular-nums">{preview.errorCount}</p>
                <p className="text-xs font-medium text-muted-foreground">Errors</p>
              </div>
              <div className="min-h-16 rounded-lg border border-border bg-card p-3 text-center shadow-neu-inset">
                <p className="text-sm font-medium text-foreground tabular-nums">{preview.createCount}</p>
                <p className="text-xs font-medium text-muted-foreground">New</p>
              </div>
              <div className="min-h-16 rounded-lg border border-border bg-card p-3 text-center shadow-neu-inset">
                <p className="text-sm font-medium text-foreground tabular-nums">{preview.updateCount + preview.adjustCount}</p>
                <p className="text-xs font-medium text-muted-foreground">Updates</p>
              </div>
              <div className="min-h-16 rounded-lg border border-border bg-card p-3 text-center shadow-neu-inset">
                <p className="text-sm font-medium text-foreground tabular-nums">{formatCents(preview.totalSalaryCents)}</p>
                <p className="text-xs font-medium text-muted-foreground">Total</p>
              </div>
            </div>
            {preview.warnings.length > 0 && (
              <Alert tone="warning" title="Warnings">
                <ul className="list-inside list-disc">
                  {preview.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </Alert>
            )}
            <div className="max-h-64 overflow-y-auto rounded-lg border border-border">
              <Table>
                <thead className="sticky top-0">
                  <tr>
                    <Th>Row</Th>
                    <Th>Employee</Th>
                    <Th>Store</Th>
                    <Th align="right">Net</Th>
                    <Th>Action</Th>
                    <Th>Issues</Th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((row) => (
                    <tr key={row.index} className={row.errors.length ? "bg-destructive/5" : ""}>
                      <Td className="text-xs">{row.rowNumber}</Td>
                      <Td className="text-xs">
                        <p className="font-medium text-foreground">{row.employeeName || "-"}</p>
                      </Td>
                      <Td className="text-xs">{row.storeName || "-"}</Td>
                      <Td align="right" className="text-xs">
                        {row.netSalaryCents === null ? "-" : formatCents(row.netSalaryCents)}
                      </Td>
                      <Td>
                        <Badge className="small-caps" tone={row.action === "ERROR" ? "red" : row.action === "CREATE" ? "blue" : "blue"}>{row.action}</Badge>
                      </Td>
                      <Td className="text-xs text-danger">
                        {[...row.errors, ...row.warnings].join("; ")}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            <p className="text-xs text-muted-foreground">
              Need the column layout?{" "}
              <button
                type="button"
                onClick={() => downloadFile("/api/salaries/template")}
                className="font-medium text-primary hover:underline"
              >
                Download sample sheet
              </button>
            </p>
          </div>
        )}
      </div>
    </Modal>
  );
}
