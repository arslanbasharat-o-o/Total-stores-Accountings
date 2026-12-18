"use client";

import * as React from "react";
import { api, formatApiError, queryString } from "@/lib/client";
import { formatCents, parseAmountToCents } from "@/lib/money";
import { toDateInput } from "@/lib/dates";
import { NON_CASH_PAYMENT_METHOD_VALUES, PAYMENT_METHOD_LABELS } from "@/lib/constants";
import { currentSalaryTerm, fixedSalaryForPeriod, salaryPeriodDates, salaryPeriodLabel, type SalaryPeriodIndex } from "@/lib/salary-periods";
import { PeriodPicker } from "@/components/period-picker";
import {
  Alert,
  Button,
  DatePicker,
  Field,
  Input,
  Modal,
  Select,
  Textarea,
  toast,
} from "@/components/ui";

export interface SalaryEmployeeOption {
  id: string;
  name: string;
  storeId: string | null;
  state?: string | null;
  assignedStores?: SalaryStoreOption[];
  status: string;
  salaryType: "FIXED" | "HOURLY";
  fixedSalaryCents: number | null;
  hourlyRateCents: number | null;
  paymentMethod?: string | null;
  secondaryPaymentMethod?: string | null;
}

export interface SalaryStoreOption {
  id: string;
  name: string;
  state?: string | null;
}

export interface EditableSalaryRecord {
  id: string;
  employeeId: string;
  storeId: string;
  periodYear: number;
  periodMonth: number;
  periodIndex: SalaryPeriodIndex;
  dueDate: string;
  workingHours: number | null;
  regularCents: number | null;
  overtimeCents: number | null;
  bonusCents: number | null;
  commissionCents: number | null;
  chargebackCents: number | null;
  deductionsCents: number | null;
  netSalaryCents: number;
  cashSplitCents?: number | null;
  bankSplitCents?: number | null;
  bankSplitMethod?: string | null;
  notes: string | null;
  employee: { id: string; name: string; paymentMethod?: string | null };
  store: { id: string; name: string } | null;
  payable?: { paidCents: number; verifiedCents: number; preferredMethod?: string | null } | null;
}

function centsToInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "";
  return (cents / 100).toFixed(2);
}

function optionalCents(value: string): number | null {
  if (!value.trim()) return null;
  return parseAmountToCents(value);
}

function computeNetInput(parts: {
  regular: string;
  overtime: string;
  bonus: string;
  commission: string;
  chargeback: string;
  deductions: string;
}): string {
  const num = (val: string) => {
    const cleaned = val.replace(/[$,\s]/g, "").trim();
    if (!cleaned) return 0;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) : null;
  };
  const r = num(parts.regular);
  const ot = num(parts.overtime);
  const b = num(parts.bonus);
  const c = num(parts.commission);
  const cb = num(parts.chargeback);
  const d = num(parts.deductions);
  if (r === null || ot === null || b === null || c === null || cb === null || d === null) return "";
  const total = r + ot + b + c - cb - d;
  return total > 0 ? (total / 100).toFixed(2) : "";
}

const NON_CASH_METHODS = NON_CASH_PAYMENT_METHOD_VALUES;

function pickBankSplitMethod(emp?: SalaryEmployeeOption | null): string {
  const methods = [emp?.paymentMethod, emp?.secondaryPaymentMethod];
  const found = methods.find((m): m is string => Boolean(m && NON_CASH_METHODS.includes(m as (typeof NON_CASH_METHODS)[number])));
  return found ?? "ZELLE";
}

function hasDualCashAndBank(emp?: SalaryEmployeeOption | null): boolean {
  const methods = [emp?.paymentMethod, emp?.secondaryPaymentMethod].filter(Boolean);
  return methods.includes("CASH") && methods.some((m) => m !== "CASH");
}

function parseNetSafe(netStr: string): number | null {
  try {
    const c = parseAmountToCents(netStr);
    return c > 0 ? c : null;
  } catch {
    return null;
  }
}

