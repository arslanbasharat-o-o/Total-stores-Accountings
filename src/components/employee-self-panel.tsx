"use client";

import * as React from "react";
import { Upload } from "lucide-react";
import { api, formatApiError } from "@/lib/client";
import { PAYMENT_METHOD_LABELS } from "@/lib/constants";
import { formatCents } from "@/lib/money";
import {
  Alert,
  Button,
  Card,
  CardHeader,
  Field,
  Input,
  LoadingBlock,
  Select,
  StatusBadge,
  Table,
  Td,
  Th,
  toast,
} from "@/components/ui";

interface EmployeeSelfData {
  employee: {
    id: string;
    employeeNumber: string;
    name: string;
    firstName: string;
    lastName: string;
    email: string | null;
    phone: string | null;
    address: string | null;
    salaryType: "FIXED" | "HOURLY";
    fixedSalaryCents: number | null;
    hourlyRateCents: number | null;
    paymentMethod: string | null;
    secondaryPaymentMethod: string | null;
    bankName: string | null;
    bankAccountLast4: string | null;
    hasZelleDetails: boolean;
    status: string;
    stores: { id: string; name: string }[];
    bankVerification: { status: string; verifiedAt: string | null } | null;
  };
  documents: { id: string; type: string; fileName: string; sizeBytes: number; createdAt: string }[];
  salaryRecords: {
    id: string;
    periodYear: number;
    periodMonth: number;
    periodIndex: number;
    dueDate: string | null;
    netSalaryCents: number;
    status: string;
    store: { name: string };
    payable: { paidCents: number; totalAmountCents: number; verifiedCents: number; cashVerifiedCents: number } | null;
  }[];
}

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function periodText(year: number, month: number, index: number) {
  const m = MONTH_SHORT[month - 1] ?? String(month);
  if (index === 1) return `${m} 1–15, ${year}`;
  if (index === 2) return `${m} 16–end, ${year}`;
  return `${m} ${year}`;
}

