"use client";

import * as React from "react";
import { Alert, Button, Card, CardHeader, toast } from "@/components/ui";
import { api, formatApiError } from "@/lib/client";

export function WhatsAppSettingsPanel() {
  const [configured, setConfigured] = React.useState<boolean | null>(null);
  const [token, setToken] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  React.useEffect(() => {
    let active = true;
    api.get<{ configured: boolean }>("/api/integrations/whatsapp/connection")
      .then(result => { if (active) setConfigured(result.configured); })
      .catch(err => { if (active) setError(formatApiError(err)); });
    return () => { active = false; };
  }, []);
  async function change(revoke: boolean) {
    setBusy(true);
    setError("");
    try {
      if (revoke) {
        await api.del("/api/integrations/whatsapp/connection");
        setConfigured(false);
        setToken("");
      } else {
        const result = await api.post<{ token: string }>("/api/integrations/whatsapp/connection");
        setToken(result.token);
        setConfigured(true);
      }
      toast.success(revoke ? "Connection revoked" : "Connection key created");
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setBusy(false);
    }
  }
  return <Card>
    <CardHeader title="WhatsApp agent" />
    <div className="space-y-4 p-5">
      {error && <Alert tone="error">{error}</Alert>}
      <p className="text-sm text-muted-foreground">The key acts as your account. Share it only with your trusted agent. Changes require confirmation. Creating a new key revokes the old one.</p>
      <p className="break-all text-sm">API endpoint <code>{typeof window === "undefined" ? "/api/integrations/whatsapp" : window.location.origin + "/api/integrations/whatsapp"}</code></p>
      {token && <div className="space-y-2">
        <p className="text-sm font-medium">Copy this key now. It will not be shown again.</p>
        <code className="block break-all rounded border border-border p-3 text-sm">{token}</code>
        <Button variant="secondary" onClick={() => {
          navigator.clipboard.writeText(token).then(() => toast.success("Key copied")).catch(() => setError("Copy the key manually."));
        }}>Copy key</Button>
      </div>}
      <div className="flex flex-wrap gap-2">
        <Button loading={busy} disabled={configured === null} onClick={() => void change(false)}>{configured ? "Rotate key" : "Create key"}</Button>
        {configured && <Button variant="secondary" disabled={busy} onClick={() => void change(true)}>Revoke key</Button>}
      </div>
    </div>
  </Card>;
}
