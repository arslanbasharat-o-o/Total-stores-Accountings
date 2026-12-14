"use client";

import * as React from "react";
import { api, formatApiError, queryString } from "@/lib/client";
import { PAYMENT_METHOD_LABELS } from "@/lib/constants";
import { formatCents, parseAmountToCents } from "@/lib/money";
import { toDateInput } from "@/lib/dates";
import {
  Alert,
  Button,
  DatePicker,
  EmptyState,
  Field,
  Input,
  LoadingBlock,
  Modal,
  Select,
  Table,
  Td,
  Th,
  toast,
} from "@/components/ui";

interface OpenPayableItem {
  id: string;
  storeName: string;
  category: string;
  categoryCode: string;
  description: string;
  billingPeriod: string;
  outstandingCents: number;
  hasAmount: boolean;
  status: string;
  landlordCompany?: string | null;
  landlordBankAccount?: string | null;
  payeeAccount?: string | null;
}

interface CategoryItem {
  id: string;
  code: string;
  name: string;
}

interface BankAccountItem {
  id: string;
  nickname: string;
  institution: string;
  last4: string;
  active: boolean;
}

export function BulkPaymentsModal({
  open,
  onClose,
  onSaved,
  companyId,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  companyId: string;
}) {
  const [categories, setCategories] = React.useState<CategoryItem[]>([]);
  const [accounts, setAccounts] = React.useState<BankAccountItem[]>([]);
  const [payables, setPayables] = React.useState<OpenPayableItem[]>([]);
  const [categoryCode, setCategoryCode] = React.useState("");
  const [paymentDate, setPaymentDate] = React.useState(toDateInput(new Date()));
  const [method, setMethod] = React.useState("ACH");
  const [bankAccountId, setBankAccountId] = React.useState("");
  const [memo, setMemo] = React.useState("");
  const [selected, setSelected] = React.useState<Record<string, boolean>>({});
  const [amounts, setAmounts] = React.useState<Record<string, string>>({});
  const [refs, setRefs] = React.useState<Record<string, string>>({});
  const [loading, setLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open || !companyId) return;
    setError(null);
    setLoading(true);
    setPaymentDate(toDateInput(new Date()));
    setMethod("ACH");
    setBankAccountId("");
    setMemo("");
    setSelected({});
    setAmounts({});
    setRefs({});
    Promise.all([
      api.get<CategoryItem[]>("/api/categories?active=true"),
      api.get<BankAccountItem[]>(`/api/bank-accounts${queryString({ companyId })}`),
      api.get<{ rows: OpenPayableItem[] }>(`/api/payables${queryString({ companyId, openOnly: "true", readyToPayOnly: "true", pageSize: 500 })}`),
    ])
      .then(([cats, accts, payRes]) => {
        setCategories(cats);
        setAccounts(accts.filter((a) => a.active));
        const openBills = payRes.rows.filter((r) => r.hasAmount && r.outstandingCents > 0 && r.status !== "CANCELLED");
        setPayables(openBills);
        const initialAmounts: Record<string, string> = {};
        for (const p of openBills) initialAmounts[p.id] = (p.outstandingCents / 100).toFixed(2);
        setAmounts(initialAmounts);
      })
      .catch((err) => setError(formatApiError(err)))
      .finally(() => setLoading(false));
  }, [open, companyId]);

  const visiblePayables = React.useMemo(() => {
    if (!categoryCode) return payables;
    return payables.filter((p) => p.categoryCode === categoryCode || p.category.toLowerCase() === categoryCode.toLowerCase());
  }, [payables, categoryCode]);

  const selectedIds = visiblePayables.filter((p) => selected[p.id]).map((p) => p.id);
  const allVisibleSelected = visiblePayables.length > 0 && selectedIds.length === visiblePayables.length;

  const toggleAll = () => {
    setSelected((prev) => {
      const next = { ...prev };
      for (const p of visiblePayables) next[p.id] = !allVisibleSelected;
      return next;
    });
  };

  const submit = async () => {
    setError(null);
    if (selectedIds.length === 0) {
      setError("Select at least one expense to pay.");
      return;
    }
    const items = [];
    for (const p of visiblePayables) {
      if (!selected[p.id]) continue;
      let amountCents: number;
      try {
        amountCents = parseAmountToCents(amounts[p.id] ?? "");
      } catch (err) {
        setError(`${p.storeName} (${p.description}): ${err instanceof Error ? err.message : "Invalid amount"}`);
        return;
      }
      if (amountCents <= 0) {
        setError(`${p.storeName}: Enter a positive payment amount.`);
        return;
      }
      const refValue = (refs[p.id] ?? "").trim();
      items.push({
        payableId: p.id,
        amountCents,
        ...(method === "CHECK" && refValue ? { checkNumber: refValue } : {}),
        ...(method === "ACH" && refValue ? { achReference: refValue } : {}),
        ...(method !== "CHECK" && method !== "ACH" && refValue ? { transactionRef: refValue } : {}),
      });
    }

    setSaving(true);
    try {
      const res = await api.post<{ created: number }>("/api/payments/bulk", {
        companyId,
        paymentDate,
        method,
        bankAccountId: bankAccountId || null,
        memo: memo.trim() || null,
        items,
      });
      toast.success(`Recorded ${res.created} payment${res.created === 1 ? "" : "s"}`);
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
      title="Record payments in bulk"
      width="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={submit} loading={saving} disabled={selectedIds.length === 0}>
            Record {selectedIds.length || ""} payment{selectedIds.length === 1 ? "" : "s"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <Alert tone="error">{error}</Alert>}
        <div className="grid gap-3 sm:grid-cols-5">
          <Field label="Payment for">
            <Select value={categoryCode} onChange={(e) => setCategoryCode(e.target.value)}>
              <option value="">All open expenses</option>
              {["RENT", "ELECTRICITY", "INTERNET", "SALARIES"].map((code) => {
                const match = categories.find((c) => c.code === code);
                if (!match) return null;
                return (
                  <option key={match.id} value={match.code}>
                    {match.name}
                  </option>
                );
              })}
              {categories
                .filter((c) => !["RENT", "ELECTRICITY", "INTERNET", "SALARIES"].includes(c.code))
                .map((c) => (
                  <option key={c.id} value={c.code}>
                    {c.name}
                  </option>
                ))}
            </Select>
          </Field>
          <Field label="Payment date">
            <DatePicker value={paymentDate} onChange={setPaymentDate} required />
          </Field>
          <Field label="Method">
            <Select value={method} onChange={(e) => setMethod(e.target.value)}>
              {Object.entries(PAYMENT_METHOD_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Bank account">
            <Select value={bankAccountId} onChange={(e) => setBankAccountId(e.target.value)}>
              <option value="">Optional…</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.nickname} ({a.last4})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Memo">
            <Input value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="Optional memo" />
          </Field>
        </div>

        {loading ? (
          <LoadingBlock />
        ) : visiblePayables.length === 0 ? (
          <EmptyState title="No open unpaid expenses for this filter" />
        ) : (
          <div className="max-h-[52vh] overflow-auto rounded-lg border border-border">
            <Table>
              <thead>
                <tr>
                  <Th>
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleAll}
                      aria-label="Select all expenses"
                      className="size-4 rounded border-border accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  </Th>
                  <Th>Store</Th>
                  <Th>Category</Th>
                  <Th>Payee / account</Th>
                  <Th>Period</Th>
                  <Th align="right">Remaining</Th>
                  <Th>Pay amount</Th>
                  <Th>Reference</Th>
                </tr>
              </thead>
              <tbody>
                {visiblePayables.map((p) => (
                  <tr key={p.id}>
                    <Td>
                      <input
                        type="checkbox"
                        checked={Boolean(selected[p.id])}
                        onChange={(e) => setSelected((prev) => ({ ...prev, [p.id]: e.target.checked }))}
                        aria-label={`Select ${p.storeName} ${p.description}`}
                        className="size-4 rounded border-border accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      />
                    </Td>
                    <Td className="whitespace-nowrap text-xs font-medium">{p.storeName}</Td>
                    <Td className="whitespace-nowrap text-xs">{p.category}</Td>
                    <Td className="max-w-[180px] truncate text-xs text-muted-foreground">
                      {p.landlordBankAccount || p.payeeAccount || p.landlordCompany || p.description}
                    </Td>
                    <Td className="whitespace-nowrap text-xs text-muted-foreground">{p.billingPeriod}</Td>
                    <Td align="right" className="whitespace-nowrap text-xs tabular-nums">
                      {formatCents(p.outstandingCents)}
                    </Td>
                    <Td className="w-28">
                      <Input
                        value={amounts[p.id] ?? ""}
                        onChange={(e) => setAmounts((prev) => ({ ...prev, [p.id]: e.target.value }))}
                        inputMode="decimal"
                        className="h-9 text-right text-xs tabular-nums"
                        aria-label={`Amount for ${p.storeName}`}
                      />
                    </Td>
                    <Td className="w-32">
                      <Input
                        value={refs[p.id] ?? ""}
                        onChange={(e) => setRefs((prev) => ({ ...prev, [p.id]: e.target.value }))}
                        placeholder="Optional ref"
                        className="h-9 text-xs"
                        aria-label={`Reference for ${p.storeName}`}
                      />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </div>
    </Modal>
  );
}
