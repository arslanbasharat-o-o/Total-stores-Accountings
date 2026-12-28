"use client";

import * as React from "react";
import { AlertTriangle, Save, Trash2 } from "lucide-react";
import { useApp } from "@/components/providers";
import { UserAccessPanel } from "@/components/settings/user-access";
import { AccessSummary } from "@/components/settings/access-summary";
import { WhatsAppSettingsPanel } from "@/components/settings/whatsapp-settings";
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
  "payable.defaultDueDays",
  "approvals.paymentsRequired",
  "reconciliation.paymentToPostingToleranceDays",
  "reconciliation.highConfidence",
  "reconciliation.mediumConfidence",
  "reconciliation.requireUniqueEvidence",
  "reconciliation.autoConfirmHigh",
  "statements.maxUploadMb",
  "security.separationOfDuties",
  "security.maxLoginAttempts",
  "security.lockoutMinutes",
  "security.sessionTtlHours",
];

const COUNT_LABELS: Record<string, string> = {
  stores: "Stores",
  employees: "Employees",
  vendors: "Vendors",
  recurring: "Recurring schedules",
  payables: "Expenses",
  payments: "Payments",
  bankAccounts: "Bank accounts",
  statements: "Statements",
  transactions: "Statement entries",
  salaryImports: "Salary imports",
  importDrafts: "Saved import files",
  cashReports: "Cash reports",
};

function ToggleSetting({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label
      className={cn(
        "flex min-h-11 items-center justify-between gap-4 rounded-lg border border-border bg-input px-3.5 py-2 shadow-neu-inset transition-colors",
        disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:border-ring/50",
      )}
    >
      <span className="min-w-0">
        <span className="block text-sm font-medium text-foreground">{label}</span>
        {hint && <span className="mt-0.5 block text-xs text-muted-foreground">{hint}</span>}
      </span>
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
        <span
          className="absolute inset-0 rounded-full border border-border/70 bg-muted transition-colors peer-checked:border-primary peer-checked:bg-primary"
          aria-hidden="true"
        />
        <span
          className="pointer-events-none absolute left-0.5 top-0.5 size-4 rounded-full bg-card transition-transform duration-150 peer-checked:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-ring"
          aria-hidden="true"
        />
      </span>
    </label>
  );
}

