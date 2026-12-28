"use client";

import * as React from "react";
import { Download, FileSpreadsheet, Upload } from "lucide-react";
import { SavedImportFiles } from "@/components/imports/saved-import-files";
import { Alert, Button, Field, Modal, Select, Table, Td, Th, toast } from "@/components/ui";
import { api, downloadFile, formatApiError, queryString } from "@/lib/client";
import { IMPORT_FIELDS, type ImportEntity } from "@/lib/imports";

interface PreviewData {
  fileName: string;
  headers: string[];
  rows: unknown[][];
  mapping: Record<string, number>;
  aiSuggestedFields?: number;
  addressSummary?: {
    total: number;
    verified: number;
    needsReview: number;
    sampleIssues: string[];
  };
  sheetName?: string;
  sheetNames?: string[];
}

interface StoreOption {
  id: string;
  name: string;
}

interface ImportResult {
  fileName: string;
  created: number;
  updated: number;
  skipped: number;
  errors: number;
  savedForReview: number;
  reviewSaveFailed?: boolean;
  results: { rowNumber: number; status: "created" | "updated" | "skipped" | "error"; message: string; warning?: string; missingStoreId?: boolean }[];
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
  const failed = results.filter((result) => result.status === "error" || result.status === "skipped" || result.warning);
  const csv = ["Row,Status,Details", ...failed.map((result) => [result.rowNumber, result.status, `"${(result.warning ? result.message + ". " + result.warning : result.message).replaceAll('"', '""')}"`].join(","))].join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "import-review.csv";
  anchor.click();
  URL.revokeObjectURL(url);
}