export function ManualSalaryModal({
  open,
  onClose,
  onDone,
  companyId,
  stores,
  editRecord,
}: {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  companyId: string;
  stores: SalaryStoreOption[];
  editRecord?: EditableSalaryRecord | null;
}) {
  const isEdit = Boolean(editRecord);
  const storeLocked = Boolean(editRecord?.payable && (editRecord.payable.paidCents > 0 || editRecord.payable.verifiedCents > 0));
  const [employees, setEmployees] = React.useState<SalaryEmployeeOption[]>([]);
  const [storeId, setStoreId] = React.useState("");
  const [employeeId, setEmployeeId] = React.useState("");
  const [initialTerm] = React.useState(() => currentSalaryTerm());
  const [periodYear, setPeriodYear] = React.useState(initialTerm.year);
  const [periodMonth, setPeriodMonth] = React.useState(initialTerm.month);
  const [periodIndex, setPeriodIndex] = React.useState<SalaryPeriodIndex>(initialTerm.periodIndex);
  const [dueDate, setDueDate] = React.useState(toDateInput(salaryPeriodDates(initialTerm.year, initialTerm.month, initialTerm.periodIndex).dueDate));
  const [hours, setHours] = React.useState("");
  const [regular, setRegular] = React.useState("");
  const [overtime, setOvertime] = React.useState("");
  const [bonus, setBonus] = React.useState("");
  const [commission, setCommission] = React.useState("");
  const [chargeback, setChargeback] = React.useState("");
  const [deductions, setDeductions] = React.useState("");
  const [net, setNet] = React.useState("");
  const [paymentMethod, setPaymentMethod] = React.useState("");
  const [splitEnabled, setSplitEnabled] = React.useState(false);
  const [cashSplit, setCashSplit] = React.useState("");
  const [bankSplit, setBankSplit] = React.useState("");
  const [bankSplitMethod, setBankSplitMethod] = React.useState("ZELLE");
  const [notes, setNotes] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open || !companyId) return;
    api
      .get<SalaryEmployeeOption[]>(`/api/employees${queryString({ companyId })}`)
      .then((rows) => setEmployees(rows.filter((e) => e.status === "ACTIVE" || e.id === editRecord?.employeeId)))
      .catch(() => setEmployees([]));
  }, [open, companyId, editRecord?.employeeId]);

  React.useEffect(() => {
    if (!open) return;
    setError(null);
    if (editRecord) {
      setStoreId(editRecord.storeId);
      setEmployeeId(editRecord.employeeId);
      setPeriodYear(editRecord.periodYear);
      setPeriodMonth(editRecord.periodMonth);
      setPeriodIndex(editRecord.periodIndex);
      setDueDate(toDateInput(editRecord.dueDate));
      setHours(editRecord.workingHours === null ? "" : String(editRecord.workingHours));
      setRegular(centsToInput(editRecord.regularCents));
      setOvertime(centsToInput(editRecord.overtimeCents));
      setBonus(centsToInput(editRecord.bonusCents));
      setCommission(centsToInput(editRecord.commissionCents));
      setChargeback(centsToInput(editRecord.chargebackCents));
      setDeductions(centsToInput(editRecord.deductionsCents));
      setNet(centsToInput(editRecord.netSalaryCents));
      setPaymentMethod(editRecord.payable?.preferredMethod ?? editRecord.employee.paymentMethod ?? "");
      const hasSavedSplit = Boolean(editRecord.cashSplitCents && editRecord.bankSplitCents);
      setSplitEnabled(hasSavedSplit);
      setCashSplit(hasSavedSplit ? centsToInput(editRecord.cashSplitCents) : "");
      setBankSplit(hasSavedSplit ? centsToInput(editRecord.bankSplitCents) : "");
      setBankSplitMethod(editRecord.bankSplitMethod || "ZELLE");
      setNotes(editRecord.notes ?? "");
    } else {
      const term = currentSalaryTerm();
      setStoreId("");
      setEmployeeId("");
      setPeriodYear(term.year);
      setPeriodMonth(term.month);
      setPeriodIndex(term.periodIndex);
      setDueDate(toDateInput(salaryPeriodDates(term.year, term.month, term.periodIndex).dueDate));
      setHours("");
      setRegular("");
      setOvertime("");
      setBonus("");
      setCommission("");
      setChargeback("");
      setDeductions("");
      setNet("");
      setPaymentMethod("");
      setSplitEnabled(false);
      setCashSplit("");
      setBankSplit("");
      setBankSplitMethod("ZELLE");
      setNotes("");
    }
  }, [open, editRecord, stores]);

  const filteredEmployees = employees;
  const selectedEmployee = employees.find((e) => e.id === employeeId) ?? null;

  const availableStores = React.useMemo(() => {
    if (!selectedEmployee) return stores;
    const assignedIds = new Set([
      ...(selectedEmployee.assignedStores ?? []).map((store) => store.id),
      ...(selectedEmployee.storeId ? [selectedEmployee.storeId] : []),
      ...(editRecord?.storeId ? [editRecord.storeId] : []),
    ]);
    if (assignedIds.size === 0) return stores;
    return [
      ...stores.filter((store) => assignedIds.has(store.id)),
      ...stores.filter((store) => !assignedIds.has(store.id)),
    ];
  }, [editRecord?.storeId, selectedEmployee, stores]);

  const applyEvenSplit = (netStr: string) => {
    const total = parseNetSafe(netStr);
    if (!total) {
      setCashSplit("");
      setBankSplit("");
      return;
    }
    const halfCash = Math.floor(total / 2);
    setCashSplit((halfCash / 100).toFixed(2));
    setBankSplit(((total - halfCash) / 100).toFixed(2));
  };

  const syncNetAndSplit = (computedNet: string, shouldSplit = splitEnabled) => {
    setNet(computedNet);
    if (!shouldSplit || storeLocked) return;
    const total = parseNetSafe(computedNet);
    if (!total) {
      setCashSplit("");
      setBankSplit("");
      return;
    }
    const currentCash = parseNetSafe(cashSplit);
    if (currentCash && currentCash < total) {
      setBankSplit(((total - currentCash) / 100).toFixed(2));
    } else {
      applyEvenSplit(computedNet);
    }
  };

  const updateNetFromBreakdown = (next: {
    regular?: string;
    overtime?: string;
    bonus?: string;
    commission?: string;
    chargeback?: string;
    deductions?: string;
  }) => {
    const computed = computeNetInput({
      regular: next.regular ?? regular,
      overtime: next.overtime ?? overtime,
      bonus: next.bonus ?? bonus,
      commission: next.commission ?? commission,
      chargeback: next.chargeback ?? chargeback,
      deductions: next.deductions ?? deductions,
    });
    // Keep Net in sync with the breakdown, including when fields are cleared.
    syncNetAndSplit(computed);
  };

  const onSelectEmployee = (nextEmployeeId: string) => {
    setEmployeeId(nextEmployeeId);
    const emp = employees.find((e) => e.id === nextEmployeeId);
    if (!emp) return;
    const employeeStoreIds = new Set([
      ...(emp.assignedStores ?? []).map((store) => store.id),
      ...(emp.storeId ? [emp.storeId] : []),
    ]);
    const employeeStores = employeeStoreIds.size ? stores.filter((store) => employeeStoreIds.has(store.id)) : stores;
    setStoreId((current) => current && employeeStores.some((store) => store.id === current) ? current : employeeStores[0]?.id ?? "");
    const nextBankMethod = pickBankSplitMethod(emp);
    const autoSplit = !isEdit && hasDualCashAndBank(emp);
    setPaymentMethod(emp.paymentMethod ?? "");
    setBankSplitMethod(nextBankMethod);
    setSplitEnabled(autoSplit);
    if (emp.salaryType === "FIXED" && emp.fixedSalaryCents) {
      const reg = centsToInput(fixedSalaryForPeriod(emp.fixedSalaryCents, periodIndex));
      setRegular(reg);
      syncNetAndSplit(computeNetInput({ regular: reg, overtime, bonus, commission, chargeback, deductions }) || reg, autoSplit);
    } else if (emp.salaryType === "HOURLY" && emp.hourlyRateCents && hours.trim()) {
      const parsedHours = Number(hours);
      if (Number.isFinite(parsedHours) && parsedHours > 0) {
        const reg = centsToInput(Math.round(parsedHours * emp.hourlyRateCents));
        setRegular(reg);
        syncNetAndSplit(computeNetInput({ regular: reg, overtime, bonus, commission, chargeback, deductions }) || reg, autoSplit);
      } else {
        setRegular("");
        syncNetAndSplit("", autoSplit);
      }
    } else {
      // Never carry a previous employee's pay into the newly selected one.
      setRegular("");
      syncNetAndSplit("", autoSplit);
    }
  };

  const onHoursChange = (nextHours: string) => {
    setHours(nextHours);
    if (selectedEmployee?.salaryType === "HOURLY" && selectedEmployee.hourlyRateCents && nextHours.trim()) {
      const parsedHours = Number(nextHours);
      if (Number.isFinite(parsedHours) && parsedHours >= 0) {
        const reg = centsToInput(Math.round(parsedHours * selectedEmployee.hourlyRateCents));
        setRegular(reg);
        syncNetAndSplit(computeNetInput({ regular: reg, overtime, bonus, commission, chargeback, deductions }) || reg);
      }
    }
  };

  const onCashSplitChange = (value: string) => {
    setCashSplit(value);
    const total = parseNetSafe(net);
    const c = parseNetSafe(value);
    if (total && c !== null && c < total) {
      setBankSplit(((total - c) / 100).toFixed(2));
    }
  };

  const onBankSplitChange = (value: string) => {
    setBankSplit(value);
    const total = parseNetSafe(net);
    const b = parseNetSafe(value);
    if (total && b !== null && b < total) {
      setCashSplit(((total - b) / 100).toFixed(2));
    }
  };

  const submit = async (addAnother = false) => {
    setError(null);
    if (!employeeId) {
      setError("Choose an employee.");
      return;
    }
    if (!storeId) {
      setError("Choose the store where this employee worked.");
      return;
    }
    let workingHours: number | null = null;
    if (hours.trim()) {
      const parsedHours = Number(hours);
      if (!Number.isFinite(parsedHours) || parsedHours < 0 || parsedHours > 744) {
        setError("Working hours must be between 0 and 744.");
        return;
      }
      workingHours = Math.round(parsedHours * 100) / 100;
    }

    let regularCents: number | null = null;
    let overtimeCents: number | null = null;
    let bonusCents: number | null = null;
    let commissionCents: number | null = null;
    let chargebackCents: number | null = null;
    let deductionsCents: number | null = null;
    let netSalaryCents: number | null = null;

    try {
      regularCents = optionalCents(regular);
      overtimeCents = optionalCents(overtime);
      bonusCents = optionalCents(bonus);
      commissionCents = optionalCents(commission);
      chargebackCents = optionalCents(chargeback);
      deductionsCents = optionalCents(deductions);
      netSalaryCents = optionalCents(net);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Enter valid dollar amounts.");
      return;
    }

    if (netSalaryCents === null || netSalaryCents <= 0) {
      setError("Net salary payable must be greater than $0.00.");
      return;
    }

    let cashSplitCents: number | null = null;
    let bankSplitCents: number | null = null;
    if (splitEnabled) {
      try {
        cashSplitCents = optionalCents(cashSplit);
        bankSplitCents = optionalCents(bankSplit);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Enter valid split amounts.");
        return;
      }
      if (!cashSplitCents || cashSplitCents <= 0 || !bankSplitCents || bankSplitCents <= 0) {
        setError("Enter both a cash portion and a bank or Zelle portion above $0.00.");
        return;
      }
      if (cashSplitCents + bankSplitCents !== netSalaryCents) {
        setError(`Cash + Bank/Zelle split (${formatCents(cashSplitCents + bankSplitCents)}) must equal net salary payable (${formatCents(netSalaryCents)}).`);
        return;
      }
    }

    setSaving(true);
    try {
      if (isEdit && editRecord) {
        await api.patch(`/api/salaries/${editRecord.id}`, {
          dueDate: dueDate || null,
          storeId,
          workingHours,
          regularCents,
          overtimeCents,
          bonusCents,
          commissionCents,
          chargebackCents,
          deductionsCents,
          netSalaryCents,
          ...(!storeLocked ? {
            paymentMethod: splitEnabled ? null : (paymentMethod || null),
            cashSplitCents: splitEnabled ? cashSplitCents : null,
            bankSplitCents: splitEnabled ? bankSplitCents : null,
            bankSplitMethod: splitEnabled ? bankSplitMethod : null,
          } : {}),
          notes: notes.trim() || null,
        });
        toast.success("Salary record updated");
        onDone();
        onClose();
      } else {
        await api.post("/api/salaries", {
          companyId,
          employeeId,
          storeId,
          periodYear,
          periodMonth,
          periodIndex,
          dueDate: dueDate || null,
          workingHours,
          regularCents,
          overtimeCents,
          bonusCents,
          commissionCents,
          chargebackCents,
          deductionsCents,
          netSalaryCents,
          ...(!splitEnabled ? { paymentMethod: paymentMethod || null } : {}),
          ...(splitEnabled ? { cashSplitCents, bankSplitCents, bankSplitMethod } : {}),
          notes: notes.trim() || null,
        });
        toast.success("Salary record added");
        onDone();
        if (addAnother) {
          setEmployeeId("");
          setHours("");
          setRegular("");
          setOvertime("");
          setBonus("");
          setCommission("");
          setChargeback("");
          setDeductions("");
          setNet("");
          setSplitEnabled(false);
          setCashSplit("");
          setBankSplit("");
          setBankSplitMethod("ZELLE");
          setNotes("");
        } else {
          onClose();
        }
      }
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
      title={isEdit ? `Edit salary · ${editRecord?.employee.name}` : "Add salary record"}
      width="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          {!isEdit && (
            <Button variant="secondary" onClick={() => submit(true)} loading={saving}>
              Save & add another
            </Button>
          )}
          <Button onClick={() => submit(false)} loading={saving}>
            {isEdit ? "Save changes" : "Save salary"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <Alert tone="error">{error}</Alert>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Employee">
            <Select value={employeeId} disabled={isEdit} onChange={(e) => onSelectEmployee(e.target.value)}>
              <option value="">Select employee first…</option>
              {filteredEmployees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Store" hint={storeLocked ? "A paid salary stays with its original store" : employeeId ? "Choose where this employee worked for this month" : "Choose an employee first"}>
            <Select
              value={storeId}
              disabled={!employeeId || saving || storeLocked}
              onChange={(e) => setStoreId(e.target.value)}
            >
              <option value="">Select store…</option>
              {availableStores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Salary period">
            {isEdit ? (
              <Input value={salaryPeriodLabel(periodYear, periodMonth, periodIndex)} disabled />
            ) : (
              <PeriodPicker
                salaryTerms
                year={periodYear}
                month={periodMonth}
                periodIndex={periodIndex}
                onChange={({ year: y, month: m, periodIndex: nextTerm }) => {
                  const nextIndex: SalaryPeriodIndex = nextTerm === 1 || nextTerm === 2 ? nextTerm : periodIndex;
                  setPeriodYear(y);
                  setPeriodMonth(m);
                  setPeriodIndex(nextIndex);
                  setDueDate(toDateInput(salaryPeriodDates(y, m, nextIndex).dueDate));
                  if (selectedEmployee?.salaryType === "FIXED" && selectedEmployee.fixedSalaryCents) {
                    const reg = centsToInput(fixedSalaryForPeriod(selectedEmployee.fixedSalaryCents, nextIndex));
                    setRegular(reg);
                    syncNetAndSplit(computeNetInput({ regular: reg, overtime, bonus, commission, chargeback, deductions }) || reg);
                  }
                }}
              />
            )}
          </Field>
          <Field label="Due date">
            <DatePicker value={dueDate} onChange={setDueDate} required />
          </Field>
        </div>

        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="Working hours">
            <Input value={hours} onChange={(e) => onHoursChange(e.target.value)} placeholder="0" inputMode="decimal" />
          </Field>
          <Field label="Base / regular pay">
            <Input
              value={regular}
              onChange={(e) => {
                setRegular(e.target.value);
                updateNetFromBreakdown({ regular: e.target.value });
              }}
              placeholder="0.00"
              inputMode="decimal"
            />
          </Field>
          <Field label="Overtime">
            <Input
              value={overtime}
              onChange={(e) => {
                setOvertime(e.target.value);
                updateNetFromBreakdown({ overtime: e.target.value });
              }}
              placeholder="0.00"
              inputMode="decimal"
            />
          </Field>
          <Field label="Bonus">
            <Input
              value={bonus}
              onChange={(e) => {
                setBonus(e.target.value);
                updateNetFromBreakdown({ bonus: e.target.value });
              }}
              placeholder="0.00"
              inputMode="decimal"
            />
          </Field>
          <Field label="Commission">
            <Input
              value={commission}
              onChange={(e) => {
                setCommission(e.target.value);
                updateNetFromBreakdown({ commission: e.target.value });
              }}
              placeholder="0.00"
              inputMode="decimal"
            />
          </Field>
          <Field label="Chargeback">
            <Input
              value={chargeback}
              onChange={(e) => {
                setChargeback(e.target.value);
                updateNetFromBreakdown({ chargeback: e.target.value });
              }}
              placeholder="0.00"
              inputMode="decimal"
            />
          </Field>
          <Field label="Deductions">
            <Input
              value={deductions}
              onChange={(e) => {
                setDeductions(e.target.value);
                updateNetFromBreakdown({ deductions: e.target.value });
              }}
              placeholder="0.00"
              inputMode="decimal"
            />
          </Field>
          <Field label="Net salary payable">
            <Input value={net} readOnly aria-readonly="true" placeholder="Calculated automatically" className="bg-muted/50" />
          </Field>
        </div>

        <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-3">
          <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
            <Field label="Payment method">
              <Select
                value={splitEnabled ? "" : paymentMethod}
                disabled={splitEnabled || storeLocked || saving}
                onChange={(e) => setPaymentMethod(e.target.value)}
              >
                <option value="">{splitEnabled ? "Split (Cash + Bank / Zelle)" : "Choose method…"}</option>
                {Object.entries(PAYMENT_METHOD_LABELS).map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
              <label className="flex items-center gap-2 text-sm font-medium text-foreground">
                <input
                  type="checkbox"
                  checked={splitEnabled}
                  disabled={storeLocked || saving}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setSplitEnabled(next);
                    if (next) {
                      applyEvenSplit(net);
                      if (selectedEmployee) setBankSplitMethod(pickBankSplitMethod(selectedEmployee));
                    }
                  }}
                  className="size-4 rounded border-border accent-primary"
                />
                Split payment (Cash + Bank / Zelle)
              </label>
              {splitEnabled && !storeLocked && parseNetSafe(net) && (
                <Button type="button" size="sm" variant="secondary" onClick={() => applyEvenSplit(net)}>
                  Split 50 / 50
                </Button>
              )}
            </div>
          </div>
          {storeLocked && splitEnabled ? (
            <p className="mt-1.5 text-xs text-muted-foreground">
              Paid salary split stays locked ({cashSplit || "0.00"} Cash + {bankSplit || "0.00"} {PAYMENT_METHOD_LABELS[bankSplitMethod] ?? bankSplitMethod}).
            </p>
          ) : splitEnabled ? (
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <Field label="Cash portion">
                <Input
                  value={cashSplit}
                  onChange={(e) => onCashSplitChange(e.target.value)}
                  placeholder="0.00"
                  inputMode="decimal"
                  disabled={saving}
                />
              </Field>
              <Field label="Bank / Zelle portion">
                <Input
                  value={bankSplit}
                  onChange={(e) => onBankSplitChange(e.target.value)}
                  placeholder="0.00"
                  inputMode="decimal"
                  disabled={saving}
                />
              </Field>
              <Field label="Bank / Zelle method">
                <Select
                  value={bankSplitMethod}
                  onChange={(e) => setBankSplitMethod(e.target.value)}
                  disabled={saving}
                >
                  {NON_CASH_METHODS.map((code) => (
                    <option key={code} value={code}>
                      {PAYMENT_METHOD_LABELS[code] ?? code}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          ) : (
            <p className="mt-1 text-xs text-muted-foreground">
              Creates separate Cash and Bank / Zelle payment items so each method shows only its own amount.
            </p>
          )}
        </div>

        <Field label="Notes">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