export default function SettingsPage() {
  const { companyId, user, refreshKey } = useApp();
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

  React.useEffect(() => {
    void load();
  }, [load, refreshKey]);

  React.useEffect(() => {
    if (activeArea === "users" && !canViewUsers) setActiveArea("general");
    if ((activeArea === "security" || activeArea === "integrations" || activeArea === "data") && !canManage) {
      setActiveArea("general");
    }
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
      toast.success("Settings saved");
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
      const result = await api.post<{ counts: Record<string, number>; deletedFiles: number }>(
        "/api/settings/cleanup",
        { companyId, confirmation },
      );
      toast.success(
        `Cleared ${result.counts.stores} stores, ${result.counts.employees} employees, and ${result.counts.payables} expenses`,
      );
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
  if (loading && !build) return <LoadingBlock />;

  const numberField = (key: string, label: string, min: number, max: number) => (
    <Field key={key} label={label} hint={`${min}–${max}`}>
      <Input
        type="number"
        min={min}
        max={max}
        value={Number(settings[key] ?? 0)}
        onChange={(event) => setValue(key, Number(event.target.value))}
        disabled={!canManage}
        className="h-10 tabular-nums"
      />
    </Field>
  );

  const toggle = (key: string, label: string, hint?: string) => (
    <ToggleSetting
      key={key}
      label={label}
      hint={hint}
      checked={settings[key] === true}
      onChange={(value) => setValue(key, value)}
      disabled={!canManage}
    />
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
        actions={
          showSave ? (
            <Button
              onClick={save}
              loading={saving}
              success={saveSuccess}
              successLabel="Settings saved"
            >
              <Save className="size-4" strokeWidth={1.5} /> Save changes
            </Button>
          ) : undefined
        }
      />

      {error && <Alert tone="error" className="mb-4">{error}</Alert>}
      {!canManage && <Alert tone="info" className="mb-4">View-only access</Alert>}

      <div className="mb-5">
        <TabNav tabs={tabs} active={activeArea} onChange={(key) => setActiveArea(key as SettingsArea)} persistKey="settings.tab" />
      </div>

      {activeArea === "general" && (
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
          <Card className="overflow-hidden">
            <CardHeader title="Workspace rules" />
            <div className="divide-y divide-border">
              <div className="space-y-3 p-4">
                <p className="text-xs font-medium text-muted-foreground">Expenses & approvals</p>
                <div className="grid gap-3 sm:grid-cols-2 sm:items-start">
                  {numberField("payable.defaultDueDays", "Default expense due days", 0, 365)}
                  <div className="sm:pt-6">
                    {toggle("approvals.paymentsRequired", "Require approval for payments")}
                  </div>
                </div>
              </div>

              <div className="space-y-3 p-4">
                <p className="text-xs font-medium text-muted-foreground">Bank matching</p>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {numberField("reconciliation.paymentToPostingToleranceDays", "Date window (days)", 0, 180)}
                  {numberField("reconciliation.highConfidence", "High match score", 1, 100)}
                  {numberField("reconciliation.mediumConfidence", "Medium match score", 1, 100)}
                  {numberField("statements.maxUploadMb", "Max statement (MB)", 1, 100)}
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  {toggle("reconciliation.requireUniqueEvidence", "Require a unique match")}
                  {toggle("reconciliation.autoConfirmHigh", "Confirm strong matches automatically")}
                </div>
              </div>
            </div>
          </Card>

          <div className="space-y-4">
            <Card className="overflow-hidden">
              <CardHeader title="Workspace details" />
              <dl className="divide-y divide-border text-sm">
                <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                  <dt className="text-xs text-muted-foreground">Currency</dt>
                  <dd className="text-xs font-medium text-foreground">USD · US dollar</dd>
                </div>
                <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                  <dt className="text-xs text-muted-foreground">Time zone</dt>
                  <dd className="text-xs font-medium text-foreground">America/Chicago</dd>
                </div>
                {build && (
                  <>
                    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                      <dt className="text-xs text-muted-foreground">Version</dt>
                      <dd className="text-xs font-medium text-foreground tabular-nums">v{build.version}</dd>
                    </div>
                    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
                      <dt className="text-xs text-muted-foreground">Build</dt>
                      <dd className="font-mono text-xs text-foreground" title={build.revision ?? undefined}>
                        {build.revision?.slice(0, 12) ?? "Local development"}
                      </dd>
                    </div>
                  </>
                )}
              </dl>
            </Card>

            {!canViewUsers && <AccessSummary permissions={user.permissions} />}
          </div>
        </div>
      )}

      {activeArea === "security" && canManage && (
        <Card className="overflow-hidden">
          <CardHeader title="Security controls" />
          <div className="divide-y divide-border">
            <div className="space-y-3 p-4">
              <p className="text-xs font-medium text-muted-foreground">Payment controls</p>
              <div className="max-w-lg">
                {toggle(
                  "security.separationOfDuties",
                  "Separate payment entry and approval",
                  "Require a different user to approve recorded payments",
                )}
              </div>
            </div>

            <div className="space-y-3 p-4">
              <p className="text-xs font-medium text-muted-foreground">Sign-in protection</p>
              <div className="grid gap-3 sm:grid-cols-3">
                {numberField("security.maxLoginAttempts", "Allowed sign-in attempts", 1, 20)}
                {numberField("security.lockoutMinutes", "Lockout time (minutes)", 1, 1440)}
                {numberField("security.sessionTtlHours", "Session length (hours)", 1, 168)}
              </div>
            </div>
          </div>
        </Card>
      )}

      {activeArea === "integrations" && canManage && <div className="space-y-4"><OpenAISettingsPanel /><WhatsAppSettingsPanel /></div>}

      {activeArea === "users" && canViewUsers && (
        <UserAccessPanel canManage={canManageUsers} />
      )}

      {activeArea === "data" && canManage && summary && (
        <Card className="overflow-hidden">
          <CardHeader title="Workspace data" />
          <div className="divide-y divide-border">
            <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-3 lg:grid-cols-6">
              {Object.entries(summary.counts).map(([key, count]) => (
                <div key={key} className="rounded-lg border border-border bg-muted/25 px-3 py-2.5">
                  <p className="text-xs text-muted-foreground">{COUNT_LABELS[key] ?? key}</p>
                  <p className="mt-1 text-base font-medium text-foreground tabular-nums">{count}</p>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 p-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" strokeWidth={1.5} />
                <div>
                  <p className="text-sm font-medium text-foreground">Clear business data</p>
                  <p className="text-xs text-muted-foreground">
                    Removes stores, expenses, payments, statements, and imports. This cannot be undone.
                  </p>
                </div>
              </div>
              <Button size="sm" variant="danger" onClick={() => { setConfirmation(""); setCleanOpen(true); }}>
                <Trash2 className="size-4" strokeWidth={1.75} /> Clear business data
              </Button>
            </div>
          </div>
        </Card>
      )}

      <Modal
        open={cleanOpen}
        onClose={() => !cleaning && setCleanOpen(false)}
        title="Clear all business data"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setCleanOpen(false)} disabled={cleaning}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={clean}
              loading={cleaning}
              disabled={confirmation !== "CLEAR" || cleaning}
            >
              Clear data
            </Button>
          </>
        }
      >
        <Alert tone="warning" className="mb-4">This action cannot be undone.</Alert>
        <Field label="Type CLEAR to confirm">
          <Input
            value={confirmation}
            placeholder="CLEAR"
            onChange={(event) => setConfirmation(event.target.value)}
            autoComplete="off"
          />
        </Field>
      </Modal>
    </div>
  );
}