export function SpreadsheetImportButton({
  entity: initialEntity,
  alternateEntity,
  companyId,
  onDone,
  includePrivateStoreDetails = true,
}: {
  entity: ImportEntity;
  alternateEntity?: ImportEntity;
  companyId: string;
  onDone: () => void | Promise<void>;
  includePrivateStoreDetails?: boolean;
}) {
  const [entity, setEntity] = React.useState(initialEntity);
  const fields = IMPORT_FIELDS[entity].filter((field) => entity !== "stores" || includePrivateStoreDetails || (!field.sensitive && field.key !== "rentAmount"));
  const entityLabel = {
    stores: "stores",
    storeDetails: "store details",
    employees: "employees",
    recurring: "recurring schedules",
    payables: "expenses",
    payments: "payments",
    paymentDetails: "store payment details",
  }[entity];
  const [open, setOpen] = React.useState(false);
  const [files, setFiles] = React.useState<File[]>([]);
  const [fileIndex, setFileIndex] = React.useState(0);
  const file = files[fileIndex] ?? null;
  const [importResults, setImportResults] = React.useState<ImportResult[]>([]);
  const [storeOptions, setStoreOptions] = React.useState<StoreOption[]>([]);
  const [defaultStoreId, setDefaultStoreId] = React.useState("");
  const [preview, setPreview] = React.useState<PreviewData | null>(null);
  const [sheetNames, setSheetNames] = React.useState<string[]>([]);
  const [selectedSheetName, setSelectedSheetName] = React.useState("");
  const [result, setResult] = React.useState<ImportResult | null>(null);
  const [mapping, setMapping] = React.useState<Record<string, number>>({});
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (entity !== "employees" || !open) return;
    api.get<StoreOption[]>("/api/stores?companyId=" + companyId).then(setStoreOptions).catch(() => setStoreOptions([]));
  }, [companyId, entity, open]);

  const reset = () => {
    setOpen(false);
    setEntity(initialEntity);
    setFiles([]);
    setFileIndex(0);
    setImportResults([]);
    setDefaultStoreId("");
    setSheetNames([]);
    setSelectedSheetName("");
    setPreview(null);
    setResult(null);
    setMapping({});
    setError(null);
    setBusy(false);
  };

  const review = async (targetFile: File | null = file, targetSheetName = selectedSheetName) => {
    if (!targetFile) { setError("Choose a CSV or Excel sheet first."); return; }
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("entity", entity);
      form.append("companyId", companyId);
      form.append("file", targetFile);
      if (targetSheetName) form.append("sheetName", targetSheetName);
      const response = await api.upload<PreviewData>("/api/imports/preview", form);
      setPreview(response);
      setMapping(response.mapping);
      setSheetNames(response.sheetNames ?? []);
      setSelectedSheetName(response.sheetName ?? "");
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!file || !preview) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("entity", entity);
      form.append("companyId", companyId);
      form.append("mapping", JSON.stringify(mapping));
      form.append("file", file);
      if (preview.sheetName) form.append("sheetName", preview.sheetName);
      if (entity === "employees" && mapping.store === undefined && defaultStoreId) form.append("defaultStoreId", defaultStoreId);
      const imported = await api.upload<ImportResult>("/api/imports/commit", form);
      setResult(imported);
      setImportResults((current) => [...current, imported]);
      void Promise.resolve().then(onDone).catch(() => toast.warning("Import saved. Refresh this page to see the latest records."));
      if (imported.savedForReview) toast.warning(`${imported.savedForReview} rows saved for review`);
      else if (imported.errors === 0) toast.success(`Imported ${imported.created + imported.updated} ${entityLabel}`);
      else toast.warning(`Imported ${imported.created + imported.updated}; review ${imported.errors} failed rows`);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const reviewNextFile = async () => {
    const nextIndex = fileIndex + 1;
    const nextFile = files[nextIndex];
    if (!nextFile) return;
    setFileIndex(nextIndex);
    setPreview(null);
    setResult(null);
    setMapping({});
    setSheetNames([]);
    setSelectedSheetName("");
    await review(nextFile, "");
  };

  const downloadTemplate = () => {
    downloadFile(`/api/imports/template${queryString({ entity })}`);
  };

  const requiredMissing = fields.filter((field) => field.required && mapping[field.key] === undefined && !(field.key === "store" && defaultStoreId));
  const unmappedCount = preview ? preview.headers.length - new Set(Object.values(mapping)).size : 0;
  const previewFields = fields.filter((field) => mapping[field.key] !== undefined).slice(0, 5);
  const sheetNeedsReview = Boolean(preview && selectedSheetName && selectedSheetName !== preview.sheetName);
  const aggregate = importResults.reduce((total, item) => ({
    created: total.created + item.created + item.updated,
    skipped: total.skipped + item.skipped,
    errors: total.errors + item.errors,
  }), { created: 0, skipped: 0, errors: 0 });

  return (
    <>
      <Button variant="secondary" onClick={() => { setEntity(initialEntity); setOpen(true); }}>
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
            {fileIndex + 1 < files.length
              ? <Button onClick={reviewNextFile} loading={busy}>Review next file</Button>
              : <Button onClick={reset}>Done</Button>}
          </>
        ) : preview ? (
          <>
            {sheetNames.length > 1 && <Button variant="secondary" onClick={() => review(file, selectedSheetName)} loading={busy} disabled={busy || !selectedSheetName || !sheetNeedsReview}>Read selected tab</Button>}
            <Button variant="secondary" onClick={() => { setPreview(null); setFiles([]); setFileIndex(0); setError(null); }} disabled={busy}>Choose another file</Button>
            <Button onClick={confirm} loading={busy} loadingLabel="Saving…" disabled={busy || sheetNeedsReview}>{requiredMissing.length ? "Save for review" : `Import ${preview.rows.length} ${preview.rows.length === 1 ? "row" : "rows"}`}</Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={downloadTemplate}><Download className="size-4" /> Sample sheet</Button>
            <Button onClick={() => review()} loading={busy} loadingLabel="Reading…" disabled={!file || busy}>Review sheet</Button>
          </>
        )}
      >
        {error && <Alert tone="error" className="mb-4">{error}</Alert>}
        {alternateEntity && !file && (
          <Field label="What are you uploading?">
            <Select value={entity} onChange={(event) => setEntity(event.target.value as ImportEntity)}>
              <option value={initialEntity}>Store and landlord details</option>
              <option value={alternateEntity}>Recorded payments</option>
            </Select>
          </Field>
        )}
        {entity === "paymentDetails" && !preview && !result && <p className="mb-3 text-sm text-muted-foreground">Use store addresses already in the app. This sheet updates store details and does not record payments.</p>}
        {open && <SavedImportFiles companyId={companyId} kind={entity} file={!result ? file : null} refreshKey={importResults.length} />}

        {result ? (
          <div className="space-y-4">
            <Alert tone={result.errors || result.savedForReview ? "warning" : "success"} title={result.errors ? "Import finished with rows to review" : result.savedForReview && !result.created && !result.updated ? "Saved for review" : "Import complete"}>
              {result.created} added · {result.updated} updated · {result.skipped} already in the system · {result.errors} need attention.
              {files.length > 1 && <span className="block pt-1">File {fileIndex + 1} of {files.length} · Batch total: {aggregate.created} saved, {aggregate.skipped} skipped, {aggregate.errors} with issues.</span>}
            </Alert>
            {result.savedForReview > 0 && <Alert tone="warning">{result.savedForReview} {result.savedForReview === 1 ? "row was" : "rows were"} saved for review. Fill in the missing information before those rows can be used.</Alert>}
            {result.reviewSaveFailed && <Alert tone="warning">Some rows could not be saved for review. Keep the original file and check the row report.</Alert>}
            {result.results.some((row) => row.missingStoreId) && <Alert tone="warning">
              Missing Store IDs: {result.results.filter((row) => row.missingStoreId).length}. Add them in Stores when you have them.
            </Alert>}
            {result.results.some((row) => row.status === "error" || row.status === "skipped" || row.warning) && (
              <div className="max-h-72 overflow-auto border-t border-border/60">
                <Table>
                  <thead><tr><Th>Row</Th><Th>Status</Th><Th>Details</Th></tr></thead>
                  <tbody>{result.results.filter((row) => row.status === "error" || row.status === "skipped" || row.warning).slice(0, 30).map((row) => (
                    <tr key={`${row.rowNumber}-${row.status}`}><Td>{row.rowNumber}</Td><Td className="capitalize">{row.status}</Td><Td className="whitespace-normal text-sm">{row.message}{row.warning && <p className="mt-1 text-muted-foreground">{row.warning}</p>}</Td></tr>
                  ))}</tbody>
                </Table>
              </div>
            )}
            {result.results.filter((row) => row.status === "error" || row.status === "skipped" || row.warning).length > 30 && <p className="text-xs text-muted-foreground">Showing the first 30 rows with issues.</p>}
          </div>
        ) : preview ? (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
              <div className="flex items-center gap-2 text-sm"><FileSpreadsheet className="size-4 text-muted-foreground" /><span className="font-medium">{preview.fileName}</span><span className="text-muted-foreground">· {preview.rows.length} rows</span></div>
              <Button size="sm" variant="ghost" onClick={downloadTemplate}><Download className="size-4" /> Sample sheet</Button>
            </div>
            {sheetNames.length > 1 && (
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
                <Field label="Worksheet" hint="The tab was selected by its column headers. Change it if this is the wrong tab.">
                  <Select value={selectedSheetName} onChange={(event) => setSelectedSheetName(event.target.value)}>
                    {sheetNames.map((name) => <option key={name} value={name}>{name}</option>)}
                  </Select>
                </Field>
                <div className="flex flex-col gap-1.5">
                  <span className="hidden text-xs font-medium leading-normal text-transparent select-none sm:block" aria-hidden>&nbsp;</span>
                  <span className="flex h-11 items-center text-xs text-muted-foreground">Reading: {preview.sheetName}</span>
                </div>
              </div>
            )}
            {sheetNeedsReview && <Alert tone="warning">Read the selected worksheet before importing.</Alert>}
            {unmappedCount > 0 && <p className="text-xs text-muted-foreground">
              Unmatched columns: {unmappedCount}. Match any that belong in the app. Unmatched columns are skipped.
            </p>}
            {!!preview.aiSuggestedFields && <Alert tone="info">We found more possible column matches. Review them before importing.</Alert>}
            {preview.addressSummary && preview.addressSummary.total > 0 && (
              <Alert tone={preview.addressSummary.needsReview > 0 ? "warning" : "success"}>
                Store address verification: {preview.addressSummary.verified} of {preview.addressSummary.total} verified
                {preview.addressSummary.needsReview > 0
                  ? ` · ${preview.addressSummary.needsReview} need review (${preview.addressSummary.sampleIssues.join("; ")})`
                  : "."}
              </Alert>
            )}
            {entity === "employees" && mapping.store === undefined && (
              <Field label="Store for these employees" hint="This worksheet has no store column. Choose where these employees belong.">
                <Select value={defaultStoreId} onChange={(event) => setDefaultStoreId(event.target.value)}>
                  <option value="">Choose a store</option>
                  {storeOptions.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
                </Select>
              </Field>
            )}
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
            {requiredMissing.length > 0 && <Alert tone="warning">Missing columns: {requiredMissing.map(({ label }) => label).join(", ")}. You can save this file for review.</Alert>}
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
                  <Upload className="size-4" strokeWidth={1.75} /> Choose files
                </Button>
                <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground" aria-live="polite">
                  {file ? (files.length > 1 ? file.name + " · " + (files.length - fileIndex - 1) + " more queued" : file.name) : "No file chosen"}
                </span>
                {file && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => { setFiles([]); setFileIndex(0); setError(null); }} aria-label="Remove selected files">
                    Remove
                  </Button>
                )}
                <input
                  ref={fileInputRef}
                  className="sr-only"
                  type="file"
                  accept=".csv,.txt,.xlsx"
                  multiple
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={(event) => {
                    const selected = Array.from(event.target.files ?? []);
                    if (selected.length > 10) {
                      setFiles([]);
                      setError("Choose up to 10 files at a time.");
                    } else if (selected.some((item) => item.size > 25 * 1024 * 1024)) {
                      setFiles([]);
                      setError("Each file must be smaller than 25 MB.");
                    } else {
                      setFiles(selected);
                      setFileIndex(0);
                      setImportResults([]);
                      setPreview(null);
                      setResult(null);
                      setMapping({});
                      setSelectedSheetName("");
                      setSheetNames([]);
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
