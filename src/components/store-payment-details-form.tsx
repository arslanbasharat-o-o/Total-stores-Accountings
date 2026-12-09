"use client";

import * as React from "react";
import { api, formatApiError } from "@/lib/client";
import { formatStoreAddressLabel } from "@/lib/address";
import { Alert, Field, Input, Select } from "@/components/ui";

export type PaymentStoreOption = {
  id: string;
  name: string;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
};

interface DetailFieldDef {
  key: string;
  label: string;
}

const RENT_DETAIL_FIELDS: DetailFieldDef[] = [
  { key: "landlordPayee", label: "Landlord / Company" },
  { key: "landlordContact", label: "Landlord contact" },
  { key: "landlordBankName", label: "Landlord bank" },
  { key: "landlordBankAccount", label: "Landlord bank account" },
  { key: "landlordBankRouting", label: "Landlord routing" },
  { key: "rentAmount", label: "Monthly rent" },
  { key: "operatingBankAccount", label: "Store bank account" },
  { key: "operatingBankRouting", label: "Store routing" },
  { key: "landlordInfo", label: "Landlord info" },
];

const ELECTRICITY_DETAIL_FIELDS: DetailFieldDef[] = [
  { key: "electricityProvider", label: "Electricity provider" },
  { key: "electricityAccount", label: "Electricity account" },
  { key: "electricityLogin", label: "Electricity login" },
  { key: "operatingBankAccount", label: "Store bank account" },
  { key: "operatingBankRouting", label: "Store routing" },
];

const INTERNET_DETAIL_FIELDS: DetailFieldDef[] = [
  { key: "internetProvider", label: "Internet provider" },
  { key: "internetAccount", label: "Internet account" },
  { key: "spectrumAccount", label: "Spectrum account" },
  { key: "operatingBankAccount", label: "Store bank account" },
];

const GENERAL_DETAIL_FIELDS: DetailFieldDef[] = [
  { key: "operatingBankAccount", label: "Store bank account" },
  { key: "landlordPayee", label: "Landlord / Company" },
  { key: "landlordContact", label: "Landlord contact" },
  { key: "landlordBankName", label: "Landlord bank" },
  { key: "landlordBankAccount", label: "Landlord bank account" },
  { key: "landlordBankRouting", label: "Landlord routing" },
];

export function StorePaymentDetailsForm({
  stores,
  storeId,
  onStoreChange,
  onEdit,
  enabled,
  categoryCode,
  hideStoreSelect = false,
}: {
  stores: PaymentStoreOption[];
  storeId: string;
  onStoreChange: (id: string) => void;
  onEdit: (key: string, value: string) => void;
  enabled: boolean;
  categoryCode?: string;
  hideStoreSelect?: boolean;
}) {
  const [details, setDetails] = React.useState<Record<string, string>>({});
  const [loadedFor, setLoadedFor] = React.useState("");
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    setLoadedFor("");
    setDetails({});
    setError("");
    if (!storeId || !enabled) return;
    let active = true;
    api.get<Record<string, string>>(`/api/stores/${encodeURIComponent(storeId)}/payment-details`)
      .then((values) => { if (active) { setDetails(values); setLoadedFor(storeId); } })
      .catch((err) => { if (active) setError(formatApiError(err)); });
    return () => { active = false; };
  }, [storeId, enabled]);

  const fields = categoryCode === "RENT"
    ? RENT_DETAIL_FIELDS
    : categoryCode === "ELECTRICITY"
      ? ELECTRICITY_DETAIL_FIELDS
      : categoryCode === "INTERNET"
        ? INTERNET_DETAIL_FIELDS
        : GENERAL_DETAIL_FIELDS;

  const heading = categoryCode === "RENT"
    ? "Landlord & bank details"
    : categoryCode === "ELECTRICITY"
      ? "Electricity account details"
      : categoryCode === "INTERNET"
        ? "Internet account details"
        : "Store payment details";

  return (
    <section className="space-y-3" aria-label={heading}>
      {!hideStoreSelect && (
        <Field label="Store">
          <Select value={storeId} disabled={!stores.length} onChange={(event) => onStoreChange(event.target.value)}>
            <option value="">{stores.length ? "Choose a store" : "Add a store in Stores first"}</option>
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {formatStoreAddressLabel(store)}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {enabled && storeId && (
        <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-3.5">
          <p className="text-xs font-medium text-foreground">{heading}</p>
          {error && <Alert tone="error">{error}</Alert>}
          {storeId !== loadedFor && !error && (
            <p role="status" className="text-xs text-muted-foreground">Loading store details…</p>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {fields.map(({ key, label }) => (
              <Field key={key} label={label}>
                <Input
                  type="text"
                  autoComplete="off"
                  disabled={storeId !== loadedFor}
                  maxLength={5_000}
                  value={details[key] ?? ""}
                  onChange={(event) => {
                    setDetails((current) => ({ ...current, [key]: event.target.value }));
                    onEdit(key, event.target.value);
                  }}
                />
              </Field>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
