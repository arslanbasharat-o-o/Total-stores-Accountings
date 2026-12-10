"use client";

import * as React from "react";
import { Plus, Trash2, Users } from "lucide-react";
import { api, formatApiError, queryString } from "@/lib/client";
import { formatCents, parseAmountToCents } from "@/lib/money";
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
  Textarea,
  Th,
  toast,
} from "@/components/ui";

export interface SalaryEmployeeOption {
  id: string;
  name: string;
  storeId: string;
  status: string;
  salaryType: "FIXED" | "HOURLY";
  fixedSalaryCents: number | null;
  hourlyRateCents: number | null;
}

export interface SalaryStoreOption {
  id: string;
  name: string;
}

export interface EditableSalaryRecord {
  id: string;
  employeeId: string;
  storeId: string;
  periodYear: number;
  periodMonth: number;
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
  const [employees, setEmployees] = React.useState<SalaryEmployeeOption[]>([]);
  const [storeId, setStoreId] = React.useState("");
  const [employeeId, setEmployeeId] = React.useState("");
  const [periodYear, setPeriodYear] = React.useState(currentDate.getFullYear());
  const [periodMonth, setPeriodMonth] = React.useState(currentDate.getMonth() + 1);
  const [dueDate, setDueDate] = React.useState(toDateInput(periodEnd(currentDate.getFullYear(), currentDate.getMonth() + 1)));
  const [hours, setHours] = React.useState("");
  const [regular, setRegular] = React.useState("");
  const [overtime, setOvertime] = React.useState("");
  const [bonus, setBonus] = React.useState("");
  const [commission, setCommission] = React.useState("");
  const [chargeback, setChargeback] = React.useState("");
  const [deductions, setDeductions] = React.useState("");
  const [net, setNet] = React.useState("");
  const [netEditedManually, setNetEditedManually] = React.useState(false);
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
      setDueDate(toDateInput(editRecord.dueDate));
      setHours(editRecord.workingHours === null ? "" : String(editRecord.workingHours));
      setRegular(centsToInput(editRecord.regularCents));
      setOvertime(centsToInput(editRecord.overtimeCents));
      setBonus(centsToInput(editRecord.bonusCents));
      setCommission(centsToInput(editRecord.commissionCents));
      setChargeback(centsToInput(editRecord.chargebackCents));
      setDeductions(centsToInput(editRecord.deductionsCents));
      setNet(centsToInput(editRecord.netSalaryCents));
      setNetEditedManually(true);
      setNotes(editRecord.notes ?? "");
    } else {
      const y = currentDate.getFullYear();
      const m = currentDate.getMonth() + 1;
      setStoreId(stores.length === 1 ? stores[0].id : "");
      setEmployeeId("");
      setPeriodYear(y);
      setPeriodMonth(m);
      setDueDate(toDateInput(periodEnd(y, m)));
      setHours("");
      setRegular("");
      setOvertime("");
      setBonus("");
      setCommission("");
      setChargeback("");
      setDeductions("");
      setNet("");
      setNetEditedManually(false);
      setNotes("");
    }
  }, [open, editRecord, stores]);

  const filteredEmployees = React.useMemo(
    () => (storeId ? employees.filter((e) => e.storeId === storeId || e.id === employeeId) : employees),
    [employees, storeId, employeeId],
  );
  const selectedEmployee = employees.find((e) => e.id === employeeId) ?? null;

  const updateNetFromBreakdown = (next: {
    regular?: string;
    overtime?: string;
    bonus?: string;
    commission?: string;
    chargeback?: string;
    deductions?: string;
  }) => {
    if (netEditedManually) return;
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
    setNetEditedManually(false);
    if (!emp) return;
    if (!storeId) setStoreId(emp.storeId);
    if (emp.salaryType === "FIXED" && emp.fixedSalaryCents) {
      const reg = centsToInput(emp.fixedSalaryCents);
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
        if (!netEditedManually) {
          setNet(computeNetInput({ regular: reg, overtime, bonus, commission, chargeback, deductions }) || reg);
        }
      }
    }
  };

  const submit = async (addAnother = false) => {
    setError(null);
    if (!employeeId) {
      setError("Choose an employee.");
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
          storeId: storeId || selectedEmployee?.storeId || undefined,
          periodYear,
          periodMonth,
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
          setNetEditedManually(false);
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
          <Field label="Store">
            <Select
              value={storeId}
              disabled={isEdit}
              onChange={(e) => {
                setStoreId(e.target.value);
                if (employeeId) {
                  const emp = employees.find((item) => item.id === employeeId);
                  if (emp && e.target.value && emp.storeId !== e.target.value) setEmployeeId("");
                }
              }}
            >
              <option value="">Select store…</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="Employee"
            hint={
              selectedEmployee
                ? selectedEmployee.salaryType === "FIXED" && selectedEmployee.fixedSalaryCents
                  ? `Fixed ${formatCents(selectedEmployee.fixedSalaryCents)}/mo`
                  : selectedEmployee.salaryType === "HOURLY" && selectedEmployee.hourlyRateCents
                    ? `Hourly ${formatCents(selectedEmployee.hourlyRateCents)}/hr`
                    : selectedEmployee.salaryType
                : undefined
            }
          >
            <Select value={employeeId} disabled={isEdit} onChange={(e) => onSelectEmployee(e.target.value)}>
              <option value="">Select employee…</option>
              {filteredEmployees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Billing period">
            {isEdit ? (
              <Input value={`${MONTH_NAMES[periodMonth - 1]} ${periodYear}`} disabled />
            ) : (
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
            <Input
              value={net}
              onChange={(e) => {
                setNetEditedManually(true);
                setNet(e.target.value);
              }}
              placeholder="0.00"
              inputMode="decimal"
            />
          </Field>
        </div>

        <Field label="Notes">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

interface BulkSalaryRow {
  key: string;
  storeId: string;
  employeeId: string;
  hours: string;
  regular: string;
  overtime: string;
  bonus: string;
  deductions: string;
  net: string;
  notes: string;
}

function emptySalaryRow(defaultStoreId = ""): BulkSalaryRow {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    storeId: defaultStoreId,
    employeeId: "",
    hours: "",
    regular: "",
    overtime: "",
    bonus: "",
    deductions: "",
    net: "",
    notes: "",
  };
}

export function BulkSalaryModal({
  open,
  onClose,
  onDone,
  companyId,
  stores,
}: {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  companyId: string;
  stores: SalaryStoreOption[];
}) {
  const [employees, setEmployees] = React.useState<SalaryEmployeeOption[]>([]);
  const [periodYear, setPeriodYear] = React.useState(currentDate.getFullYear());
  const [periodMonth, setPeriodMonth] = React.useState(currentDate.getMonth() + 1);
  const [dueDate, setDueDate] = React.useState(toDateInput(periodEnd(currentDate.getFullYear(), currentDate.getMonth() + 1)));
  const [filterStoreId, setFilterStoreId] = React.useState("");
  const [rows, setRows] = React.useState<BulkSalaryRow[]>([emptySalaryRow()]);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open || !companyId) return;
    setError(null);
    const y = currentDate.getFullYear();
    const m = currentDate.getMonth() + 1;
    setPeriodYear(y);
    setPeriodMonth(m);
    setDueDate(toDateInput(periodEnd(y, m)));
    setFilterStoreId("");
    setRows([emptySalaryRow(stores.length === 1 ? stores[0].id : "")]);
    api
      .get<SalaryEmployeeOption[]>(`/api/employees${queryString({ companyId })}`)
      .then((list) => setEmployees(list.filter((e) => e.status === "ACTIVE")))
      .catch(() => setEmployees([]));
  }, [open, companyId, stores]);

  const employeeMap = React.useMemo(() => new Map(employees.map((e) => [e.id, e])), [employees]);

  const updateRow = (key: string, patch: Partial<BulkSalaryRow>) => {
    setRows((prev) =>
      prev.map((row) => {
        if (row.key !== key) return row;
        const next = { ...row, ...patch };
        const emp = next.employeeId ? employeeMap.get(next.employeeId) : undefined;
        if (patch.employeeId && emp) {
          if (!next.storeId || patch.storeId === undefined) next.storeId = emp.storeId;
          if (emp.salaryType === "FIXED" && emp.fixedSalaryCents) {
            next.regular = centsToInput(emp.fixedSalaryCents);
          }
        }
        if ((patch.hours !== undefined || patch.employeeId !== undefined) && emp?.salaryType === "HOURLY" && emp.hourlyRateCents) {
          const parsedHours = Number(next.hours);
          if (next.hours.trim() && Number.isFinite(parsedHours) && parsedHours >= 0) {
            next.regular = centsToInput(Math.round(parsedHours * emp.hourlyRateCents));
          }
        }
        if (patch.net === undefined) {
          const computed = computeNetInput({
            regular: next.regular,
            overtime: next.overtime,
            bonus: next.bonus,
            commission: "",
            chargeback: "",
            deductions: next.deductions,
          });
          if (computed) next.net = computed;
        }
        return next;
      }),
    );
  };

  const loadActiveEmployees = () => {
    const candidates = employees.filter((e) => !filterStoreId || e.storeId === filterStoreId);
    if (candidates.length === 0) {
      setError("No active employees match the selected store filter.");
      return;
    }
    setError(null);
    setRows(
      candidates.slice(0, 200).map((emp) => {
        const reg = emp.salaryType === "FIXED" && emp.fixedSalaryCents ? centsToInput(emp.fixedSalaryCents) : "";
        return {
          key: `emp-${emp.id}`,
          storeId: emp.storeId,
          employeeId: emp.id,
          hours: "",
          regular: reg,
          overtime: "",
          bonus: "",
          deductions: "",
          net: reg,
          notes: "",
        };
      }),
    );
  };

  const submit = async () => {
    setError(null);
    const nonEmpty = rows.filter((r) => r.employeeId || r.net.trim() || r.regular.trim() || r.hours.trim());
    if (nonEmpty.length === 0) {
      setError("Add at least one salary row before saving.");
      return;
    }

    const items = [];
    for (let i = 0; i < nonEmpty.length; i += 1) {
      const r = nonEmpty[i];
      if (!r.employeeId || !r.storeId) {
        setError(`Row ${i + 1}: Choose an employee and store.`);
        return;
      }
      let workingHours: number | null = null;
      if (r.hours.trim()) {
        const parsed = Number(r.hours);
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 744) {
          setError(`Row ${i + 1}: Working hours must be between 0 and 744.`);
          return;
        }
        workingHours = Math.round(parsed * 100) / 100;
      }
      try {
        const netSalaryCents = optionalCents(r.net);
        if (!netSalaryCents || netSalaryCents <= 0) {
          setError(`Row ${i + 1}: Net pay must be greater than $0.00.`);
          return;
        }
        items.push({
          employeeId: r.employeeId,
          storeId: r.storeId,
          periodYear,
          periodMonth,
          dueDate: dueDate || null,
          workingHours,
          regularCents: optionalCents(r.regular),
          overtimeCents: optionalCents(r.overtime),
          bonusCents: optionalCents(r.bonus),
          deductionsCents: optionalCents(r.deductions),
          netSalaryCents,
          notes: r.notes.trim() || null,
        });
      } catch (err) {
        setError(`Row ${i + 1}: ${err instanceof Error ? err.message : "Invalid amount"}`);
        return;
      }
    }

    setSaving(true);
    try {
      const res = await api.post<{ created: number }>("/api/salaries", { companyId, items });
      toast.success(`Added ${res.created} salary record${res.created === 1 ? "" : "s"}`);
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
      title="Add salaries in bulk"
      width="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={submit} loading={saving}>
            Save {rows.filter((r) => r.employeeId).length || ""} salary record{rows.filter((r) => r.employeeId).length === 1 ? "" : "s"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <Alert tone="error">{error}</Alert>}
        <div className="flex flex-wrap items-end gap-3">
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
          <Field label="Store filter">
            <Select value={filterStoreId} onChange={(e) => setFilterStoreId(e.target.value)} className="w-44">
              <option value="">All active stores</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <Button variant="secondary" type="button" onClick={loadActiveEmployees}>
            <Users className="h-4 w-4" strokeWidth={1.5} /> Load active employees
          </Button>
          <Button variant="secondary" type="button" onClick={() => setRows((prev) => [...prev, emptySalaryRow(filterStoreId)])}>
            <Plus className="h-4 w-4" strokeWidth={1.5} /> Add row
          </Button>
        </div>

        <div className="max-h-[55vh] overflow-auto rounded-lg border border-border">
          <Table>
            <thead>
              <tr>
                <Th>Employee</Th>
                <Th>Store</Th>
                <Th>Hours</Th>
                <Th>Base pay</Th>
                <Th>Overtime</Th>
                <Th>Bonus</Th>
                <Th>Deductions</Th>
                <Th>Net pay</Th>
                <Th>Notes</Th>
                <Th></Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <Td className="min-w-[165px]">
                    <Select
                      value={row.employeeId}
                      onChange={(e) => updateRow(row.key, { employeeId: e.target.value })}
                      className="h-8 text-xs"
                      aria-label="Employee"
                    >
                      <option value="">Select employee…</option>
                      {employees.map((emp) => (
                        <option key={emp.id} value={emp.id}>
                          {emp.name}
                        </option>
                      ))}
                    </Select>
                  </Td>
                  <Td className="min-w-[155px]">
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
                  <Td className="w-20">
                    <Input
                      value={row.hours}
                      onChange={(e) => updateRow(row.key, { hours: e.target.value })}
                      placeholder="0"
                      inputMode="decimal"
                      className="h-8 text-xs"
                    />
                  </Td>
                  <Td className="w-24">
                    <Input
                      value={row.regular}
                      onChange={(e) => updateRow(row.key, { regular: e.target.value })}
                      placeholder="0.00"
                      inputMode="decimal"
                      className="h-8 text-xs"
                    />
                  </Td>
                  <Td className="w-24">
                    <Input
                      value={row.overtime}
                      onChange={(e) => updateRow(row.key, { overtime: e.target.value })}
                      placeholder="0.00"
                      inputMode="decimal"
                      className="h-8 text-xs"
                    />
                  </Td>
                  <Td className="w-24">
                    <Input
                      value={row.bonus}
                      onChange={(e) => updateRow(row.key, { bonus: e.target.value })}
                      placeholder="0.00"
                      inputMode="decimal"
                      className="h-8 text-xs"
                    />
                  </Td>
                  <Td className="w-24">
                    <Input
                      value={row.deductions}
                      onChange={(e) => updateRow(row.key, { deductions: e.target.value })}
                      placeholder="0.00"
                      inputMode="decimal"
                      className="h-8 text-xs"
                    />
                  </Td>
                  <Td className="w-28">
                    <Input
                      value={row.net}
                      onChange={(e) => updateRow(row.key, { net: e.target.value })}
                      placeholder="0.00"
                      inputMode="decimal"
                      className="h-8 text-xs font-medium"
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
