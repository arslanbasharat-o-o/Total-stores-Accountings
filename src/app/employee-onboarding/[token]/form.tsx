"use client";

import * as React from "react";
import { CashReports } from "@/components/cash-reports";
import { api, formatApiError } from "@/lib/client";
import { PAYMENT_METHOD_LABELS } from "@/lib/constants";
import {
  Alert,
  Button,
  Card,
  CardHeader,
  Field,
  Input,
  LoadingBlock,
  PageHeader,
  Select,
  TabNav,
  toast,
} from "@/components/ui";

interface EmployeeProfile {
  id: string;
  name: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  salaryType: string;
  paymentMethod: string | null;
  secondaryPaymentMethod: string | null;
  bankName: string | null;
  bankAccountLast4: string | null;
  hasZelleDetails: boolean;
  storeName: string | null;
}

interface EmployeeDocument {
  id: string;
  type: "BANK_PROOF" | "IDENTITY" | "TAX_FORM" | "OTHER";
  fileName: string;
  sizeBytes: number;
  createdAt: string;
}

interface LinkData {
  expiresAt: string;
  employee: EmployeeProfile;
  documents: EmployeeDocument[];
}

interface FormState {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  address: string;
  salaryType: string;
  paymentMethod: string;
  secondaryPaymentMethod: string;
  bankName: string;
  bankAccount: string;
  bankRouting: string;
  ssn: string;
  dateOfBirth: string;
  driverLicenseNumber: string;
  zelleDetails: string;
}

function formFromProfile(employee: EmployeeProfile): FormState {
  return {
    firstName: employee.firstName,
    lastName: employee.lastName,
    email: employee.email ?? "",
    phone: employee.phone ?? "",
    address: employee.address ?? "",
    salaryType: employee.salaryType,
    paymentMethod: employee.paymentMethod ?? "",
    secondaryPaymentMethod: employee.secondaryPaymentMethod ?? "",
    bankName: employee.bankName ?? "",
    bankAccount: "",
    bankRouting: "",
    ssn: "",
    dateOfBirth: "",
    driverLicenseNumber: "",
    zelleDetails: "",
  };
}

