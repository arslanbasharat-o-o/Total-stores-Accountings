"use client";

import * as React from "react";
import { AlertTriangle, Save, Trash2 } from "lucide-react";
import { useApp } from "@/components/providers";
import { UserAccessPanel } from "@/components/settings/user-access";
import { AccessSummary } from "@/components/settings/access-summary";
import { OpenAISettingsPanel } from "@/components/settings/openai-settings";
import { Alert, Button, Card, CardHeader, Field, Input, LoadingBlock, Modal, PageHeader, TabNav, toast } from "@/components/ui";
import { api, formatApiError, queryString } from "@/lib/client";
import { hasPermission } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { cn } from "@/lib/utils";

type SettingValue = string | number | boolean | number[];
type SettingsArea = "general" | "security" | "integrations" | "users" | "data";

interface CleanupSummary {
  counts: Record<string, number>;
}
interface SettingsResponse {
  settings: Record<string, SettingValue>;
  cleanup: CleanupSummary;
  build: { version: string; revision: string | null };
}

const EDITABLE_KEYS = [
  "payable.defaultDueDays", "approvals.paymentsRequired",
  "reconciliation.paymentToPostingToleranceDays", "reconciliation.highConfidence",
  "reconciliation.mediumConfidence", "reconciliation.requireUniqueEvidence",
  "reconciliation.autoConfirmHigh", "statements.maxUploadMb", "security.separationOfDuties",
  "security.maxLoginAttempts", "security.lockoutMinutes", "security.sessionTtlHours",
];
const COUNT_LABELS: Record<string, string> = {
  stores: "Stores",
  employees: "Employees",
  vendors: "Vendors",
  recurring: "Regular bills",
  payables: "Bills",
  payments: "Payments",
  bankAccounts: "Bank accounts",
  statements: "Statements",
  transactions: "Statement transactions",
  salaryImports: "Salary imports",
  importDrafts: "Saved import files",
};

function ToggleSetting({ label, checked, onChange, disabled }: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label
      className={cn(
        "flex h-11 items-center justify-between gap-4 rounded-lg border border-border bg-input px-3.5 shadow-neu-inset transition-colors",
        disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:border-ring/50",
      )}
    >
      <span className="min-w-0 truncate text-sm font-medium text-foreground">{label}</span>
      <span className="relative inline-flex h-5 w-9 shrink-0 items-center">
        <input
          type="checkbox"
          role="switch"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
          className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 focus-visible:outline-none"
          aria-label={label}
        />
        <span className="absolute inset-0 rounded-full border border-border/70 bg-muted transition-colors peer-checked:border-primary peer-checked:bg-primary" aria-hidden="true" />
        <span className="pointer-events-none absolute left-0.5 top-0.5 size-4 rounded-full bg-card transition-transform duration-150 peer-checked:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-ring" aria-hidden="true" />
      </span>
    </label>
  );
}

