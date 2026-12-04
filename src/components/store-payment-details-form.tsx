"use client";

import * as React from "react";
import { api, formatApiError } from "@/lib/client";
import { PAYMENT_DETAIL_FIELDS } from "@/lib/imports";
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

export function StorePaymentDetailsForm({ stores, storeId, onStoreChange, onEdit, enabled }: {
  stores: PaymentStoreOption[];
  storeId: string;
  onStoreChange: (id: string) => void;
  onEdit: (key: string, value: string) => void;
  enabled: boolean;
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

  return (
    <section className="space-y-3" aria-label="Store and landlord details">
      <Field label="Store Address">
        <Select value={storeId} disabled={!stores.length} onChange={(event) => onStoreChange(event.target.value)}>
          <option value="">{stores.length ? "Choose a store address" : "Add a store in Stores first"}</option>
          {stores.map((store) => {
            const address = [store.addressLine1, store.addressLine2, store.city, store.state, store.postalCode].filter(Boolean).join(", ");
            return <option key={store.id} value={store.id}>{address ? `${address} · ${store.name}` : store.name}</option>;
          })}
        </Select>
      </Field>
      {enabled && <>
        {error && <Alert tone="error">{error}</Alert>}
        {storeId && storeId !== loadedFor && !error && <p role="status" className="text-xs text-muted-foreground">Loading store details…</p>}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {PAYMENT_DETAIL_FIELDS.filter(({ key }) => key !== "storeAddress").map(({ key, label }) => (
            <Field key={key} label={label}>
              <Input
                type={["operatingBankAccount", "landlordBankAccount", "landlordBankRouting"].includes(key) ? "password" : "text"}
                autoComplete="off"
                disabled={!storeId || storeId !== loadedFor}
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
        <p className="text-xs text-muted-foreground">Filled changes are saved with the payment. Blank fields keep the details already on file.</p>
      </>}
    </section>
  );
}
