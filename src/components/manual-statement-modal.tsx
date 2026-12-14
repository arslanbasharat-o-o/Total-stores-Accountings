"use client";

import * as React from "react";
import { Plus, Trash2 } from "lucide-react";
import { api, formatApiError } from "@/lib/client";
import { parseAmountToCents } from "@/lib/money";
import { toDateInput } from "@/lib/dates";
import {
  Alert,
  Button,
  DatePicker,
  Field,
  Input,
  Modal,
  Select,
  Table,
  Td,
  Th,
  toast,
} from "@/components/ui";

interface StatementBankAccount {
  id: string;
  nickname: string;
  last4: string;
  active?: boolean;
}

interface ManualTransactionRow {
  key: string;
  transactionDate: string;
  description: string;
  type: "DEBIT" | "CREDIT";
  amount: string;
  reference: string;
  checkNumber: string;
}

function emptyTxnRow(date: string): ManualTransactionRow {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    transactionDate: date,
    description: "",
    type: "DEBIT",
    amount: "",
    reference: "",
    checkNumber: "",
  };
}

export function ManualStatementModal({
  open,
  onClose,
  onDone,
  bankAccounts,
}: {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  bankAccounts: StatementBankAccount[];
}) {
  const activeAccounts = React.useMemo(() => bankAccounts.filter((a) => a.active !== false), [bankAccounts]);
  const [bankAccountId, setBankAccountId] = React.useState("");
  const [periodStart, setPeriodStart] = React.useState("");
  const [periodEnd, setPeriodEnd] = React.useState("");
  const [label, setLabel] = React.useState("");
  const [openingBalance, setOpeningBalance] = React.useState("");
  const [closingBalance, setClosingBalance] = React.useState("");
  const [rows, setRows] = React.useState<ManualTransactionRow[]>([]);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    const now = new Date();
    const start = toDateInput(new Date(now.getFullYear(), now.getMonth(), 1));
    const end = toDateInput(new Date(now.getFullYear(), now.getMonth() + 1, 0));
    setError(null);
    setBankAccountId(activeAccounts.length === 1 ? activeAccounts[0].id : "");
    setPeriodStart(start);
    setPeriodEnd(end);
    setLabel("");
    setOpeningBalance("");
    setClosingBalance("");
    setRows([emptyTxnRow(toDateInput(now))]);
  }, [open, activeAccounts]);

  const updateRow = (key: string, patch: Partial<ManualTransactionRow>) => {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  const parseOptionalBalance = (val: string) => {
    if (!val.trim()) return null;
    const trimmed = val.trim();
    const negative = trimmed.startsWith("-");
    const cents = parseAmountToCents(negative ? trimmed.slice(1) : trimmed);
    return negative ? -cents : cents;
  };

  const submit = async () => {
    setError(null);
    if (!bankAccountId) {
      setError("Choose a bank account.");
      return;
    }
    if (!periodStart || !periodEnd || periodEnd < periodStart) {
      setError("Enter a valid statement start and end date.");
      return;
    }
    const nonEmpty = rows.filter((r) => r.description.trim() || r.amount.trim());
    if (nonEmpty.length === 0) {
      setError("Enter at least one statement transaction.");
      return;
    }

    let openingBalanceCents: number | null = null;
    let closingBalanceCents: number | null = null;
    try {
      openingBalanceCents = parseOptionalBalance(openingBalance);
      closingBalanceCents = parseOptionalBalance(closingBalance);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid opening or closing balance.");
      return;
    }

    const transactions = [];
    for (let i = 0; i < nonEmpty.length; i += 1) {
      const r = nonEmpty[i];
      if (!r.transactionDate || !r.description.trim()) {
        setError(`Row ${i + 1}: Date and description are required.`);
        return;
      }
      let amountCents: number;
      try {
        amountCents = parseAmountToCents(r.amount);
      } catch (err) {
        setError(`Row ${i + 1}: ${err instanceof Error ? err.message : "Invalid amount"}`);
        return;
      }
      if (amountCents <= 0) {
        setError(`Row ${i + 1}: Amount must be greater than $0.00.`);
        return;
      }
      transactions.push({
        transactionDate: r.transactionDate,
        description: r.description.trim(),
        type: r.type,
        amountCents,
        reference: r.reference.trim() || null,
        checkNumber: r.checkNumber.trim() || null,
      });
    }

    setSaving(true);
    try {
      const res = await api.post<{ imported: number }>("/api/statements", {
        bankAccountId,
        periodStart,
        periodEnd,
        openingBalanceCents,
        closingBalanceCents,
        fileName: label.trim() || null,
        transactions,
      });
      toast.success(`Added statement with ${res.imported} transaction${res.imported === 1 ? "" : "s"}`);
      onDone();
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
      title="Add statement entries"
      width="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={submit} loading={saving}>
            Save statement
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <Alert tone="error">{error}</Alert>}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Bank account">
            <Select value={bankAccountId} onChange={(e) => setBankAccountId(e.target.value)}>
              <option value="">Select account…</option>
              {activeAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.nickname} ({a.last4})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Period start">
            <DatePicker value={periodStart} onChange={setPeriodStart} required />
          </Field>
          <Field label="Period end">
            <DatePicker value={periodEnd} onChange={setPeriodEnd} required />
          </Field>
          <Field label="Statement label">
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Optional label" />
          </Field>
          <Field label="Opening balance">
            <Input value={openingBalance} onChange={(e) => setOpeningBalance(e.target.value)} placeholder="Optional" inputMode="decimal" />
          </Field>
          <Field label="Closing balance">
            <Input value={closingBalance} onChange={(e) => setClosingBalance(e.target.value)} placeholder="Optional" inputMode="decimal" />
          </Field>
        </div>

        <div className="flex justify-end">
          <Button variant="secondary" type="button" onClick={() => setRows((prev) => [...prev, emptyTxnRow(periodEnd || toDateInput(new Date()))])}>
            <Plus className="h-4 w-4" strokeWidth={1.5} /> Add transaction
          </Button>
        </div>

        <div className="max-h-[48vh] overflow-auto rounded-lg border border-border">
          <Table>
            <thead>
              <tr>
                <Th>Date</Th>
                <Th>Description</Th>
                <Th>Type</Th>
                <Th>Amount</Th>
                <Th>Reference</Th>
                <Th>Check #</Th>
                <Th columnLabel="Actions"></Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <Td className="w-36">
                    <DatePicker value={r.transactionDate} onChange={(val) => updateRow(r.key, { transactionDate: val })} required />
                  </Td>
                  <Td className="min-w-[200px]">
                    <Input value={r.description} onChange={(e) => updateRow(r.key, { description: e.target.value })} placeholder="Bank description" className="h-8 text-xs" />
                  </Td>
                  <Td className="w-28">
                    <Select
                      value={r.type}
                      onChange={(e) => updateRow(r.key, { type: e.target.value as "DEBIT" | "CREDIT" })}
                      className="h-8 text-xs"
                    >
                      <option value="DEBIT">Debit</option>
                      <option value="CREDIT">Credit</option>
                    </Select>
                  </Td>
                  <Td className="w-28">
                    <Input value={r.amount} onChange={(e) => updateRow(r.key, { amount: e.target.value })} placeholder="0.00" inputMode="decimal" className="h-8 text-xs" />
                  </Td>
                  <Td className="w-32">
                    <Input value={r.reference} onChange={(e) => updateRow(r.key, { reference: e.target.value })} placeholder="Optional" className="h-8 text-xs" />
                  </Td>
                  <Td className="w-28">
                    <Input value={r.checkNumber} onChange={(e) => updateRow(r.key, { checkNumber: e.target.value })} placeholder="Optional" className="h-8 text-xs" />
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
