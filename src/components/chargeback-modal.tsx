"use client";

import * as React from "react";
import { api, formatApiError } from "@/lib/client";
import { parseAmountToCents } from "@/lib/money";
import { toDateInput } from "@/lib/dates";
import { PeriodPicker } from "@/components/period-picker";
import { Alert, Button, DatePicker, Field, Input, Modal, Select, Textarea, toast } from "@/components/ui";

export interface ChargebackEmployeeOption {
  id: string;
  name: string;
  state?: string | null;
  employeeNumber?: string;
}

export function ChargebackModal({
  open,
  onClose,
  onDone,
  companyId,
  employees,
  defaultYear,
  defaultMonth,
}: {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  companyId: string;
  employees: ChargebackEmployeeOption[];
  defaultYear: number;
  defaultMonth: number;
}) {
  const [employeeId, setEmployeeId] = React.useState("");
  const [amount, setAmount] = React.useState("");
  const [chargebackDate, setChargebackDate] = React.useState(toDateInput(new Date()));
  const [year, setYear] = React.useState(defaultYear);
  const [month, setMonth] = React.useState(defaultMonth);
  const [reason, setReason] = React.useState("");
  const [reference, setReference] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setEmployeeId("");
    setAmount("");
    setChargebackDate(toDateInput(new Date()));
    setYear(defaultYear);
    setMonth(defaultMonth);
    setReason("");
    setReference("");
    setNotes("");
    setError(null);
  }, [open, defaultYear, defaultMonth]);

  const selected = employees.find((employee) => employee.id === employeeId) ?? null;

  const submit = async () => {
    setError(null);
    if (!employeeId) return setError("Choose an employee.");
    if (!reason.trim()) return setError("Enter the chargeback reason.");
    let amountCents: number;
    try {
      amountCents = parseAmountToCents(amount);
    } catch (err) {
      return setError(err instanceof Error ? err.message : "Enter a valid amount.");
    }
    if (amountCents <= 0) return setError("Chargeback amount must be greater than $0.00.");
    setSaving(true);
    try {
      await api.post("/api/chargebacks", {
        companyId,
        employeeId,
        amountCents,
        chargebackDate,
        deductionYear: year,
        deductionMonth: month,
        reason: reason.trim(),
        reference: reference.trim() || null,
        notes: notes.trim() || null,
      });
      toast.success("Chargeback added");
      onDone();
      onClose();
    } catch (err) {
      const message = formatApiError(err);
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add chargeback"
      width="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={submit} loading={saving}>
            Save chargeback
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <Alert tone="error">{error}</Alert>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Employee">
            <Select value={employeeId} onChange={(event) => setEmployeeId(event.target.value)}>
              <option value="">Select employee…</option>
              {employees.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.name}
                  {employee.employeeNumber ? ` · ${employee.employeeNumber}` : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Employee state">
            <Input value={selected?.state ?? ""} readOnly placeholder="—" />
          </Field>
          <Field label="Chargeback date">
            <DatePicker value={chargebackDate} onChange={setChargebackDate} required />
          </Field>
          <Field label="Chargeback amount">
            <Input value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" inputMode="decimal" />
          </Field>
          <Field label="Deduction period">
            <PeriodPicker
              year={year}
              month={month}
              allowRange={false}
              compact
              onChange={({ year: nextYear, month: nextMonth }) => {
                setYear(nextYear);
                setMonth(nextMonth);
              }}
            />
          </Field>
          <Field label="Transaction reference" hint="Optional">
            <Input value={reference} onChange={(event) => setReference(event.target.value)} />
          </Field>
        </div>
        <Field label="Reason">
          <Input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="e.g. Recovered sale chargeback" />
        </Field>
        <Field label="Notes" hint="Optional">
          <Textarea value={notes} onChange={(event) => setNotes(event.target.value)} />
        </Field>
        <p className="text-xs text-muted-foreground">New chargebacks start as Pending and only reduce salary once approved.</p>
      </div>
    </Modal>
  );
}