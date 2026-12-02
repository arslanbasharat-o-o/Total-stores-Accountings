"use client";

import * as React from "react";
import { Download, FileSpreadsheet, Upload } from "lucide-react";
import { Alert, Button, Field, Modal, Select, Table, Td, Th, toast } from "@/components/ui";
import { api, downloadFile, formatApiError, queryString } from "@/lib/client";
import { IMPORT_FIELDS, type ImportEntity } from "@/lib/imports";

interface PreviewData {
  fileName: string;
  headers: string[];
  rows: unknown[][];
  mapping: Record<string, number>;
}

interface ImportResult {
  fileName: string;
  created: number;
  skipped: number;
  errors: number;
  results: { rowNumber: number; status: "created" | "skipped" | "error"; message: string }[];
}

function cellText(value: unknown) {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    if (value instanceof Date) return value.toLocaleDateString();
    try { return JSON.stringify(value); } catch { return String(value); }
  }
  return String(value);
}

function downloadErrorReport(results: ImportResult["results"]) {
  const failed = results.filter((result) => result.status !== "created");
  const csv = ["Row,Status,Details", ...failed.map((result) => [result.rowNumber, result.status, `"${result.message.replaceAll('"', '""')}"`].join(","))].join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "import-review.csv";
  anchor.click();
  URL.revokeObjectURL(url);
}

