"use client";

import * as React from "react";
import { api, formatApiError } from "@/lib/client";
import { centsToMajorString, parseAmountToCents } from "@/lib/money";
import { PAYMENT_METHOD_LABELS } from "@/lib/constants";
import {
  Alert,
  Button,
  Card,
  CardHeader,
  Field,
  Input,
  LoadingBlock,
  Select,
  toast,
} from "@/components/ui";

interface EmployeeProfile {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  salaryType: string;
  fixedSalaryCents: number | null;
  hourlyRateCents: number | null;
  paymentMethod: string | null;
  bankName: string | null;
  bankAccountLast4: string | null;
  storeName: string | null;
}

interface LinkData {
  expiresAt: string;
  employee: EmployeeProfile;
}

interface FormState {
  name: string;
  email: string;
  phone: string;
  address: string;
  salaryType: string;
  fixedSalary: string;
  hourlyRate: string;
  paymentMethod: string;
  bankName: string;
  bankAccount: string;
  bankRouting: string;
}

function formFromProfile(employee: EmployeeProfile): FormState {
  return {
    name: employee.name,
    email: employee.email ?? "",
    phone: employee.phone ?? "",
    address: employee.address ?? "",
    salaryType: employee.salaryType,
    fixedSalary: employee.fixedSalaryCents == null ? "" : centsToMajorString(employee.fixedSalaryCents),
    hourlyRate: employee.hourlyRateCents == null ? "" : centsToMajorString(employee.hourlyRateCents),
    paymentMethod: employee.paymentMethod ?? "",
    bankName: employee.bankName ?? "",
    bankAccount: "",
    bankRouting: "",
  };
}

export default function EmployeeOnboardingForm({ token }: { token: string }) {
  const [data, setData] = React.useState<LinkData | null>(null);
  const [form, setForm] = React.useState<FormState | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [submitted, setSubmitted] = React.useState(false);

  React.useEffect(() => {
    api.get<LinkData>(`/api/employee-onboarding/${encodeURIComponent(token)}`)
      .then((result) => {
        setData(result);
        setForm(formFromProfile(result.employee));
      })
      .catch((err) => setError(formatApiError(err)))
      .finally(() => setLoading(false));
  }, [token]);

  if (loading) return <main className="flex min-h-screen items-center justify-center p-4"><LoadingBlock /></main>;
  if (error || !data || !form) {
    return <main className="flex min-h-screen items-center justify-center bg-background p-4"><Card className="w-full max-w-xl"><CardHeader title="Employee details link" /><div className="p-5"><Alert tone="error">{error ?? "This link is unavailable."}</Alert></div></Card></main>;
  }
  if (submitted) {
    return <main className="flex min-h-screen items-center justify-center bg-background p-4"><Card className="w-full max-w-xl"><CardHeader title="Details received" /><div className="p-5"><Alert tone="success">Your employee details were saved. You can close this page.</Alert></div></Card></main>;
  }

  const update = (key: keyof FormState, value: string) => setForm((current) => current ? { ...current, [key]: value } : current);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.post(`/api/employee-onboarding/${encodeURIComponent(token)}`, {
        name: form.name,
        email: form.email,
        phone: form.phone,
        address: form.address,
        salaryType: form.salaryType,
        fixedSalaryCents: form.salaryType === "FIXED" && form.fixedSalary.trim() ? parseAmountToCents(form.fixedSalary) : null,
        hourlyRateCents: form.salaryType === "HOURLY" && form.hourlyRate.trim() ? parseAmountToCents(form.hourlyRate) : null,
        paymentMethod: form.paymentMethod || null,
        bankName: form.bankName,
        ...(form.bankAccount.trim() ? { bankAccount: form.bankAccount } : {}),
        ...(form.bankRouting.trim() ? { bankRouting: form.bankRouting } : {}),
      });
      setSubmitted(true);
      toast.success("Details saved");
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="min-h-screen bg-background px-4 py-8 sm:px-6">
      <div className="mx-auto w-full max-w-2xl space-y-5">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-primary">Employee details</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground">Confirm your payroll information</h1>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">This one-time link is for {data.employee.storeName ?? "your assigned store"} and expires {new Date(data.expiresAt).toLocaleDateString()}.</p>
        </div>
        <Card>
          <form onSubmit={submit} className="space-y-5 p-5 sm:p-6">
            {error && <Alert tone="error">{error}</Alert>}
            <Alert tone="info">Enter your name exactly as shown on the invitation. Your name is matched to the employee record before anything is saved.</Alert>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Full name" hint="Required name confirmation">
                <Input value={form.name} onChange={(event) => update("name", event.target.value)} required />
              </Field>
              <Field label="Email">
                <Input type="email" value={form.email} onChange={(event) => update("email", event.target.value)} autoComplete="email" />
              </Field>
              <Field label="Phone">
                <Input value={form.phone} onChange={(event) => update("phone", event.target.value)} autoComplete="tel" />
              </Field>
              <Field label="Bank name">
                <Input value={form.bankName} onChange={(event) => update("bankName", event.target.value)} autoComplete="organization" />
              </Field>
              <Field label="Address" className="sm:col-span-2">
                <Input value={form.address} onChange={(event) => update("address", event.target.value)} autoComplete="street-address" />
              </Field>
              <Field label="Salary type">
                <Select value={form.salaryType} onChange={(event) => update("salaryType", event.target.value)}>
                  <option value="FIXED">Fixed</option>
                  <option value="HOURLY">Hourly</option>
                </Select>
              </Field>
              {form.salaryType === "FIXED" ? (
                <Field label="Monthly salary">
                  <Input inputMode="decimal" value={form.fixedSalary} onChange={(event) => update("fixedSalary", event.target.value)} placeholder="0.00" />
                </Field>
              ) : (
                <Field label="Hourly rate">
                  <Input inputMode="decimal" value={form.hourlyRate} onChange={(event) => update("hourlyRate", event.target.value)} placeholder="0.00" />
                </Field>
              )}
              <Field label="Payment method">
                <Select value={form.paymentMethod} onChange={(event) => update("paymentMethod", event.target.value)}>
                  <option value="">Not set</option>
                  {Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </Select>
              </Field>
              <Field label="New bank account number" hint={data.employee.bankAccountLast4 ? `Current ending in ••••${data.employee.bankAccountLast4}` : "Leave blank to keep the current value"}>
                <Input type="password" autoComplete="new-password" value={form.bankAccount} onChange={(event) => update("bankAccount", event.target.value)} />
              </Field>
              <Field label="New bank routing number" hint="Leave blank to keep the current value">
                <Input type="password" autoComplete="new-password" value={form.bankRouting} onChange={(event) => update("bankRouting", event.target.value)} />
              </Field>
            </div>
            <div className="flex justify-end border-t border-border pt-4">
              <Button type="submit" loading={saving} loadingLabel="Saving details…">Save details</Button>
            </div>
          </form>
        </Card>
      </div>
    </main>
  );
}