export default function SettingsPage() {
  const { companyId, user } = useApp();
  const canManage = hasPermission(user, PERMISSIONS.SETTINGS_MANAGE);
  const canViewUsers = hasPermission(user, PERMISSIONS.USER_VIEW);
  const canManageUsers = hasPermission(user, PERMISSIONS.USER_MANAGE);
  const [activeArea, setActiveArea] = React.useState<SettingsArea>("general");
  const [settings, setSettings] = React.useState<Record<string, SettingValue>>({});
  const [build, setBuild] = React.useState<SettingsResponse["build"] | null>(null);
  const [summary, setSummary] = React.useState<CleanupSummary | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [saveSuccess, setSaveSuccess] = React.useState(false);
  const [cleanOpen, setCleanOpen] = React.useState(false);
  const [confirmation, setConfirmation] = React.useState("");
  const [cleaning, setCleaning] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    try {
      const response = await api.get<SettingsResponse>(`/api/settings${queryString({ companyId })}`);
      setSettings(response.settings);
      setSummary(response.cleanup);
      setBuild(response.build);
      setError(null);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  React.useEffect(() => { void load(); }, [load]);
  React.useEffect(() => {
    if (activeArea === "users" && !canViewUsers) setActiveArea("general");
    if ((activeArea === "security" || activeArea === "integrations" || activeArea === "data") && !canManage) setActiveArea("general");
  }, [activeArea, canManage, canViewUsers]);

  const setValue = (key: string, value: SettingValue) => {
    setSaveSuccess(false);
    setSettings((current) => ({ ...current, [key]: value }));
  };
  const save = async () => {
    if (!companyId) return;
    setSaving(true);
    setSaveSuccess(false);
    try {
      await api.patch("/api/settings", {
        companyId,
        settings: Object.fromEntries(EDITABLE_KEYS.map((key) => [key, settings[key]])),
      });
      setError(null);
      setSaveSuccess(true);
    } catch (err) {
      const message = formatApiError(err);
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const clean = async () => {
    if (!companyId || !summary) return;
    setCleaning(true);
    try {
      const result = await api.post<{ counts: Record<string, number>; deletedFiles: number }>("/api/settings/cleanup", { companyId, confirmation });
      toast.success(`Cleared ${result.counts.stores} stores, ${result.counts.employees} employees, and ${result.counts.payables} bills`);
      setCleanOpen(false);
      setConfirmation("");
      await load();
      setError(null);
    } catch (err) {
      const message = formatApiError(err);
      setError(message);
      toast.error(message);
    } finally {
      setCleaning(false);
    }
  };

  if (!companyId) return <Alert tone="warning">This account is not linked to a store workspace.</Alert>;
  if (loading) return <LoadingBlock />;

  const numberField = (key: string, label: string, min: number, max: number) => (
    <Field key={key} label={label} hint={`${min}–${max}`}>
      <Input type="number" min={min} max={max} value={Number(settings[key] ?? 0)} onChange={(event) => setValue(key, Number(event.target.value))} disabled={!canManage} />
    </Field>
  );
  const toggle = (key: string, label: string) => (
    <ToggleSetting key={key} label={label} checked={settings[key] === true} onChange={(value) => setValue(key, value)} disabled={!canManage} />
  );
  const showSave = canManage && (activeArea === "general" || activeArea === "security");
  const tabs: { key: SettingsArea; label: string }[] = [
    { key: "general", label: "General" },
    ...(canManage ? [{ key: "security" as const, label: "Security" }] : []),
    ...(canManage ? [{ key: "integrations" as const, label: "Integrations" }] : []),
    ...(canViewUsers ? [{ key: "users" as const, label: "Users & access" }] : []),
    ...(canManage ? [{ key: "data" as const, label: "Data" }] : []),
  ];

  return (
    <div>
      <PageHeader
        title="Settings"
        actions={showSave ? <Button size="sm" onClick={save} loading={saving} success={saveSuccess} successLabel="Settings saved"><Save className="size-4" strokeWidth={1.75} /> Save changes</Button> : undefined}
      />

      {error && <Alert tone="error" className="mb-4">{error}</Alert>}
      {!canManage && <Alert tone="info" className="mb-4">View-only access</Alert>}

      <div className="mb-6">
        <TabNav tabs={tabs} active={activeArea} onChange={(key) => setActiveArea(key as SettingsArea)} />
      </div>

      {activeArea === "general" && (
        <div className="space-y-4">
          <Card>
            <CardHeader title="Regional defaults" />
            <dl className="grid gap-4 p-5 sm:grid-cols-2">
              <div>
                <dt className="text-xs font-medium text-muted-foreground">Currency</dt>
                <dd className="mt-1 text-sm font-medium text-foreground">USD · US dollar</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-muted-foreground">Time zone</dt>
                <dd className="mt-1 text-sm font-medium text-foreground">America/Chicago</dd>
              </div>
            </dl>
          </Card>

          {build && (
            <Card>
              <CardHeader title="App version" />
              <dl className="grid gap-4 p-5 sm:grid-cols-2">
                <div><dt className="text-xs text-muted-foreground">Version</dt><dd className="mt-1 text-sm font-medium">v{build.version}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Build</dt><dd className="mt-1 font-mono text-sm" title={build.revision ?? undefined}>{build.revision?.slice(0, 12) ?? "Local development"}</dd></div>
              </dl>
            </Card>
          )}
          {!canViewUsers && <AccessSummary permissions={user.permissions} />}

          <Card>
            <CardHeader title="Bill defaults" />
            <div className="grid gap-4 p-5 sm:grid-cols-2 sm:items-start">
              {numberField("payable.defaultDueDays", "Default bill due days", 0, 365)}
              <div className="sm:pt-7">
                {toggle("approvals.paymentsRequired", "Require approval for payments")}
              </div>
            </div>
          </Card>

          <Card>
            <CardHeader title="Bank matching" />
            <div className="space-y-4 p-5">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {numberField("reconciliation.paymentToPostingToleranceDays", "Payment date window (days)", 0, 180)}
                {numberField("reconciliation.highConfidence", "High match score", 1, 100)}
                {numberField("reconciliation.mediumConfidence", "Medium match score", 1, 100)}
                {numberField("statements.maxUploadMb", "Maximum statement size (MB)", 1, 100)}
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                {toggle("reconciliation.requireUniqueEvidence", "Require a unique match")}
                {toggle("reconciliation.autoConfirmHigh", "Confirm strong matches automatically")}
              </div>
            </div>
          </Card>
        </div>
      )}

      {activeArea === "security" && canManage && (
        <div className="space-y-4">
          <Card>
            <CardHeader title="Payment controls" />
            <div className="p-5">
              <div className="max-w-md">
                {toggle("security.separationOfDuties", "Separate payment entry and approval")}
              </div>
            </div>
          </Card>

          <Card>
            <CardHeader title="Sign-in protection" />
            <div className="grid gap-4 p-5 sm:grid-cols-3">
              {numberField("security.maxLoginAttempts", "Allowed sign-in attempts", 1, 20)}
              {numberField("security.lockoutMinutes", "Lockout time (minutes)", 1, 1440)}
              {numberField("security.sessionTtlHours", "Session length (hours)", 1, 168)}
            </div>
          </Card>
        </div>
      )}

      {activeArea === "integrations" && canManage && <OpenAISettingsPanel />}

      {activeArea === "users" && canViewUsers && (
        <div className="space-y-4">
          <UserAccessPanel canManage={canManageUsers} />
          <AccessSummary permissions={user.permissions} />
        </div>
      )}

      {activeArea === "data" && canManage && summary && (
        <Card>
          <CardHeader title="Clear business data" />
          <div className="space-y-4 p-5">
            <div className="flex items-center gap-3 rounded-lg border border-destructive/25 bg-destructive/5 px-4 py-3">
              <AlertTriangle className="size-4 shrink-0 text-danger" strokeWidth={1.75} />
              <p className="text-sm font-medium text-foreground">This action cannot be undone.</p>
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-2 rounded-lg border border-border bg-muted/40 px-4 py-3 text-xs text-muted-foreground">
              {Object.entries(summary.counts).map(([key, count]) => (
                <span key={key}>
                  <span className="font-medium text-foreground tabular-nums">{count}</span> {COUNT_LABELS[key] ?? key}
                </span>
              ))}
            </div>
            <div>
              <Button size="sm" variant="danger" onClick={() => { setConfirmation(""); setCleanOpen(true); }}>
                <Trash2 className="size-4" strokeWidth={1.75} /> Clear business data
              </Button>
            </div>
          </div>
        </Card>
      )}

      <Modal open={cleanOpen} onClose={() => !cleaning && setCleanOpen(false)} title="Clear all business data" footer={(
        <>
          <Button size="sm" variant="ghost" onClick={() => setCleanOpen(false)} disabled={cleaning}>Cancel</Button>
          <Button size="sm" variant="danger" onClick={clean} loading={cleaning} disabled={confirmation !== "CLEAR" || cleaning}>Clear data</Button>
        </>
      )}>
        <Alert tone="warning" className="mb-4">This action cannot be undone.</Alert>
        <Field label="Type CLEAR to confirm">
          <Input value={confirmation} placeholder="CLEAR" onChange={(event) => setConfirmation(event.target.value)} autoComplete="off" />
        </Field>
      </Modal>
    </div>
  );
}
