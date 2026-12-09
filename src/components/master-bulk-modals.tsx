"use client";

import * as React from "react";
import { Plus, Trash2 } from "lucide-react";
import { api, formatApiError } from "@/lib/client";
import { parseAmountToCents } from "@/lib/money";
import { PAYMENT_METHOD_LABELS } from "@/lib/constants";
import {
  Alert,
  Button,
  Field,
  Input,
  Modal,
  Select,
  Table,
  Td,
  Th,
  toast,
} from "@/components/ui";

interface BulkStoreRow {
  key: string;
  name: string;
  addressLine1: string;
  city: string;
  state: string;
  postalCode: string;
  rentAmount: string;
  landlordPayee: string;
  landlordBankAccount: string;
  landlordBankRouting: string;
  notes: string;
}

function emptyStoreRow(): BulkStoreRow {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: "",
    addressLine1: "",
    city: "",
    state: "",
    postalCode: "",
    rentAmount: "",
    landlordPayee: "",
    landlordBankAccount: "",
    landlordBankRouting: "",
    notes: "",
  };
}

export function BulkStoresModal({
  open,
  onClose,
  onSaved,
  companyId,
  canManageDetails,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  companyId: string;
  canManageDetails: boolean;
}) {
  const [rows, setRows] = React.useState<BulkStoreRow[]>([emptyStoreRow(), emptyStoreRow()]);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setError(null);
    setRows([emptyStoreRow(), emptyStoreRow()]);
  }, [open]);

  const updateRow = (key: string, patch: Partial<BulkStoreRow>) => {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  const submit = async () => {
    setError(null);
    const nonEmpty = rows.filter((r) => r.name.trim() || r.addressLine1.trim() || r.city.trim() || r.state.trim());
    if (nonEmpty.length === 0) {
      setError("Add at least one store before saving.");
      return;
    }

    const items: Record<string, unknown>[] = [];
    for (let i = 0; i < nonEmpty.length; i += 1) {
      const r = nonEmpty[i];
      const storeName = r.name.trim() || r.addressLine1.trim();
      if (!storeName) {
        setError(`Row ${i + 1}: Store name or street address is required.`);
        return;
      }
      const item: Record<string, unknown> = {
        name: storeName,
        addressLine1: r.addressLine1.trim() || storeName,
        city: r.city.trim() || null,
        state: r.state.trim() || null,
        postalCode: r.postalCode.trim() || null,
        notes: r.notes.trim() || null,
      };
      if (canManageDetails && (r.rentAmount.trim() || r.landlordPayee.trim() || r.landlordBankAccount.trim() || r.landlordBankRouting.trim())) {
        item.businessDetails = {
          rentAmount: r.rentAmount.trim(),
          landlordPayee: r.landlordPayee.trim(),
          landlordBankAccount: r.landlordBankAccount.trim(),
          landlordBankRouting: r.landlordBankRouting.trim(),
        };
      }
      items.push(item);
    }

    setSaving(true);
    try {
      const res = await api.post<{ created: number }>("/api/stores/bulk", { companyId, items });
      toast.success(`Added ${res.created} store${res.created === 1 ? "" : "s"}`);
      onSaved();
      onClose();
    } catch (err) {
      const msg = formatApiError(err);
      setError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add stores in bulk"
      width="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={submit} loading={saving}>
            Save stores
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <Alert tone="error">{error}</Alert>}
        <div className="flex justify-end">
          <Button variant="secondary" type="button" onClick={() => setRows((prev) => [...prev, emptyStoreRow()])}>
            <Plus className="h-4 w-4" strokeWidth={1.5} /> Add row
          </Button>
        </div>
        <div className="max-h-[55vh] overflow-auto rounded-lg border border-border">
          <Table>
            <thead>
              <tr>
                <Th>Store name</Th>
                <Th>Street address</Th>
                <Th>City</Th>
                <Th>State</Th>
                <Th>ZIP</Th>
                {canManageDetails && <Th>Rent</Th>}
                {canManageDetails && <Th>Landlord</Th>}
                {canManageDetails && <Th>Bank account</Th>}
                {canManageDetails && <Th>Routing</Th>}
                <Th></Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <Td className="min-w-[140px]">
                    <Input value={r.name} onChange={(e) => updateRow(r.key, { name: e.target.value })} placeholder="Store name" className="h-8 text-xs" />
                  </Td>
                  <Td className="min-w-[170px]">
                    <Input value={r.addressLine1} onChange={(e) => updateRow(r.key, { addressLine1: e.target.value })} placeholder="Street address" className="h-8 text-xs" />
                  </Td>
                  <Td className="min-w-[110px]">
                    <Input value={r.city} onChange={(e) => updateRow(r.key, { city: e.target.value })} placeholder="City" className="h-8 text-xs" />
                  </Td>
                  <Td className="w-20">
                    <Input value={r.state} onChange={(e) => updateRow(r.key, { state: e.target.value })} placeholder="AZ" className="h-8 text-xs" />
                  </Td>
                  <Td className="w-24">
                    <Input value={r.postalCode} onChange={(e) => updateRow(r.key, { postalCode: e.target.value })} placeholder="ZIP" className="h-8 text-xs" />
                  </Td>
                  {canManageDetails && (
                    <Td className="w-24">
                      <Input value={r.rentAmount} onChange={(e) => updateRow(r.key, { rentAmount: e.target.value })} placeholder="0.00" inputMode="decimal" className="h-8 text-xs" />
                    </Td>
                  )}
                  {canManageDetails && (
                    <Td className="min-w-[130px]">
                      <Input value={r.landlordPayee} onChange={(e) => updateRow(r.key, { landlordPayee: e.target.value })} placeholder="Landlord" className="h-8 text-xs" />
                    </Td>
                  )}
                  {canManageDetails && (
                    <Td className="min-w-[125px]">
                      <Input value={r.landlordBankAccount} onChange={(e) => updateRow(r.key, { landlordBankAccount: e.target.value })} placeholder="Account #" className="h-8 text-xs" />
                    </Td>
                  )}
                  {canManageDetails && (
                    <Td className="min-w-[110px]">
                      <Input value={r.landlordBankRouting} onChange={(e) => updateRow(r.key, { landlordBankRouting: e.target.value })} placeholder="Routing #" className="h-8 text-xs" />
                    </Td>
                  )}
                  <Td>
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      disabled={rows.length === 1}
                      onClick={() => setRows((prev) => prev.filter((item) => item.key !== r.key))}
                      aria-label="Remove row"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      </div>
    </Modal>
  );
}