export function EmployeeSelfSection() {
  const [data, setData] = React.useState<EmployeeSelfData | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [uploadingType, setUploadingType] = React.useState<string | null>(null);
  const [form, setForm] = React.useState({
    email: "",
    phone: "",
    address: "",
    paymentMethod: "",
    secondaryPaymentMethod: "",
    bankName: "",
    zelleDetails: "",
    bankAccount: "",
    bankRouting: "",
  });

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<EmployeeSelfData | null>("/api/me/employee");
      setData(res);
      if (res) {
        setForm({
          email: res.employee.email ?? "",
          phone: res.employee.phone ?? "",
          address: res.employee.address ?? "",
          paymentMethod: res.employee.paymentMethod ?? "",
          secondaryPaymentMethod: res.employee.secondaryPaymentMethod ?? "",
          bankName: res.employee.bankName ?? "",
          zelleDetails: "",
          bankAccount: "",
          bankRouting: "",
        });
      }
      setError(null);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <div className="mt-4"><LoadingBlock label="Loading employee details…" /></div>;
  if (!data) return null;

  const { employee, documents, salaryRecords } = data;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.patch("/api/me/employee", {
        email: form.email,
        phone: form.phone,
        address: form.address,
        paymentMethod: form.paymentMethod,
        secondaryPaymentMethod: form.secondaryPaymentMethod || null,
        bankName: form.bankName,
        ...(form.zelleDetails.trim() ? { zelleDetails: form.zelleDetails } : {}),
        ...(form.bankAccount.trim() ? { bankAccount: form.bankAccount } : {}),
        ...(form.bankRouting.trim() ? { bankRouting: form.bankRouting } : {}),
      });
      toast.success("My details updated");
      await load();
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const uploadDoc = async (type: "BANK_PROOF" | "IDENTITY" | "TAX_FORM", file?: File) => {
    if (!file || uploadingType) return;
    setUploadingType(type);
    setError(null);
    try {
      const fd = new FormData();
      fd.set("file", file);
      fd.set("type", type);
      await api.upload("/api/me/employee/documents", fd);
      toast.success("Document uploaded");
      await load();
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setUploadingType(null);
    }
  };

  return (
    <div className="mt-4 space-y-4">
      <Card>
        <CardHeader
          title="My employee details & banking"
          action={<StatusBadge status={employee.status} />}
        />
        <form onSubmit={save} className="space-y-4 p-5">
          {error && <Alert tone="error">{error}</Alert>}
          <div className="grid gap-3 rounded-lg border border-border bg-muted/20 p-3 text-xs sm:grid-cols-3">
            <div>
              <p className="text-muted-foreground">Employee #</p>
              <p className="mt-0.5 font-medium text-foreground tabular-nums">{employee.employeeNumber}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Assigned stores</p>
              <p className="mt-0.5 font-medium text-foreground">
                {employee.stores.length ? employee.stores.map((s) => s.name).join(", ") : "—"}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground">Pay rate</p>
              <p className="mt-0.5 font-medium text-foreground tabular-nums">
                {employee.salaryType === "HOURLY"
                  ? employee.hourlyRateCents != null
                    ? `${formatCents(employee.hourlyRateCents)}/hr`
                    : "Hourly"
                  : employee.fixedSalaryCents != null
                    ? `${formatCents(employee.fixedSalaryCents)}/mo`
                    : "Fixed"}
              </p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Email">
              <Input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </Field>
            <Field label="Phone">
              <Input required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </Field>
            <Field label="Address" className="sm:col-span-2">
              <Input required value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </Field>
            <Field label="Payment method">
              <Select
                required
                value={form.paymentMethod}
                onChange={(e) => {
                  const next = e.target.value;
                  setForm({
                    ...form,
                    paymentMethod: next,
                    secondaryPaymentMethod: next && form.secondaryPaymentMethod === next ? "" : !next ? "" : form.secondaryPaymentMethod,
                  });
                }}
              >
                <option value="">Choose payment method</option>
                {Object.entries(PAYMENT_METHOD_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </Select>
            </Field>
            <Field label="Secondary payment method" hint="Optional · for split pay">
              <Select
                value={form.secondaryPaymentMethod}
                disabled={!form.paymentMethod}
                onChange={(e) => setForm({ ...form, secondaryPaymentMethod: e.target.value })}
              >
                <option value="">None</option>
                {Object.entries(PAYMENT_METHOD_LABELS)
                  .filter(([k]) => k !== form.paymentMethod)
                  .map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
              </Select>
            </Field>
            <Field label="Bank name">
              <Input value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} />
            </Field>
            <Field label="Zelle email or phone" hint={employee.hasZelleDetails ? "Saved (enter to replace)" : "Optional"}>
              <Input value={form.zelleDetails} onChange={(e) => setForm({ ...form, zelleDetails: e.target.value })} placeholder="Email or phone" />
            </Field>
            <Field label="New bank account #" hint={employee.bankAccountLast4 ? `Current ending in ••••${employee.bankAccountLast4}` : "Leave blank to keep"}>
              <Input type="password" autoComplete="new-password" value={form.bankAccount} onChange={(e) => setForm({ ...form, bankAccount: e.target.value })} />
            </Field>
            <Field label="New bank routing #" hint="Leave blank to keep">
              <Input type="password" autoComplete="new-password" value={form.bankRouting} onChange={(e) => setForm({ ...form, bankRouting: e.target.value })} />
            </Field>
          </div>

          <div className="space-y-2 border-t border-border pt-4">
            <p className="text-xs font-medium text-foreground">Encrypted documents</p>
            <div className="grid gap-3 sm:grid-cols-3">
              {(["BANK_PROOF", "IDENTITY", "TAX_FORM"] as const).map((docType) => {
                const label = docType === "BANK_PROOF" ? "Bank proof" : docType === "IDENTITY" ? "ID document" : "Tax form";
                const existing = documents.filter((d) => d.type === docType);
                return (
                  <label key={docType} className="flex cursor-pointer flex-col justify-between gap-2 rounded-lg border border-border p-3 text-xs hover:bg-muted/30">
                    <div>
                      <p className="font-medium text-foreground">{label}</p>
                      <p className="mt-0.5 truncate text-muted-foreground">
                        {existing.length ? existing.map((d) => d.fileName).join(", ") : "None uploaded"}
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1.5 font-medium text-primary">
                      <Upload className="size-3.5" />
                      {uploadingType === docType ? "Uploading…" : "Upload PDF/Image"}
                    </span>
                    <input
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                      className="sr-only"
                      disabled={Boolean(uploadingType)}
                      onChange={(e) => {
                        void uploadDoc(docType, e.currentTarget.files?.[0]);
                        e.currentTarget.value = "";
                      }}
                    />
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end border-t border-border pt-4">
            <Button type="submit" loading={saving}>Save my details</Button>
          </div>
        </form>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="My salary history" />
        {salaryRecords.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-muted-foreground">No salary records yet.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Period</Th>
                <Th>Store</Th>
                <Th align="right">Net salary</Th>
                <Th align="right">Paid</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {salaryRecords.map((row) => (
                <tr key={row.id} className="hover:bg-muted/40">
                  <Td className="whitespace-nowrap font-medium text-foreground">
                    {periodText(row.periodYear, row.periodMonth, row.periodIndex)}
                  </Td>
                  <Td className="whitespace-nowrap text-xs text-muted-foreground">{row.store.name}</Td>
                  <Td align="right" className="tabular-nums">{formatCents(row.netSalaryCents)}</Td>
                  <Td align="right" className="tabular-nums">{formatCents(row.payable?.paidCents ?? 0)}</Td>
                  <Td><StatusBadge status={row.status} /></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
