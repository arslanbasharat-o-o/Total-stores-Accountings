"use client";

import * as React from "react";
import { KeyRound, Save, Trash2 } from "lucide-react";
import { Alert, Button, Card, CardHeader, Field, Input, LoadingBlock, Select, toast } from "@/components/ui";
import { useApp } from "@/components/providers";
import { api, formatApiError, queryString } from "@/lib/client";

interface OpenAIConfigStatus {
  configured: boolean;
  source: "environment" | "settings" | "none";
  encryptionAvailable: boolean;
  needsReplacement: boolean;
  model: string;
}

interface ModelCheckResult extends OpenAIConfigStatus {
  models: string[];
  recommendedModel: string;
}

export function OpenAISettingsPanel() {
  const { companyId } = useApp();
  const [status, setStatus] = React.useState<OpenAIConfigStatus | null>(null);
  const [apiKey, setApiKey] = React.useState("");
  const [models, setModels] = React.useState<string[]>([]);
  const [selectedModel, setSelectedModel] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [testing, setTesting] = React.useState(false);
  const [savingModel, setSavingModel] = React.useState(false);
  const [removing, setRemoving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [connectionMessage, setConnectionMessage] = React.useState<string | null>(null);
  const [connectionError, setConnectionError] = React.useState<string | null>(null);

  const testSavedKey = React.useCallback(async (currentModel: string) => {
    if (!companyId) return;
    setTesting(true);
    setConnectionError(null);
    try {
      const result = await api.post<ModelCheckResult>("/api/settings/openai", { companyId });
      setModels(result.models);
      setSelectedModel(result.models.includes(currentModel) ? currentModel : result.recommendedModel);
      setConnectionMessage("The API key is working. Choose a model for statement reading and matching.");
    } catch (err) {
      setConnectionMessage(null);
      setConnectionError(formatApiError(err));
    } finally {
      setTesting(false);
    }
  }, [companyId]);

  const load = React.useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    setError(null);
    try {
      const result = await api.get<OpenAIConfigStatus>(`/api/settings/openai${queryString({ companyId })}`);
      setStatus(result);
      setSelectedModel(result.model);
      setConnectionError(null);
      setConnectionMessage(result.configured ? "Checking the saved API key…" : null);
      if (result.configured) await testSavedKey(result.model);
      else setModels([]);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [companyId, testSavedKey]);

  React.useEffect(() => { void load(); }, [load]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!companyId || !apiKey.trim()) return;
    setSaving(true);
    setError(null);
    setConnectionError(null);
    setConnectionMessage("Checking the API key…");
    try {
      const result = await api.patch<ModelCheckResult>("/api/settings/openai", {
        companyId,
        apiKey: apiKey.trim(),
      });
      setStatus(result);
      setModels(result.models);
      setSelectedModel(result.models.includes(result.model) ? result.model : result.recommendedModel);
      setApiKey("");
      setConnectionMessage("The API key works. Choose a model and save it.");
      toast.success("API key tested and saved");
    } catch (err) {
      const message = formatApiError(err);
      setError(message);
      setConnectionMessage(null);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const saveModel = async () => {
    if (!companyId || !selectedModel) return;
    setSavingModel(true);
    setError(null);
    setConnectionError(null);
    try {
      const result = await api.put<OpenAIConfigStatus>("/api/settings/openai", { companyId, model: selectedModel });
      setStatus(result);
      setSelectedModel(result.model);
      setConnectionMessage(`${result.model} passed the sample statement check.`);
      toast.success("Model tested and saved");
    } catch (err) {
      const message = formatApiError(err);
      setError(message);
      toast.error(message);
    } finally {
      setSavingModel(false);
    }
  };

  const testConnection = async () => {
    if (!status) return;
    await testSavedKey(status.model);
  };

  const remove = async () => {
    if (!companyId) return;
    setRemoving(true);
    setError(null);
    try {
      const result = await api.del<OpenAIConfigStatus>(`/api/settings/openai${queryString({ companyId })}`);
      setStatus(result);
      setModels([]);
      setApiKey("");
      setSelectedModel(result.model);
      setConnectionMessage(null);
      setConnectionError(null);
      toast.success("Processing key removed");
    } catch (err) {
      const message = formatApiError(err);
      setError(message);
      toast.error(message);
    } finally {
      setRemoving(false);
    }
  };

  if (loading && !status) return <LoadingBlock />;
  if (!status) return <Alert tone="error">{error ?? "Processing settings could not be loaded."}</Alert>;

  const environmentManaged = status.source === "environment";

  return (
    <div className="space-y-4">
      {error && <Alert tone="error">{error}</Alert>}
      {connectionError && <Alert tone="error" title="Connection check failed">{connectionError}</Alert>}

      <Card>
        <CardHeader title="Document processing" />
        <form onSubmit={save} className="space-y-4 p-5">
          <div className="flex items-center gap-2 text-sm" role="status" aria-live="polite">
            <span className={`size-2 rounded-full ${connectionError ? "bg-destructive" : status.configured ? "bg-success" : "bg-muted-foreground/50"}`} aria-hidden="true" />
            <span className={connectionError ? "text-destructive" : status.configured ? "text-foreground" : "text-muted-foreground"}>
              {testing ? "Checking connection…" : environmentManaged ? "Key managed by the server" : status.configured ? "API key saved" : "No API key saved"}
            </span>
          </div>

          {environmentManaged && <Alert tone="info">The key is managed in the server environment.</Alert>}
          {status.needsReplacement && <Alert tone="warning">The saved key can’t be read. Enter it again to replace it.</Alert>}
          {!status.encryptionAvailable && !environmentManaged && <Alert tone="warning">Secure key storage is not configured on this server.</Alert>}

          {!environmentManaged && (
            <Field
              label="Processing API key"
              hint={status.configured ? "Saved keys are encrypted and never shown again." : "The key is checked before it is saved and is never returned to the browser."}
            >
              <Input
                type="password"
                autoComplete="new-password"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="sk-…"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                disabled={!status.encryptionAvailable || saving || removing}
                aria-label="Processing API key"
              />
            </Field>
          )}

          <div className="flex flex-wrap gap-2">
            {!environmentManaged && (
              <Button type="submit" size="sm" loading={saving} disabled={!apiKey.trim() || !status.encryptionAvailable || removing || testing}>
                <Save className="size-4" strokeWidth={1.75} /> Test and save key
              </Button>
            )}
            {status.configured && (
              <Button type="button" size="sm" variant="secondary" loading={testing} disabled={saving || savingModel || removing} onClick={testConnection}>
                Test connection
              </Button>
            )}
            {status.source === "settings" && (
              <Button type="button" size="sm" variant="ghost" loading={removing} disabled={saving || savingModel} onClick={remove}>
                <Trash2 className="size-4" strokeWidth={1.75} /> Remove key
              </Button>
            )}
          </div>
        </form>
      </Card>

      {status.configured && (
        <Card>
          <CardHeader title="Model" />
          <div className="space-y-4 p-5">
            {connectionMessage && <Alert tone="success">{connectionMessage}</Alert>}
            {models.length > 0 ? (
              <>
                <Field label="Statement and matching model" hint="We test your choice with a generated sample PDF. No store data is sent for this check.">
                  <Select
                    value={selectedModel}
                    onChange={(event) => setSelectedModel(event.target.value)}
                    aria-label="Choose the processing model"
                    disabled={testing || savingModel || removing}
                  >
                    {models.map((model) => <option key={model} value={model}>{model}</option>)}
                  </Select>
                </Field>
                <Button size="sm" onClick={saveModel} loading={savingModel} disabled={!selectedModel || testing || saving || removing}>
                  <Save className="size-4" strokeWidth={1.75} /> Test and save model
                </Button>
              </>
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">Test the connection to load models available to this key.</p>
                <Button size="sm" variant="secondary" onClick={testConnection} loading={testing} disabled={saving || savingModel || removing}>
                  <KeyRound className="size-4" strokeWidth={1.75} /> Load models
                </Button>
              </div>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}
