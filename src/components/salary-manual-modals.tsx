"use client";

import * as React from "react";
import { api, formatApiError, queryString } from "@/lib/client";
import { formatCents, parseAmountToCents } from "@/lib/money";
import { toDateInput } from "@/lib/dates";
import { fixedSalaryForPeriod, salaryPeriodDates, salaryPeriodLabel, type SalaryPeriodIndex } from "@/lib/salary-periods";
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
  notes: string | null;
  employee: { id: string; name: string };
  store: { id: string; name: string };
  payable?: { paidCents: number; verifiedCents: number } | null;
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

const currentDate = new Date();
const currentPeriodIndex: SalaryPeriodIndex = currentDate.getDate() <= 15 ? 1 : 2;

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
  const [periodYear, setPeriodYear] = React.useState(currentDate.getFullYear());
  const [periodMonth, setPeriodMonth] = React.useState(currentDate.getMonth() + 1);
  const [periodIndex, setPeriodIndex] = React.useState<SalaryPeriodIndex>(currentPeriodIndex);
  const [dueDate, setDueDate] = React.useState(toDateInput(salaryPeriodDates(currentDate.getFullYear(), currentDate.getMonth() + 1, currentPeriodIndex).dueDate));
  const [hours, setHours] = React.useState("");
  const [regular, setRegular] = React.useState("");
  const [overtime, setOvertime] = React.useState("");
  const [bonus, setBonus] = React.useState("");
  const [commission, setCommission] = React.useState("");
  const [chargeback, setChargeback] = React.useState("");
  const [deductions, setDeductions] = React.useState("");
  const [net, setNet] = React.useState("");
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
      setNotes(editRecord.notes ?? "");
    } else {
      const y = currentDate.getFullYear();
      const m = currentDate.getMonth() + 1;
      setStoreId("");
      setEmployeeId("");
      setPeriodYear(y);
      setPeriodMonth(m);
      setPeriodIndex(currentPeriodIndex);
      setDueDate(toDateInput(salaryPeriodDates(y, m, currentPeriodIndex).dueDate));
      setHours("");
      setRegular("");
      setOvertime("");
      setBonus("");
      setCommission("");
      setChargeback("");
      setDeductions("");
      setNet("");
      setNotes("");
    }
  }, [open, editRecord, stores]);

  const filteredEmployees = employees;
  const selectedEmployee = employees.find((e) => e.id === employeeId) ?? null;

  const availableStores = React.useMemo(() => {
    if (!selectedEmployee) return isEdit ? stores : [];
    const assignedIds = new Set([
      ...(selectedEmployee.assignedStores ?? []).map((store) => store.id),
      ...(selectedEmployee.storeId ? [selectedEmployee.storeId] : []),
      ...(editRecord?.storeId ? [editRecord.storeId] : []),
    ]);
    const assigned = assignedIds.size ? stores.filter((store) => assignedIds.has(store.id)) : stores;
    return assigned.length ? assigned : stores;
  }, [editRecord?.storeId, isEdit, selectedEmployee, stores]);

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
    setNet(computed);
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
    if (emp.salaryType === "FIXED" && emp.fixedSalaryCents) {
      const reg = centsToInput(fixedSalaryForPeriod(emp.fixedSalaryCents, periodIndex));
      setRegular(reg);
      setNet(computeNetInput({ regular: reg, overtime, bonus, commission, chargeback, deductions }) || reg);
    } else if (emp.salaryType === "HOURLY" && emp.hourlyRateCents && hours.trim()) {
      const parsedHours = Number(hours);
      if (Number.isFinite(parsedHours) && parsedHours > 0) {
        const reg = centsToInput(Math.round(parsedHours * emp.hourlyRateCents));
        setRegular(reg);
        setNet(computeNetInput({ regular: reg, overtime, bonus, commission, chargeback, deductions }) || reg);
      } else {
        setRegular("");
        setNet("");
      }
    } else {
      // Never carry a previous employee's pay into the newly selected one.
      setRegular("");
      setNet("");
    }
  };

  const onHoursChange = (nextHours: string) => {
    setHours(nextHours);
    if (selectedEmployee?.salaryType === "HOURLY" && selectedEmployee.hourlyRateCents && nextHours.trim()) {
      const parsedHours = Number(nextHours);
      if (Number.isFinite(parsedHours) && parsedHours >= 0) {
        const reg = centsToInput(Math.round(parsedHours * selectedEmployee.hourlyRateCents));
        setRegular(reg);
        setNet(computeNetInput({ regular: reg, overtime, bonus, commission, chargeback, deductions }) || reg);
      }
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
          <Field label="Billing period">
            {isEdit ? (
              <Input value={salaryPeriodLabel(periodYear, periodMonth, periodIndex)} disabled />
            ) : (
              <div className="space-y-2">
                <PeriodPicker
                  year={periodYear}
                  month={periodMonth}
                  onChange={({ year: y, month: m }) => {
                    setPeriodYear(y);
                    setPeriodMonth(m);
                    setDueDate(toDateInput(salaryPeriodDates(y, m, periodIndex).dueDate));
                  }}
                  compact
                />
                <Select
                  value={String(periodIndex)}
                  onChange={(event) => {
                    const nextIndex = Number(event.target.value) as SalaryPeriodIndex;
                    setPeriodIndex(nextIndex);
                    setDueDate(toDateInput(salaryPeriodDates(periodYear, periodMonth, nextIndex).dueDate));
                    if (selectedEmployee?.salaryType === "FIXED" && selectedEmployee.fixedSalaryCents) {
                      const reg = centsToInput(fixedSalaryForPeriod(selectedEmployee.fixedSalaryCents, nextIndex));
                      setRegular(reg);
                      setNet(computeNetInput({ regular: reg, overtime, bonus, commission, chargeback, deductions }) || reg);
                    }
                  }}
                >
                  <option value="1">1–15 · due 16th</option>
                  <option value="2">16–end · due 1st</option>
                </Select>
              </div>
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

        <Field label="Notes">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
