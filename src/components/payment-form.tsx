"use client";

import * as React from "react";
import { useApp } from "@/components/providers";
import { StorePaymentDetailsForm, type PaymentStoreOption } from "@/components/store-payment-details-form";
import { hasPermission } from "@/lib/auth/access";
import { PERMISSIONS, PAYMENT_METHOD_LABELS } from "@/lib/constants";
import { api, formatApiError, queryString } from "@/lib/client";
import { formatCents, parseAmountToCents } from "@/lib/money";
import { toDateInput } from "@/lib/dates";
import { Alert, Button, DatePicker, EmptyState, Field, Input, Modal, Select, Table, Td, Textarea, Th, toast } from "@/components/ui";

interface PayableOption {
  id: string;
  storeName: string;
  storeId: string;
  category: string;
  categoryCode?: string;
  landlordCompany?: string | null;
  landlordBankAccount?: string | null;
  description: string;
  billingPeriod: string;
  preferredMethod?: string | null;
  outstandingCents: number;
  totalAmountCents: number;
  paidCents: number;
  hasAmount: boolean;
  status: string;
}

interface CategoryOption {
  id: string;
  code: string;
  name: string;
}

interface BankAccountOption {
  id: string;
  nickname: string;
  institution: string;
  last4: string;
  active: boolean;
  storeId: string | null;
}

const METHODS = [
  { value: "ACH", label: "ACH" },
  { value: "ZELLE", label: "Zelle" },
  { value: "CHECK", label: "Check" },
  { value: "WIRE", label: "Wire transfer" },
  { value: "CREDIT_CARD", label: "Credit card" },
  { value: "DEBIT_CARD", label: "Debit card" },
  { value: "ONLINE", label: "Online payment" },
  { value: "CASH", label: "Cash" },
  { value: "OTHER", label: "Other" },
];

