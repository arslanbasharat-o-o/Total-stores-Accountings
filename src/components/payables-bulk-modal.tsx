"use client";

import * as React from "react";
import { Plus, Store, Trash2 } from "lucide-react";
import { api, formatApiError } from "@/lib/client";
import { parseAmountToCents } from "@/lib/money";
import { MONTH_NAMES, periodEnd, toDateInput } from "@/lib/dates";
import { PeriodPicker } from "@/components/period-picker";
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

export interface BulkPayableStoreOption {
  id: string;
  name: string;
  status?: string;
}

export interface BulkPayableCategoryOption {
  id: string;
  code?: string;
  name: string;
}

interface BulkBillRow {
  key: string;
  storeId: string;
  categoryId: string;
  description: string;
  amount: string;
  invoiceNumber: string;
  notes: string;
}

function makeBillRow(storeId = "", categoryId = "", description = ""): BulkBillRow {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    storeId,
    categoryId,
    description,
    amount: "",
    invoiceNumber: "",
    notes: "",
  };
}

const currentDate = new Date();

export function BulkPayablesModal({
  open,
  onClose,
  onSaved,
  companyId,
  stores,
  categories,
  defaultCategoryId,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  companyId: string;
  stores: BulkPayableStoreOption[];
  categories: BulkPayableCategoryOption[];
  defaultCategoryId?: string;
}) {
  const [periodYear, setPeriodYear] = React.useState(currentDate.getFullYear());
  const [periodMonth, setPeriodMonth] = React.useState(currentDate.getMonth() + 1);
  const [dueDate, setDueDate] = React.useState(toDateInput(periodEnd(currentDate.getFullYear(), currentDate.getMonth() + 1)));
  const [bulkCategoryId, setBulkCategoryId] = React.useState(defaultCategoryId ?? "");
  const [rows, setRows] = React.useState<BulkBillRow[]>([makeBillRow("", defaultCategoryId ?? "")]);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    const y = currentDate.getFullYear();
    const m = currentDate.getMonth() + 1;
    const initialCat = defaultCategoryId ?? "";
    setError(null);
    setPeriodYear(y);
    setPeriodMonth(m);
    setDueDate(toDateInput(periodEnd(y, m)));
    setBulkCategoryId(initialCat);
    setRows([makeBillRow(stores.length === 1 ? stores[0].id : "", initialCat)]);
  }, [open, defaultCategoryId, stores]);

  const categoryName = React.useMemo(() => {
    const map = new Map(categories.map((c) => [c.id, c.name]));
    return (id: string) => map.get(id) ?? "";
  }, [categories]);

  const defaultDescription = (storeId: string, categoryId: string) => {
    const storeName = stores.find((s) => s.id === storeId)?.name;
    const cat = categoryName(categoryId) || "Bill";
    if (!storeName) return "";
    return `${MONTH_NAMES[periodMonth - 1]} ${periodYear} ${cat.toLowerCase()} - ${storeName}`;
  };

  const updateRow = (key: string, patch: Partial<BulkBillRow>) => {
    setRows((prev) =>
      prev.map((row) => {
        if (row.key !== key) return row;
        const next = { ...row, ...patch };
        if ((patch.storeId !== undefined || patch.categoryId !== undefined) && !next.description.trim() && next.storeId) {
          next.description = defaultDescription(next.storeId, next.categoryId || bulkCategoryId);
        }
        return next;
      }),
    );
  };

  const loadActiveStores = () => {
    const active = stores.filter((s) => !s.status || s.status === "ACTIVE");
    if (active.length === 0) {
      setError("No active stores found.");
      return;
    }
    setError(null);
    setRows(
      active.slice(0, 200).map((s) => makeBillRow(s.id, bulkCategoryId, defaultDescription(s.id, bulkCategoryId))),
    );
  };

  const submit = async () => {
    setError(null);
    const nonEmpty = rows.filter((r) => r.storeId || r.description.trim() || r.amount.trim());
    if (nonEmpty.length === 0) {
      setError("Add at least one bill row before saving.");
      return;
    }
    if (!dueDate) {
      setError("Choose a due date.");
      return;
    }

    const items: Record<string, unknown>[] = [];
    for (let i = 0; i < nonEmpty.length; i += 1) {
      const r = nonEmpty[i];
      const effectiveCategory = r.categoryId || bulkCategoryId;
      const effectiveDesc = r.description.trim() || defaultDescription(r.storeId, effectiveCategory);
      if (!r.storeId || !effectiveDesc) {
        setError(`Row ${i + 1}: Choose a store and enter a description.`);
        return;
      }
      let amountCents: number | null = null;
      if (r.amount.trim()) {
        try {
          amountCents = parseAmountToCents(r.amount);
        } catch (err) {
          setError(`Row ${i + 1}: ${err instanceof Error ? err.message : "Invalid amount"}`);
          return;
        }
      }
      items.push({
        storeId: r.storeId,
        categoryId: effectiveCategory || "AUTO",
        billingYear: periodYear,
        billingMonth: periodMonth,
        dueDate,
        description: effectiveDesc,
        amountCents,
        invoiceNumber: r.invoiceNumber.trim() || null,
        notes: r.notes.trim() || null,
      });
    }

    setSaving(true);
    try {
      const res = await api.post<{ created: number }>("/api/payables/bulk", { companyId, items });
      toast.success(`Added ${res.created} bill${res.created === 1 ? "" : "s"}`);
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
      title="Add bills in bulk"
      width="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={submit} loading={saving}>
            Save {rows.filter((r) => r.storeId).length || ""} bill{rows.filter((r) => r.storeId).length === 1 ? "" : "s"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <Alert tone="error">{error}</Alert>}
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Default category">
            <Select
              value={bulkCategoryId}
              onChange={(e) => {
                const nextCat = e.target.value;
                setBulkCategoryId(nextCat);
                setRows((prev) => prev.map((row) => ({ ...row, categoryId: row.categoryId || nextCat })));
              }}
              className="w-44"
            >
              <option value="">Auto-classify…</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Billing period">
            <PeriodPicker
              year={periodYear}
              month={periodMonth}
              onChange={({ year: y, month: m }) => {
                setPeriodYear(y);
                setPeriodMonth(m);
                setDueDate(toDateInput(periodEnd(y, m)));
              }}
              compact
            />
          </Field>
          <Field label="Due date">
            <DatePicker value={dueDate} onChange={setDueDate} required />
          </Field>
          <Button variant="secondary" type="button" onClick={loadActiveStores}>
            <Store className="h-4 w-4" strokeWidth={1.5} /> Load active stores
          </Button>
          <Button variant="secondary" type="button" onClick={() => setRows((prev) => [...prev, makeBillRow("", bulkCategoryId)])}>
            <Plus className="h-4 w-4" strokeWidth={1.5} /> Add row
          </Button>
        </div>

        <div className="max-h-[55vh] overflow-auto rounded-lg border border-border">
          <Table>
            <thead>
              <tr>
                <Th>Store</Th>
                <Th>Category</Th>
                <Th>Description</Th>
                <Th>Amount</Th>
                <Th>Invoice #</Th>
                <Th>Notes</Th>
                <Th></Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <Td className="min-w-[165px]">
                    <Select
                      value={row.storeId}
                      onChange={(e) => updateRow(row.key, { storeId: e.target.value })}
                      className="h-8 text-xs"
                      aria-label="Store"
                    >
                      <option value="">Select store…</option>
                      {stores.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </Select>
                  </Td>
                  <Td className="min-w-[140px]">
                    <Select
                      value={row.categoryId}
                      onChange={(e) => updateRow(row.key, { categoryId: e.target.value })}
                      className="h-8 text-xs"
                      aria-label="Category"
                    >
                      <option value="">Auto-classify…</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </Select>
                  </Td>
                  <Td className="min-w-[190px]">
                    <Input
                      value={row.description}
                      onChange={(e) => updateRow(row.key, { description: e.target.value })}
                      placeholder="Bill description"
                      className="h-8 text-xs"
                    />
                  </Td>
                  <Td className="w-28">
                    <Input
                      value={row.amount}
                      onChange={(e) => updateRow(row.key, { amount: e.target.value })}
                      placeholder="0.00"
                      inputMode="decimal"
                      className="h-8 text-xs"
                    />
                  </Td>
                  <Td className="w-28">
                    <Input
                      value={row.invoiceNumber}
                      onChange={(e) => updateRow(row.key, { invoiceNumber: e.target.value })}
                      placeholder="Optional"
                      className="h-8 text-xs"
                    />
                  </Td>
                  <Td className="min-w-[130px]">
                    <Input
                      value={row.notes}
                      onChange={(e) => updateRow(row.key, { notes: e.target.value })}
                      placeholder="Optional note"
                      className="h-8 text-xs"
                    />
                  </Td>
                  <Td>
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      disabled={rows.length === 1}
                      onClick={() => setRows((prev) => prev.filter((item) => item.key !== row.key))}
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
