"use client";

import * as React from "react";
import { KeyRound, Save, Trash2 } from "lucide-react";
import { Alert, Button, Card, CardHeader, Field, Input, LoadingBlock, toast } from "@/components/ui";
import { useApp } from "@/components/providers";
import { api, formatApiError, queryString } from "@/lib/client";

interface OpenAIConfigStatus {
  configured: boolean;
  source: "environment" | "settings" | "none";
  encryptionAvailable: boolean;
  needsReplacement: boolean;
}

export function OpenAISettingsPanel() {
  const { companyId } = useApp();
  const [status, setStatus] = React.useState<OpenAIConfigStatus | null>(null);
  const [apiKey, setApiKey] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [removing, setRemoving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    try {
      const result = await api.get<OpenAIConfigStatus>(`/api/settings/openai${queryString({ companyId })}`);
      setStatus(result);
      setError(null);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  React.useEffect(() => { void load(); }, [load]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!companyId || !apiKey.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const result = await api.patch<OpenAIConfigStatus>("/api/settings/openai", {
        companyId,
        apiKey: apiKey.trim(),
      });
      setStatus(result);
      setApiKey("");
      toast.success("OpenAI key saved");
    } catch (err) {
      const message = formatApiError(err);
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!companyId) return;
    setRemoving(true);
    setError(null);
    try {
      const result = await api.del<OpenAIConfigStatus>(`/api/settings/openai${queryString({ companyId })}`);
      setStatus(result);
      setApiKey("");
      toast.success("OpenAI key removed");
    } catch (err) {
      const message = formatApiError(err);
      setError(message);
      toast.error(message);
    } finally {
      setRemoving(false);
    }
  };

  if (loading && !status) return <LoadingBlock />;
  if (!status) return <Alert tone="error">{error ?? "OpenAI settings could not be loaded."}</Alert>;

  const environmentManaged = status.source === "environment";

  return (
    <div className="space-y-4">
      {error && <Alert tone="error">{error}</Alert>}

      <Card>
        <CardHeader title="OpenAI" />
        <form onSubmit={save} className="space-y-4 p-5">
          <p className="readable-copy max-w-prose text-sm leading-relaxed text-muted-foreground">
            Use OpenAI to read scanned bank statements and review close payment matches.
          </p>

          <div className="flex items-center gap-2 text-sm" role="status" aria-live="polite">
            <span className={`size-2 rounded-full ${status.configured ? "bg-success" : "bg-muted-foreground/50"}`} aria-hidden="true" />
            <span className={status.configured ? "text-foreground" : "text-muted-foreground"}>
              {environmentManaged ? "Managed by the server" : status.configured ? "API key saved" : "No API key saved"}
            </span>
          </div>

          {environmentManaged && (
            <Alert tone="info">This key is managed by the server environment. Change it in the server deployment settings.</Alert>
          )}
          {status.needsReplacement && (
            <Alert tone="warning">The saved key can’t be read. Enter it again to replace the saved value.</Alert>
          )}
          {!status.encryptionAvailable && !environmentManaged && (
            <Alert tone="warning">Secure key storage isn’t configured on this server yet.</Alert>
          )}

          <div className="max-w-xl">
            <Field
              label="OpenAI API key"
              hint={status.configured && !environmentManaged
                ? "The saved key is encrypted and never shown again. Enter a new key to replace it."
                : "The key is stored encrypted and is never returned to the browser."}
            >
              <Input
                type="password"
                autoComplete="new-password"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="sk-…"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                disabled={environmentManaged || !status.encryptionAvailable || saving || removing}
                aria-label="OpenAI API key"
              />
            </Field>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" loading={saving} disabled={!apiKey.trim() || !status.encryptionAvailable || environmentManaged || removing}>
              <Save className="size-4" strokeWidth={1.75} /> Save key
            </Button>
            {status.source === "settings" && (
              <Button type="button" size="sm" variant="ghost" loading={removing} disabled={saving} onClick={remove}>
                <Trash2 className="size-4" strokeWidth={1.75} /> Remove key
              </Button>
            )}
          </div>
          {!environmentManaged && <p className="flex items-center gap-2 text-xs text-muted-foreground"><KeyRound className="size-3.5" aria-hidden="true" /> Only users with settings management access can change this key.</p>}
        </form>
      </Card>
    </div>
  );
}