export function SpreadsheetImportButton({
  entity,
  companyId,
  onDone,
}: {
  entity: ImportEntity;
  companyId: string;
  onDone: () => void | Promise<void>;
}) {
  const fields = IMPORT_FIELDS[entity];
  const entityLabel = {
    stores: "stores",
    employees: "employees",
    recurring: "regular bills",
    payables: "bills",
    payments: "payments",
  }[entity];
  const [open, setOpen] = React.useState(false);
  const [file, setFile] = React.useState<File | null>(null);
  const [preview, setPreview] = React.useState<PreviewData | null>(null);
  const [result, setResult] = React.useState<ImportResult | null>(null);
  const [mapping, setMapping] = React.useState<Record<string, number>>({});
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const reset = () => {
    setOpen(false);
    setFile(null);
    setPreview(null);
    setResult(null);
    setMapping({});
    setError(null);
    setBusy(false);
  };

  const review = async () => {
    if (!file) { setError("Choose a CSV or Excel sheet first."); return; }
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("entity", entity);
      form.append("file", file);
      const response = await api.upload<PreviewData>("/api/imports/preview", form);
      setPreview(response);
      setMapping(response.mapping);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!file || !preview) return;
    const missing = fields.filter((field) => field.required && mapping[field.key] === undefined);
    if (missing.length) { setError(`Choose a column for ${missing.map(({ label }) => label).join(", ")}.`); return; }
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("entity", entity);
      form.append("companyId", companyId);
      form.append("mapping", JSON.stringify(mapping));
      form.append("file", file);
      const imported = await api.upload<ImportResult>("/api/imports/commit", form);
      setResult(imported);
      await onDone();
      if (imported.errors === 0) toast.success(`Imported ${imported.created} ${entityLabel}`);
      else toast.warning(`Imported ${imported.created}; review ${imported.errors} failed rows`);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const downloadTemplate = () => {
    downloadFile(`/api/imports/template${queryString({ entity })}`);
  };

  const requiredMissing = fields.filter((field) => field.required && mapping[field.key] === undefined);
  const previewFields = fields.filter((field) => mapping[field.key] !== undefined).slice(0, 5);

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <Upload className="size-4" strokeWidth={1.75} /> Upload sheet
      </Button>
      <Modal
        open={open}
        onClose={() => !busy && reset()}
        title={`Upload ${entityLabel}`}
        width="xl"
        footer={result ? (
          <>
            {(result.errors > 0 || result.skipped > 0) && <Button variant="secondary" onClick={() => downloadErrorReport(result.results)}><Download className="size-4" /> Download row report</Button>}
            <Button onClick={reset}>Done</Button>
          </>
        ) : preview ? (
          <>
            <Button variant="secondary" onClick={() => { setPreview(null); setError(null); }} disabled={busy}>Choose another file</Button>
            <Button onClick={confirm} loading={busy} disabled={busy || requiredMissing.length > 0}>Import {preview.rows.length} rows</Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={downloadTemplate}><Download className="size-4" /> Sample sheet</Button>
            <Button onClick={review} loading={busy} disabled={!file || busy}>Review sheet</Button>
          </>
        )}
      >
        {error && <Alert tone="error" className="mb-4">{error}</Alert>}

        {result ? (
          <div className="space-y-4">
            <Alert tone={result.errors ? "warning" : "success"} title={result.errors ? "Import finished with rows to review" : "Import complete"}>
              {result.created} added · {result.skipped} already in the system · {result.errors} need attention.
            </Alert>
            {result.results.some((row) => row.status !== "created") && (
              <div className="max-h-72 overflow-auto border-t border-border/60">
                <Table>
                  <thead><tr><Th>Row</Th><Th>Status</Th><Th>Details</Th></tr></thead>
                  <tbody>{result.results.filter((row) => row.status !== "created").slice(0, 30).map((row) => (
                    <tr key={`${row.rowNumber}-${row.status}`}><Td>{row.rowNumber}</Td><Td className="capitalize">{row.status}</Td><Td className="whitespace-normal text-sm">{row.message}</Td></tr>
                  ))}</tbody>
                </Table>
              </div>
            )}
            {result.results.filter((row) => row.status !== "created").length > 30 && <p className="text-xs text-muted-foreground">Showing the first 30 rows with issues.</p>}
          </div>
        ) : preview ? (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
              <div className="flex items-center gap-2 text-sm"><FileSpreadsheet className="size-4 text-muted-foreground" /><span className="font-medium">{preview.fileName}</span><span className="text-muted-foreground">· {preview.rows.length} rows</span></div>
              <Button size="sm" variant="ghost" onClick={downloadTemplate}><Download className="size-4" /> Sample sheet</Button>
            </div>
            <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
              {fields.map((field) => (
                <Field key={field.key} label={field.label} hint={field.required ? "Required" : undefined}>
                  <Select
                    value={mapping[field.key] === undefined ? "" : String(mapping[field.key])}
                    onChange={(event) => setMapping((current) => {
                      const next = { ...current };
                      if (event.target.value === "") delete next[field.key];
                      else next[field.key] = Number(event.target.value);
                      return next;
                    })}
                  >
                    <option value="">Do not import this column</option>
                    {preview.headers.map((header, index) => <option key={`${index}-${header}`} value={index}>{header || `Column ${index + 1}`}</option>)}
                  </Select>
                </Field>
              ))}
            </div>
            {requiredMissing.length > 0 && <Alert tone="warning">Choose columns for {requiredMissing.map(({ label }) => label).join(", ")} to continue.</Alert>}
            {preview.rows.length > 0 && previewFields.length > 0 && (
              <div className="overflow-hidden rounded-lg border border-border">
                <div className="border-b border-border px-4 py-2 text-xs font-medium text-muted-foreground">First {Math.min(5, preview.rows.length)} rows</div>
                <div className="max-h-64 overflow-auto">
                  <Table>
                    <thead><tr><Th>Row</Th>{previewFields.map((field) => <Th key={field.key}>{field.label}</Th>)}</tr></thead>
                    <tbody>{preview.rows.slice(0, 5).map((row, index) => (
                      <tr key={index}><Td>{index + 2}</Td>{previewFields.map((field) => <Td key={field.key} className="max-w-48 truncate">{cellText(row[mapping[field.key]]) || "—"}</Td>)}</tr>
                    ))}</tbody>
                  </Table>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <Field label="Spreadsheet" hint="CSV, TXT, or XLSX · up to 25 MB and 1,000 rows.">
              <div className="flex min-h-14 items-center gap-3 rounded-lg border border-dashed border-border bg-muted/30 px-3 py-2">
                <Button type="button" variant="secondary" size="sm" onClick={() => fileInputRef.current?.click()}>
                  <Upload className="size-4" strokeWidth={1.75} /> Choose file
                </Button>
                <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground" aria-live="polite">
                  {file?.name ?? "No file chosen"}
                </span>
                {file && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => { setFile(null); setError(null); }} aria-label="Remove selected file">
                    Remove
                  </Button>
                )}
                <input
                  ref={fileInputRef}
                  className="sr-only"
                  type="file"
                  accept=".csv,.txt,.xlsx"
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={(event) => {
                    const selected = event.target.files?.[0] ?? null;
                    if (selected && selected.size > 25 * 1024 * 1024) {
                      setFile(null);
                      setError("Choose a file smaller than 25 MB.");
                    } else {
                      setFile(selected);
                      setError(null);
                    }
                    event.target.value = "";
                  }}
                />
              </div>
            </Field>
          </div>
        )}
      </Modal>
    </>
  );
}