export function PaymentForm({
  open,
  onClose,
  onSaved,
  companyId,
  preselectedPayableId,
  preselectedPayableIds,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  companyId: string;
  preselectedPayableId?: string;
  preselectedPayableIds?: string[];
}) {
  const { user } = useApp();
  const canEditDetails = hasPermission(user, PERMISSIONS.STORE_DETAILS_MANAGE);
  const canCreateExpense = hasPermission(user, PERMISSIONS.PAYABLE_CREATE);
  const canAttach = hasPermission(user, PERMISSIONS.ATTACHMENT_UPLOAD);
  const [stores, setStores] = React.useState<PaymentStoreOption[]>([]);
  const [categories, setCategories] = React.useState<CategoryOption[]>([]);
  const [paymentCategoryCode, setPaymentCategoryCode] = React.useState("");
  const [expenseMode, setExpenseMode] = React.useState(false);
  const [storeId, setStoreId] = React.useState("");
  const [categoryId, setCategoryId] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [newAmount, setNewAmount] = React.useState("");
  const [details, setDetails] = React.useState<Record<string, string>>({});
  const [proof, setProof] = React.useState<File | null>(null);
  const [payables, setPayables] = React.useState<PayableOption[]>([]);
  const [accounts, setAccounts] = React.useState<BankAccountOption[]>([]);
  const [selected, setSelected] = React.useState<Record<string, string>>({});
  const [search, setSearch] = React.useState("");
  const [method, setMethod] = React.useState("ACH");
  const [paymentDate, setPaymentDate] = React.useState(toDateInput(new Date()));
  const [bankAccountId, setBankAccountId] = React.useState("");
  const [checkNumber, setCheckNumber] = React.useState("");
  const [reference, setReference] = React.useState("");
  const [memo, setMemo] = React.useState("");
  const [allowOverpayment, setAllowOverpayment] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [loadingOptions, setLoadingOptions] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const loadOptions = React.useCallback(async () => {
    if (!companyId) return;
    setLoadingOptions(true);
    try {
      const params = queryString({ companyId, openOnly: "true", readyToPayOnly: "true", pageSize: 500 });
      const [payableData, accountData, storeData, categoryData] = await Promise.all([
        api.get<{ rows: PayableOption[]; }>(`/api/payables${params}`),
        api.get<BankAccountOption[]>(`/api/bank-accounts${queryString({ companyId })}`).catch(() => []),
        api.get<PaymentStoreOption[]>(`/api/stores${queryString({ companyId })}`).catch(() => []),
        api.get<CategoryOption[]>("/api/categories?active=true").catch(() => []),
      ]);
      const openPayables = payableData.rows.filter(
        (row) => row.hasAmount && row.outstandingCents > 0 && row.status !== "CANCELLED" && row.status !== "BANK_VERIFIED",
      );
      const requestedIds = [...new Set([
        ...(preselectedPayableIds ?? []),
        ...(preselectedPayableId ? [preselectedPayableId] : []),
      ])];
      const missingId = requestedIds.find((id) => !openPayables.some((row) => row.id === id));
      if (missingId) {
        const single = await api.get<Omit<PayableOption, "category"> & { store?: { name: string }; category?: string | { name: string; code?: string }; billingYear?: number; billingMonth?: number }>(
          `/api/payables/${encodeURIComponent(missingId)}`,
        ).catch(() => null);
        if (single && single.hasAmount && single.outstandingCents > 0 && single.status !== "CANCELLED") {
          openPayables.unshift({
            id: single.id,
            storeName: single.storeName ?? single.store?.name ?? "",
            storeId: single.storeId,
            category: typeof single.category === "string" ? single.category : single.category?.name ?? "",
            categoryCode: single.categoryCode ?? (typeof single.category === "object" ? single.category?.code : undefined),
            description: single.description,
            billingPeriod: single.billingPeriod ?? (single.billingYear && single.billingMonth ? `${single.billingYear}-${String(single.billingMonth).padStart(2, "0")}` : ""),
            preferredMethod: single.preferredMethod ?? null,
            outstandingCents: single.outstandingCents,
            totalAmountCents: single.totalAmountCents,
            paidCents: single.paidCents,
            hasAmount: single.hasAmount,
            status: single.status,
          });
        }
      }
      setPayables(openPayables);
      setStores(storeData);
      setCategories(categoryData);
      setAccounts(accountData.filter((account) => account.active));
      setSelected((current) => {
        const initial = requestedIds.reduce<Record<string, string>>((result, id) => {
          const target = openPayables.find((p) => p.id === id);
          if (target) result[target.id] = (target.outstandingCents / 100).toFixed(2);
          return result;
        }, {});
        return Object.keys(initial).length ? initial : current;
      });
      const initialMethods = Array.from(
        new Set(
          requestedIds
            .map((id) => openPayables.find((p) => p.id === id)?.preferredMethod)
            .filter((value): value is string => Boolean(value)),
        ),
      );
      if (initialMethods.length === 1) {
        setMethod(initialMethods[0]);
      }
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoadingOptions(false);
    }
  }, [companyId, preselectedPayableId, preselectedPayableIds]);

  React.useEffect(() => {
    if (open) {
      setPaymentCategoryCode("");
      setExpenseMode(false);
      setMethod("ACH");
      setPaymentDate(toDateInput(new Date()));
      setReference("");
      setCheckNumber("");
      setSearch("");
      setMemo("");
      setAllowOverpayment(false);
      setStoreId("");
      setDetails({});
      setProof(null);
      setCategoryId("");
      setDescription("");
      setNewAmount("");
      setSelected({});
      setBankAccountId("");
      setError(null);
      void loadOptions();
    }
  }, [open, loadOptions]);

  const toggle = (row: PayableOption) => {
    setDetails({});
    setStoreId("");
    setBankAccountId("");
    const nextSelected = { ...selected };
    if (nextSelected[row.id] !== undefined) delete nextSelected[row.id];
    else nextSelected[row.id] = (row.outstandingCents / 100).toFixed(2);
    setSelected(nextSelected);
    const selectedRows = payables.filter((p) => nextSelected[p.id] !== undefined);
    const preferredMethods = Array.from(
      new Set(selectedRows.map((p) => p.preferredMethod).filter((value): value is string => Boolean(value))),
    );
    if (preferredMethods.length === 1) {
      setMethod(preferredMethods[0]);
    }
  };

  const chosen = payables.filter((p) => selected[p.id] !== undefined);
  const salaryOnly = chosen.length > 0 && chosen.every((row) => row.categoryCode === "SALARIES");
  const matchedStore = chosen.length && chosen.every((row) => row.storeId === chosen[0].storeId) ? chosen[0].storeId : "";
  const selectedStore = expenseMode ? storeId : (storeId || matchedStore);
  const enterDetails = canEditDetails && Object.values(details).some((value) => value.trim());
  const selectableAccounts = accounts.filter((account) => salaryOnly || !account.storeId ||
    (expenseMode ? account.storeId === storeId : chosen.length ? chosen.every((bill) => bill.storeId === account.storeId) : !selectedStore || account.storeId === selectedStore));
  const totalCents = chosen.reduce((sum, row) => {
    try {
      return sum + Math.max(0, parseAmountToCents(selected[row.id] ?? "0"));
    } catch {
      return sum;
    }
  }, 0);

  const submit = async () => {
    setError(null);
    if (!expenseMode && !chosen.length) {
      setError("Select at least one expense to pay.");
      return;
    }
    let allocations: { payableId: string; amountCents: number; }[];
    try {
      allocations = chosen.map((row) => ({
        payableId: row.id,
        amountCents: parseAmountToCents(selected[row.id] ?? "0"),
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid amount");
      return;
    }
    let directAmount = 0;
    if (expenseMode) {
      try { directAmount = parseAmountToCents(newAmount); } catch { setError("Enter a valid payment amount."); return; }
      if (!storeId || !categoryId || !description.trim() || directAmount <= 0) {
        setError("Choose the store and category, describe the expense, and enter a positive amount.");
        return;
      }
    }
    if (method !== "CASH" && bankAccountId && !selectableAccounts.some((account) => account.id === bankAccountId)) {
      setError("Choose a bank account for the selected store.");
      return;
    }
    if (!expenseMode && enterDetails && selectedStore !== matchedStore) {
      setError("Choose the store address for the selected expenses before saving its details.");
      return;
    }
    if (allocations.some((a) => !Number.isInteger(a.amountCents) || a.amountCents <= 0)) {
      setError("Each selected expense needs a positive amount.");
      return;
    }
    setLoading(true);
    try {
      const payload = {
        payableIds: expenseMode ? [] : allocations.map((a) => a.payableId),
        allocations: expenseMode ? [] : allocations,
        amountCents: expenseMode ? directAmount : totalCents,
        paymentDate,
        method,
        bankAccountId: method === "CASH" ? null : bankAccountId || null,
        checkNumber: method === "CHECK" ? checkNumber || null : null,
        achReference: method === "ACH" ? reference || null : null,
        transactionRef: reference || null,
        memo: memo || null,
        allowOverpayment: expenseMode ? false : allowOverpayment,
        expense: expenseMode ? { companyId, storeId, categoryId, description: description.trim() } : undefined,
        storeDetails: enterDetails ? { storeId: selectedStore, values: details } : undefined,
      };
      if (proof) {
        const form = new FormData();
        form.append("payment", JSON.stringify(payload));
        form.append("proof", proof);
        await api.upload("/api/payments", form);
      } else {
        await api.post("/api/payments", payload);
      }
      setSelected({});
      setMemo("");
      setCheckNumber("");
      setReference("");
      onSaved();
      toast.success("Payment recorded");
      onClose();
    } catch (err) {
      const msg = formatApiError(err);
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const filtered = payables.filter((row) => {
    if (paymentCategoryCode && row.categoryCode !== paymentCategoryCode) return false;
    if (!search) return true;
    const hay = `${row.storeName} ${row.category} ${row.landlordCompany ?? ""} ${row.description} ${row.billingPeriod}`.toLowerCase();
    return hay.includes(search.toLowerCase());
  });

  const activeCategoryCode = expenseMode
    ? (categories.find((c) => c.id === categoryId)?.code ?? paymentCategoryCode)
    : (chosen[0]?.categoryCode ?? paymentCategoryCode);

  const selectPaymentCategory = (code: string) => {
    setPaymentCategoryCode(code);
    setSelected({});
    const matched = categories.find((c) => c.code === code);
    setCategoryId(matched?.id ?? "");
    if (expenseMode && matched && !description.trim()) {
      setDescription(`${matched.name} payment`);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Record payment"
      width="xl"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">
            {expenseMode
              ? (!storeId || !categoryId || !description.trim() || !newAmount.trim()
                ? "Select store, category, description, and amount."
                : "")
              : (!chosen.length ? "Select an expense to record payment." : "")}
          </span>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={onClose} disabled={loading}>
              Cancel
            </Button>
            <Button onClick={submit} loading={loading} disabled={expenseMode ? !storeId || !categoryId || !description.trim() || !newAmount.trim() : !chosen.length}>
              Record payment {!expenseMode && chosen.length ? `· ${formatCents(totalCents)}` : ""}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        {!preselectedPayableId && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Payment for">
              <Select value={paymentCategoryCode} onChange={(event) => selectPaymentCategory(event.target.value)}>
                <option value="">All open expenses</option>
                {categories.map((entry) => (
                  <option key={entry.id} value={entry.code}>
                    {entry.name}
                  </option>
                ))}
              </Select>
            </Field>
            {canCreateExpense && (
              <Field label="Method source">
                <Select
                  value={expenseMode ? "direct" : "bills"}
                  onChange={(event) => {
                    const isDirect = event.target.value === "direct";
                    setExpenseMode(isDirect);
                    setStoreId("");
                    setDetails({});
                    setBankAccountId("");
                    if (isDirect && paymentCategoryCode) {
                      const matched = categories.find((c) => c.code === paymentCategoryCode);
                      setCategoryId(matched?.id ?? "");
                      if (matched && !description.trim()) setDescription(`${matched.name} payment`);
                    }
                  }}
                >
                  <option value="bills">Existing expense</option>
                  <option value="direct">New expense not yet recorded</option>
                </Select>
              </Field>
            )}
          </div>
        )}
        {!expenseMode && preselectedPayableId && (!preselectedPayableIds || preselectedPayableIds.length <= 1) && (() => {
          const preselectedBill = payables.find((row) => row.id === preselectedPayableId);
          if (loadingOptions && !preselectedBill) {
            return <p className="text-sm text-muted-foreground">Loading expense…</p>;
          }
          if (!preselectedBill) return null;
          return (
            <div className="grid gap-3 rounded-lg border border-border bg-muted/20 p-3.5 sm:grid-cols-[minmax(0,1fr)_160px] sm:items-end">
              <div className="min-w-0">
                <p className="text-xs font-medium text-muted-foreground">
                  Paying · {preselectedBill.storeName}{preselectedBill.billingPeriod ? ` · ${preselectedBill.billingPeriod}` : ""}
                </p>
                <p className="mt-0.5 truncate text-sm font-medium text-foreground">{preselectedBill.description}</p>
                <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                  {preselectedBill.category}
                  {preselectedBill.preferredMethod ? ` · ${PAYMENT_METHOD_LABELS[preselectedBill.preferredMethod] ?? preselectedBill.preferredMethod}` : ""}
                  {` · Remaining ${formatCents(preselectedBill.outstandingCents)}`}
                </p>
              </div>
              <Field label="Amount to pay">
                <Input
                  type="text"
                  inputMode="decimal"
                  value={selected[preselectedBill.id] ?? ""}
                  onChange={(e) => setSelected((current) => ({ ...current, [preselectedBill.id]: e.target.value }))}
                  aria-label={`Amount to pay for ${preselectedBill.description}`}
                  className="text-right tabular-nums"
                  placeholder="0.00"
                />
              </Field>
            </div>
          );
        })()}
        {!expenseMode && preselectedPayableIds && preselectedPayableIds.length > 1 && (
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-muted-foreground">
                Selected expenses · {chosen.length} selected
              </p>
              <span className="text-xs tabular-nums text-muted-foreground">{formatCents(totalCents)}</span>
            </div>
            {loadingOptions && !chosen.length ? (
              <p className="rounded-lg border border-border p-4 text-sm text-muted-foreground">Loading selected expenses…</p>
            ) : (
              <div className="rounded-lg border border-border">
                <Table className={salaryOnly ? "min-w-[440px]" : "min-w-[620px]"}>
                  <thead className="bg-muted/40 text-xs font-medium text-muted-foreground">
                    <tr>
                      {!salaryOnly && <Th className="px-3 py-2">Store</Th>}
                      <Th className="px-3 py-2">Period</Th>
                      <Th className="px-3 py-2">Expense</Th>
                      <Th align="right" className="px-3 py-2">Pay now</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {payables.filter((row) => preselectedPayableIds.includes(row.id)).map((row) => (
                      <tr key={row.id} className="border-t border-border/70">
                        {!salaryOnly && <Td className="px-3 py-2 text-xs font-medium text-foreground">{row.storeName}</Td>}
                        <Td className="px-3 py-2 text-xs text-muted-foreground">{row.billingPeriod}</Td>
                        <Td className="px-3 py-2 text-xs text-muted-foreground">
                          {row.description}
                          {row.preferredMethod ? ` · ${PAYMENT_METHOD_LABELS[row.preferredMethod] ?? row.preferredMethod}` : ""}
                        </Td>
                        <Td align="right" className="px-3 py-2">
                          <Input
                            type="text"
                            inputMode="decimal"
                            value={selected[row.id] ?? ""}
                            onChange={(e) => setSelected((current) => ({ ...current, [row.id]: e.target.value }))}
                            aria-label={`Amount to pay for ${row.description}`}
                            className="h-10 w-28 text-right text-sm tabular-nums"
                            placeholder="0.00"
                          />
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            )}
          </div>
        )}
        {(canEditDetails || expenseMode) && !salaryOnly && (
          <StorePaymentDetailsForm
            stores={stores}
            storeId={selectedStore}
            enabled={canEditDetails}
            categoryCode={activeCategoryCode}
            hideStoreSelect={!expenseMode}
            onStoreChange={(id) => { setStoreId(id); setDetails({}); setBankAccountId(""); }}
            onEdit={(key, value) => setDetails((current) => ({ ...current, [key]: value }))}
          />
        )}
        {!expenseMode && !preselectedPayableId && <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-muted-foreground">
              Select expenses{chosen.length ? ` · ${chosen.length} selected` : ""}
            </p>
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search expenses"
              className="h-10 w-56 text-sm"
            />
          </div>
          <div className="rounded-lg border border-border">
            {loadingOptions ? (
              <p className="p-4 text-sm text-muted-foreground">Loading expenses…</p>
            ) : filtered.length === 0 ? (
              <EmptyState
                title={search ? "No expenses match that search" : "No expenses ready for payment"}
                action={search ? <Button size="sm" variant="secondary" onClick={() => setSearch("")}>Clear search</Button> : undefined}
              />
            ) : (
              <Table className="min-w-[620px]" scrollClassName="max-h-64 overflow-auto">
                <thead className="sticky top-0 z-10 bg-muted/40 text-xs font-medium text-muted-foreground">
                  <tr>
                    <Th columnLabel="Select payable" className="w-8 px-3 py-2"><span className="sr-only">Select payable</span></Th>
                    <Th className="px-3 py-2">Store</Th>
                    <Th className="px-3 py-2">Period</Th>
                    <Th className="px-3 py-2">Category</Th>
                    <Th align="right" className="px-3 py-2">Outstanding</Th>
                    <Th align="right" className="px-3 py-2">Pay now</Th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((row) => {
                    const active = selected[row.id] !== undefined;
                    return (
                      <tr key={row.id} className={active ? "bg-primary/10" : "hover:bg-muted/40"}>
                        <Td className="px-3 py-2">
                          <input
                            type="checkbox"
                            checked={active}
                            onChange={() => toggle(row)}
                            className="size-5 shrink-0 rounded border-border bg-input shadow-neu-inset accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            aria-label={"Select " + row.description + " for payment"}
                          />
                        </Td>
                        <Td className="whitespace-nowrap px-3 py-2 text-xs font-medium text-foreground">{row.storeName}</Td>
                        <Td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">{row.billingPeriod}</Td>
                        <Td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">
                          {row.category}
                          {row.preferredMethod ? ` · ${PAYMENT_METHOD_LABELS[row.preferredMethod] ?? row.preferredMethod}` : ""}
                        </Td>
                        <Td align="right" className="px-3 py-2 text-xs tabular-nums">{formatCents(row.outstandingCents)}</Td>
                        <Td align="right" className="px-3 py-2">
                          <Input
                            type="text"
                            inputMode="decimal"
                            value={selected[row.id] ?? ""}
                            onChange={(e) => setSelected((current) => ({ ...current, [row.id]: e.target.value }))}
                            disabled={!active}
                            aria-label={"Amount to pay for " + row.description}
                            className="h-10 w-24 text-right text-sm"
                            placeholder="0.00"
                          />
                        </Td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            )}
          </div>
        </div>}
        {expenseMode && <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Expense category"><Select value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
            <option value="">Choose a category</option>{categories.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </Select></Field>
          <Field label="Payment description"><Input value={description} onChange={(event) => setDescription(event.target.value)} maxLength={500} /></Field>
          <Field label="Payment amount"><Input inputMode="decimal" value={newAmount} onChange={(event) => setNewAmount(event.target.value)} /></Field>
        </div>}

        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Payment date">
            <DatePicker value={paymentDate} onChange={setPaymentDate} required />
          </Field>
          <Field label="Method">
            <Select value={method} onChange={(e) => setMethod(e.target.value)}>
              {METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Bank account" hint={method === "CASH" ? "Not used for cash" : "Optional"}>
            <Select value={bankAccountId} onChange={(e) => setBankAccountId(e.target.value)} disabled={method === "CASH"}>
              <option value="">Choose later</option>
              {selectableAccounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.nickname} ••••{account.last4}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <div className={method === "CHECK" ? "grid gap-3 sm:grid-cols-2" : undefined}>
          {method === "CHECK" && (
            <Field label="Check number">
              <Input value={checkNumber} onChange={(e) => setCheckNumber(e.target.value)} placeholder="1042" />
            </Field>
          )}
          <Field label="Reference / bank trace" hint="Optional">
            <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Bank trace or reference" />
          </Field>
        </div>

        <Field label="Memo" hint="Optional">
          <Textarea value={memo} onChange={(e) => setMemo(e.target.value)} />
        </Field>

        {canAttach && <Field label="Payment proof" hint="Optional · PDF, PNG, or JPEG · up to 10 MB">
          <Input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(event) => setProof(event.target.files?.[0] ?? null)} />
        </Field>}

        {!expenseMode && hasPermission(user, PERMISSIONS.PAYMENT_APPROVE) && <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={allowOverpayment}
            onChange={(e) => setAllowOverpayment(e.target.checked)}
            className="size-5 shrink-0 rounded border-border bg-input shadow-neu-inset accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          Allow overpayment
        </label>}
      </div>
    </Modal>
  );
}