interface BulkEmployeeRow {
  key: string;
  name: string;
  storeId: string;
  salaryType: "FIXED" | "HOURLY";
  rateOrSalary: string;
  paymentMethod: string;
  bankAccount: string;
  bankRouting: string;
  email: string;
  phone: string;
}

function emptyEmployeeRow(storeId = ""): BulkEmployeeRow {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: "",
    storeId,
    salaryType: "FIXED",
    rateOrSalary: "",
    paymentMethod: "ACH",
    bankAccount: "",
    bankRouting: "",
    email: "",
    phone: "",
  };
}

export function BulkEmployeesModal({
  open,
  onClose,
  onSaved,
  stores,
  canManageSensitive,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  stores: { id: string; name: string }[];
  canManageSensitive: boolean;
}) {
  const [defaultStoreId, setDefaultStoreId] = React.useState("");
  const [rows, setRows] = React.useState<BulkEmployeeRow[]>([emptyEmployeeRow()]);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    const initialStore = stores.length === 1 ? stores[0].id : "";
    setError(null);
    setDefaultStoreId(initialStore);
    setRows([emptyEmployeeRow(initialStore), emptyEmployeeRow(initialStore)]);
  }, [open, stores]);

  const updateRow = (key: string, patch: Partial<BulkEmployeeRow>) => {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  const submit = async () => {
    setError(null);
    const nonEmpty = rows.filter((r) => r.name.trim() || r.rateOrSalary.trim() || r.email.trim());
    if (nonEmpty.length === 0) {
      setError("Add at least one employee before saving.");
      return;
    }

    const items: Record<string, unknown>[] = [];
    for (let i = 0; i < nonEmpty.length; i += 1) {
      const r = nonEmpty[i];
      const storeId = r.storeId || defaultStoreId;
      if (!r.name.trim() || !storeId) {
        setError(`Row ${i + 1}: Employee name and store are required.`);
        return;
      }
      let payCents: number | null = null;
      if (r.rateOrSalary.trim()) {
        try {
          payCents = parseAmountToCents(r.rateOrSalary);
        } catch (err) {
          setError(`Row ${i + 1}: ${err instanceof Error ? err.message : "Invalid pay rate"}`);
          return;
        }
      }
      items.push({
        name: r.name.trim(),
        storeId,
        salaryType: r.salaryType,
        ...(r.salaryType === "FIXED" ? { fixedSalaryCents: payCents } : { hourlyRateCents: payCents }),
        paymentMethod: r.paymentMethod || null,
        email: r.email.trim() || null,
        phone: r.phone.trim() || null,
        ...(canManageSensitive && r.bankAccount.trim() ? { bankAccount: r.bankAccount.trim() } : {}),
        ...(canManageSensitive && r.bankRouting.trim() ? { bankRouting: r.bankRouting.trim() } : {}),
      });
    }

    setSaving(true);
    try {
      const res = await api.post<{ created: number }>("/api/employees/bulk", { items });
      toast.success(`Added ${res.created} employee${res.created === 1 ? "" : "s"}`);
      onSaved();
      onClose();
    } catch (err) {
      const msg = formatApiError(err);
      setError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add employees in bulk"
      width="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={submit} loading={saving}>
            Save employees
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <Alert tone="error">{error}</Alert>}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <Field label="Default store">
            <Select
              value={defaultStoreId}
              onChange={(e) => {
                const nextStore = e.target.value;
                setDefaultStoreId(nextStore);
                setRows((prev) => prev.map((row) => ({ ...row, storeId: row.storeId || nextStore })));
              }}
              className="w-52"
            >
              <option value="">Choose per row…</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <Button variant="secondary" type="button" onClick={() => setRows((prev) => [...prev, emptyEmployeeRow(defaultStoreId)])}>
            <Plus className="h-4 w-4" strokeWidth={1.5} /> Add row
          </Button>
        </div>

        <div className="max-h-[55vh] overflow-auto rounded-lg border border-border">
          <Table>
            <thead>
              <tr>
                <Th>Employee name</Th>
                <Th>Store</Th>
                <Th>Pay type</Th>
                <Th>Rate / salary</Th>
                <Th>Method</Th>
                {canManageSensitive && <Th>Bank account</Th>}
                {canManageSensitive && <Th>Routing</Th>}
                <Th>Phone</Th>
                <Th>Email</Th>
                <Th></Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <Td className="min-w-[150px]">
                    <Input value={r.name} onChange={(e) => updateRow(r.key, { name: e.target.value })} placeholder="Full name" className="h-8 text-xs" />
                  </Td>
                  <Td className="min-w-[150px]">
                    <Select value={r.storeId} onChange={(e) => updateRow(r.key, { storeId: e.target.value })} className="h-8 text-xs">
                      <option value="">Select store…</option>
                      {stores.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </Select>
                  </Td>
                  <Td className="w-28">
                    <Select
                      value={r.salaryType}
                      onChange={(e) => updateRow(r.key, { salaryType: e.target.value as "FIXED" | "HOURLY" })}
                      className="h-8 text-xs"
                    >
                      <option value="FIXED">Fixed</option>
                      <option value="HOURLY">Hourly</option>
                    </Select>
                  </Td>
                  <Td className="w-28">
                    <Input value={r.rateOrSalary} onChange={(e) => updateRow(r.key, { rateOrSalary: e.target.value })} placeholder="0.00" inputMode="decimal" className="h-8 text-xs" />
                  </Td>
                  <Td className="w-28">
                    <Select value={r.paymentMethod} onChange={(e) => updateRow(r.key, { paymentMethod: e.target.value })} className="h-8 text-xs">
                      {Object.entries(PAYMENT_METHOD_LABELS).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </Select>
                  </Td>
                  {canManageSensitive && (
                    <Td className="min-w-[125px]">
                      <Input value={r.bankAccount} onChange={(e) => updateRow(r.key, { bankAccount: e.target.value })} placeholder="Account #" className="h-8 text-xs" />
                    </Td>
                  )}
                  {canManageSensitive && (
                    <Td className="min-w-[110px]">
                      <Input value={r.bankRouting} onChange={(e) => updateRow(r.key, { bankRouting: e.target.value })} placeholder="Routing #" className="h-8 text-xs" />
                    </Td>
                  )}
                  <Td className="min-w-[115px]">
                    <Input value={r.phone} onChange={(e) => updateRow(r.key, { phone: e.target.value })} placeholder="Phone" className="h-8 text-xs" />
                  </Td>
                  <Td className="min-w-[150px]">
                    <Input value={r.email} onChange={(e) => updateRow(r.key, { email: e.target.value })} placeholder="Email" className="h-8 text-xs" />
                  </Td>
                  <Td>
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      disabled={rows.length === 1}
                      onClick={() => setRows((prev) => prev.filter((item) => item.key !== r.key))}
                      aria-label="Remove row"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      </div>
    </Modal>
  );
}