export default function EmployeeOnboardingForm({ token }: { token: string }) {
  const [data, setData] = React.useState<LinkData | null>(null);
  const [form, setForm] = React.useState<FormState | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [uploadingType, setUploadingType] = React.useState<EmployeeDocument["type"] | null>(null);
  const [uploadError, setUploadError] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [tab, setTab] = React.useState("cash");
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
  if (!data || !form) {
    return <main className="flex min-h-screen items-center justify-center bg-background p-4"><Card className="w-full max-w-xl"><CardHeader title="Employee details link" /><div className="p-5"><Alert tone="error">{error ?? "This link is unavailable."}</Alert></div></Card></main>;
  }

  const update = (key: keyof FormState, value: string) => setForm((current) => current ? { ...current, [key]: value } : current);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (!form.email.trim() || !form.phone.trim() || !form.address.trim() || !form.paymentMethod) {
        setError("Enter your email, phone, address, and payment method.");
        setSaving(false);
        return;
      }
      const methods = [form.paymentMethod, form.secondaryPaymentMethod].filter(Boolean);
      if (form.secondaryPaymentMethod && form.secondaryPaymentMethod === form.paymentMethod) {
        setError("Choose two different payment methods.");
        setSaving(false);
        return;
      }
      if ((methods.includes("ACH") || methods.includes("WIRE")) && (!form.bankName.trim() || (!form.bankAccount.trim() && !data.employee.bankAccountLast4) || (!form.bankRouting.trim() && !data.employee.bankAccountLast4))) {
        setError("Enter the bank name, account number, and routing number for bank payments.");
        setSaving(false);
        return;
      }
      if (methods.includes("ZELLE") && !form.zelleDetails.trim() && !data.employee.hasZelleDetails) {
        setError("Enter the Zelle email address or phone number.");
        setSaving(false);
        return;
      }
      if ((methods.includes("ACH") || methods.includes("WIRE")) && !data.documents.some((document) => document.type === "BANK_PROOF")) {
        setError("Upload a bank verification document before submitting bank details.");
        setSaving(false);
        return;
      }
      if ((form.bankAccount.trim() || form.bankRouting.trim()) && !data.documents.some((document) => document.type === "BANK_PROOF")) {
        setError("Upload a bank verification document before submitting bank details.");
        setSaving(false);
        return;
      }
      await api.post(`/api/employee-onboarding/${encodeURIComponent(token)}`, {
        firstName: form.firstName,
        lastName: form.lastName,
        email: form.email,
        phone: form.phone,
        address: form.address,
        salaryType: form.salaryType,
        paymentMethod: form.paymentMethod || null,
        secondaryPaymentMethod: form.secondaryPaymentMethod || null,
        bankName: form.bankName,
        ...(form.bankAccount.trim() ? { bankAccount: form.bankAccount } : {}),
        ...(form.bankRouting.trim() ? { bankRouting: form.bankRouting } : {}),
        ...(form.ssn.trim() ? { ssn: form.ssn } : {}),
        ...(form.dateOfBirth ? { dateOfBirth: form.dateOfBirth } : {}),
        ...(form.driverLicenseNumber.trim() ? { driverLicenseNumber: form.driverLicenseNumber } : {}),
        ...(form.zelleDetails.trim() ? { zelleDetails: form.zelleDetails } : {}),
      });
      setSubmitted(true);
      const refreshed = await api.get<LinkData>(`/api/employee-onboarding/${encodeURIComponent(token)}`);
      setData(refreshed);
      setForm(formFromProfile(refreshed.employee));
      toast.success("Details saved");
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const uploadDocument = async (type: EmployeeDocument["type"], file?: File) => {
    if (!file || uploadingType) return;
    setUploadingType(type);
    setUploadError(null);
    try {
      const formData = new FormData();
      formData.set("file", file);
      formData.set("type", type);
      const uploaded = await api.upload<EmployeeDocument>(`/api/employee-onboarding/${encodeURIComponent(token)}/documents`, formData);
      setData((current) => current ? { ...current, documents: [...current.documents, uploaded] } : current);
    } catch (err) {
      setUploadError(formatApiError(err));
    } finally {
      setUploadingType(null);
    }
  };

  return (
    <main className="min-h-screen bg-background px-4 py-8 sm:px-6">
      <div className="mx-auto w-full max-w-7xl">
        <PageHeader
          title="Employee portal"
          actions={
            <p className="text-sm text-muted-foreground">
              {data.employee.name}
              {data.employee.storeName ? ` · ${data.employee.storeName}` : ""}
            </p>
          }
        />
        <div className="mb-5">
          <TabNav
            tabs={[
              { key: "cash", label: "Cash reports" },
              { key: "profile", label: "My details" },
            ]}
            active={tab}
            onChange={setTab}
          />
        </div>
        {tab === "cash" ? (
          <CashReports endpoint={`/api/employee-onboarding/${encodeURIComponent(token)}/cash`} employee />
        ) : (
          <div className="space-y-5">
            {submitted && <Alert tone="success">Your details were saved. This link stays available for updates and cash reports.</Alert>}
            {error && <Alert tone="error">{error}</Alert>}
            <Alert tone="info">Use the first and last name from your invitation. Bank proof is required when you enter new bank details. Identity details and documents can be skipped if unavailable.</Alert>
            <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
              <Card>
                <CardHeader title="Profile and pay details" />
                <form onSubmit={submit} className="space-y-6 p-5 sm:p-6">
                  <section className="space-y-4">
                    <h3 className="text-sm font-medium text-foreground">Personal details</h3>
                    <div className="grid items-start gap-4 sm:grid-cols-2">
                      <Field label="First name">
                        <Input value={form.firstName} onChange={(event) => update("firstName", event.target.value)} autoComplete="given-name" required />
                      </Field>
                      <Field label="Last name">
                        <Input value={form.lastName} onChange={(event) => update("lastName", event.target.value)} autoComplete="family-name" required />
                      </Field>
                      <Field label="Email">
                        <Input type="email" value={form.email} onChange={(event) => update("email", event.target.value)} autoComplete="email" required />
                      </Field>
                      <Field label="Phone">
                        <Input value={form.phone} onChange={(event) => update("phone", event.target.value)} autoComplete="tel" required />
                      </Field>
                      <Field label="Address" className="sm:col-span-2">
                        <Input value={form.address} onChange={(event) => update("address", event.target.value)} autoComplete="street-address" required />
                      </Field>
                    </div>
                  </section>
                  <section className="space-y-4 border-t border-border pt-5">
                    <h3 className="text-sm font-medium text-foreground">Pay and Zelle details</h3>
                    <div className="grid items-start gap-4 sm:grid-cols-2">
                      <Field label="Salary type">
                        <Select value={form.salaryType} onChange={(event) => update("salaryType", event.target.value)}>
                          <option value="FIXED">Fixed</option>
                          <option value="HOURLY">Hourly</option>
                        </Select>
                      </Field>
                      <Field label="Payment method">
                        <Select
                          value={form.paymentMethod}
                          onChange={(event) => {
                            const next = event.target.value;
                            setForm((current) => current ? {
                              ...current,
                              paymentMethod: next,
                              secondaryPaymentMethod: next && current.secondaryPaymentMethod === next ? "" : !next ? "" : current.secondaryPaymentMethod,
                            } : current);
                          }}
                          required
                        >
                          <option value="">Choose a payment method</option>
                          {Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </Select>
                      </Field>
                      <Field label="Secondary payment method" hint="Optional · for split pay (e.g. Cash)">
                        <Select
                          value={form.secondaryPaymentMethod}
                          disabled={!form.paymentMethod}
                          onChange={(event) => update("secondaryPaymentMethod", event.target.value)}
                        >
                          <option value="">None</option>
                          {Object.entries(PAYMENT_METHOD_LABELS)
                            .filter(([value]) => value !== form.paymentMethod)
                            .map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </Select>
                      </Field>
                      <Field label="Bank name">
                        <Input value={form.bankName} onChange={(event) => update("bankName", event.target.value)} autoComplete="organization" />
                      </Field>
                      <Field label="Zelle email or phone">
                        <Input placeholder="Email or mobile registered with Zelle" value={form.zelleDetails} onChange={(event) => update("zelleDetails", event.target.value)} autoComplete="off" />
                      </Field>
                      <Field label="New bank account number" hint={data.employee.bankAccountLast4 ? `Current ending in ••••${data.employee.bankAccountLast4}` : "Leave blank if not used"}>
                        <Input type="password" autoComplete="new-password" value={form.bankAccount} onChange={(event) => update("bankAccount", event.target.value)} />
                      </Field>
                      <Field label="New bank routing number" hint="Leave blank if not used">
                        <Input type="password" autoComplete="new-password" value={form.bankRouting} onChange={(event) => update("bankRouting", event.target.value)} />
                      </Field>
                    </div>
                  </section>
                  <section className="space-y-4 border-t border-border pt-5">
                    <h3 className="text-sm font-medium text-foreground">Identity (optional)</h3>
                    <div className="grid items-start gap-4 sm:grid-cols-2">
                      <Field label="SSN" hint="Optional when unavailable">
                        <Input autoComplete="off" value={form.ssn} onChange={(event) => update("ssn", event.target.value)} />
                      </Field>
                      <Field label="Date of birth" hint="Optional when unavailable">
                        <Input type="date" autoComplete="bday" value={form.dateOfBirth} onChange={(event) => update("dateOfBirth", event.target.value)} />
                      </Field>
                      <Field label="Driver’s license number" hint="Optional when unavailable">
                        <Input autoComplete="off" value={form.driverLicenseNumber} onChange={(event) => update("driverLicenseNumber", event.target.value)} />
                      </Field>
                    </div>
                  </section>
                  <div className="flex justify-end border-t border-border pt-4">
                    <Button type="submit" loading={saving} loadingLabel="Saving details…" disabled={Boolean(uploadingType)}>Save details</Button>
                  </div>
                </form>
              </Card>
              <Card>
                <CardHeader title="Documents" />
                <div className="space-y-4 p-5 sm:p-6">
                  <p className="text-xs leading-relaxed text-muted-foreground">Uploads are encrypted before storage. Identity and tax documents are optional.</p>
                  {uploadError && <Alert tone="error">{uploadError}</Alert>}
                  {(["BANK_PROOF", "IDENTITY", "TAX_FORM"] as const).map((type) => {
                    const label = type === "BANK_PROOF" ? "Bank verification document" : type === "IDENTITY" ? "Identity document" : "Tax document";
                    const documents = data.documents.filter((document) => document.type === type);
                    return (
                      <Field key={type} label={label} hint={type === "BANK_PROOF" ? "Required when you submit new bank details" : "Optional"}>
                        {documents.length > 0 && <p className="mb-2 text-xs text-success">{documents.map((document) => document.fileName).join(", ")}</p>}
                        <Input
                          type="file"
                          accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                          disabled={Boolean(uploadingType)}
                          className="h-auto py-2 text-xs file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-foreground hover:file:bg-muted/80"
                          onChange={(event) => {
                            void uploadDocument(type, event.currentTarget.files?.[0]);
                            event.currentTarget.value = "";
                          }}
                        />
                        {uploadingType === type && <p className="mt-1 text-xs text-muted-foreground">Encrypting and uploading…</p>}
                      </Field>
                    );
                  })}
                </div>
              </Card>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
