"use client";

import * as React from "react";
import { api, downloadFile, formatApiError, queryString } from "@/lib/client";
import { formatDate } from "@/lib/dates";
import { Alert, Button, toast } from "@/components/ui";

interface DraftFile {
  id: string;
  fileName: string;
  createdAt: string;
}

export function SavedImportFiles({ companyId, kind, file, refreshKey = 0 }: {
  companyId: string;
  kind: string;
  file?: File | null;
  refreshKey?: number;
}) {
  const [files, setFiles] = React.useState<DraftFile[]>([]);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const base = "/api/imports/drafts";
  const reload = React.useCallback(async () => {
    setFiles(await api.get<DraftFile[]>(base + queryString({ companyId, kind })));
  }, [companyId, kind]);

  React.useEffect(() => {
    if (companyId) void reload().catch(() => setError("Saved files could not be loaded. Try reopening the import."));
  }, [companyId, kind, refreshKey, reload]);

  if (!companyId) return null;

  const save = async () => {
    if (!file) return;
    setSaving(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("companyId", companyId);
      form.append("kind", kind);
      await api.upload(base, form);
      toast.success("File saved for review");
      await reload();
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    try {
      await api.del(base + queryString({ companyId, kind, id }));
      setFiles((current) => current.filter((item) => item.id !== id));
    } catch (err) {
      setError(formatApiError(err));
    }
  };

  if (!files.length && !file && !error) return null;
  return (
    <section className="space-y-2 border-t border-border pt-3" aria-label="Import history">
      {error && <Alert tone="error">{error}</Alert>}
      {files.length > 0 && (
        <details>
          <summary className="cursor-pointer py-1 text-sm font-medium">Import history · saved for review ({files.length})</summary>
          <p className="pb-2 text-xs text-muted-foreground">These files are the stable handoff for rows that need review. Download, complete, then upload the corrected sheet.</p>
          <ul className="divide-y divide-border">
            {files.map(({ id, fileName, createdAt }) => (
              <li className="flex flex-wrap items-center justify-between gap-2 py-2" key={id}>
                <span className="min-w-0">
                  <span className="block break-all text-sm">{fileName}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">Saved {formatDate(createdAt)}</span>
                </span>
                <div className="flex items-center gap-1">
                  <Button size="sm" variant="secondary" onClick={() => downloadFile(base + queryString({ companyId, kind, id }))}>Download</Button>
                  <Button size="sm" variant="ghost" onClick={() => remove(id)}>Remove saved file</Button>
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
      {file && <Button size="sm" variant="secondary" onClick={save} loading={saving} loadingLabel="Saving…">Save file for later</Button>}
    </section>
  );
}
