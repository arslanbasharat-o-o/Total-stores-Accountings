"use client";
import * as React from "react";
import { api } from "@/lib/client";
import { toDateInput } from "@/lib/dates";
import { formatCents } from "@/lib/money";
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
} from "@/components/ui";
export interface CashStoreLedger {
  storeId: string;
  storeName: string;
  opening: {
    date: string;
    amountCents: number;
    notes: string;
    version: number;
  } | null;
  expectedCents: number | null;
  movementCents: number;
  latestCountCents: number | null;
  latestCountDate: string | null;
  varianceCents: number | null;
  loans: {
    id: string;
    person: string;
    date: string;
    amountCents: number;
    remainingCents: number;
  }[];
}
export function CashLedgerOverview({
  summaries,
  companyId,
  canManage,
  asOf,
  onSaved,
  storeId,
}: {
  summaries: CashStoreLedger[];
  companyId?: string;
  canManage: boolean;
  asOf: string;
  onSaved: () => void;
  storeId: string;
}) {
  const [open, setOpen] = React.useState(false),
    [busy, setBusy] = React.useState(false),
    [error, setError] = React.useState("");
  const [form, setForm] = React.useState({
    storeId: "",
    date: "",
    amount: "",
    notes: "",
    version: 0,
  });
  const shown = summaries.filter((s) => !storeId || s.storeId === storeId);
  const choose = (id: string) => {
    const s = summaries.find((s) => s.storeId === id);
    setForm({
      storeId: id,
      date: s?.opening?.date ?? asOf,
      amount: ((s?.opening?.amountCents ?? 0) / 100).toFixed(2),
      notes: s?.opening?.notes ?? "",
      version: s?.opening?.version ?? 0,
    });
  };
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await api.post("/api/cash/opening", { ...form, companyId });
      setOpen(false);
      onSaved();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not save opening balance",
      );
    } finally {
      setBusy(false);
    }
  };
  const [collectOpen, setCollectOpen] = React.useState(false);
  const [collection, setCollection] = React.useState({
    storeId: "",
    date: toDateInput(new Date()),
    amount: "",
    person: "",
    notes: "",
    count: "",
  });
  const collect = async () => {
    setBusy(true);
    setError("");
    try {
      const q = new URLSearchParams({
        companyId: companyId ?? "",
        from: collection.date,
        to: collection.date,
      });
      const data = await api.get<{
        reports: { storeId: string; date: string; version: number }[];
      }>(`/api/cash?${q}`);
      const report = data.reports.find(
        (r) => r.storeId === collection.storeId && r.date === collection.date,
      );
      await api.post("/api/cash", {
        companyId,
        storeId: collection.storeId,
        date: collection.date,
        version: report?.version ?? 0,
        action: "collect",
        collectionAmount: collection.amount,
        collector: collection.person,
        notes: collection.notes,
        collectionCount: collection.count,
      });
      setCollectOpen(false);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not record collection");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-medium">Store cash · {asOf}</h2>
        {canManage && companyId && (
          <Button
            variant="secondary"
            onClick={() => {
              choose(storeId || summaries[0]?.storeId || "");
              setError("");
              setOpen(true);
            }}
          >
            Confirm opening balance
          </Button>
        )}
      </div>
      {shown.some((s) => !s.opening) && (
        <Alert tone="warning">
          Confirm an opening balance for each store to establish cash held.
          Imported cash movements alone do not establish physical cash on hand.
        </Alert>
      )}
      <div className="max-h-80 overflow-auto rounded-lg border border-border">
        <Table toolbar={<span className="sr-only">Store balances</span>}>
          <thead>
            <tr>
              <Th>Store</Th>
              <Th align="right">Expected cash held</Th>
              <Th align="right">Latest count</Th>
              <Th>Count date</Th>
              <Th align="right">Count discrepancy</Th>
              <Th align="right">Loans outstanding</Th>
            </tr>
          </thead>
          <tbody>
            {shown.map((s) => (
              <tr key={s.storeId}>
                <Td>{s.storeName}</Td>
                <Td align="right">
                  {s.expectedCents === null
                    ? "Opening needed"
                    : formatCents(s.expectedCents)}
                </Td>
                <Td align="right">
                  {s.latestCountCents === null
                    ? "—"
                    : formatCents(s.latestCountCents)}
                </Td>
                <Td>{s.latestCountDate ?? "—"}</Td>
                <Td align="right">
                  {s.varianceCents === null
                    ? "—"
                    : formatCents(s.varianceCents)}
                </Td>
                <Td align="right">
                  {formatCents(
                    s.loans.reduce((n, l) => n + l.remainingCents, 0),
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
      {canManage && companyId && (
        <div className="flex justify-end">
          <Button
            variant="secondary"
            onClick={() => {
              setCollection({
                storeId: storeId || summaries[0]?.storeId || "",
                date: toDateInput(new Date()),
                amount: "",
                person: "",
                notes: "",
                count: "",
              });
              setError("");
              setCollectOpen(true);
            }}
          >
            Record collection
          </Button>
        </div>
      )}
      <Modal
        open={collectOpen}
        onClose={() => setCollectOpen(false)}
        title="Record collection"
      >
        <div className="space-y-4">
          {error && <Alert tone="error">{error}</Alert>}
          <Field label="Store">
            <Select
              value={collection.storeId}
              disabled={busy}
              onChange={(e) =>
                setCollection({ ...collection, storeId: e.target.value })
              }
            >
              {summaries.map((s) => (
                <option key={s.storeId} value={s.storeId}>
                  {s.storeName}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Collection date">
            <DatePicker
              value={collection.date}
              disabled={busy}
              onChange={(date) =>
                date && setCollection({ ...collection, date })
              }
            />
          </Field>
          <Field label="Amount collected">
            <Input
              inputMode="decimal"
              disabled={busy}
              value={collection.amount}
              onChange={(e) =>
                setCollection({ ...collection, amount: e.target.value })
              }
            />
          </Field>
          <Field label="Collected by">
            <Input
              disabled={busy}
              value={collection.person}
              onChange={(e) =>
                setCollection({ ...collection, person: e.target.value })
              }
            />
          </Field>
          <Field label="Physical closing count after collection">
            <Input
              inputMode="decimal"
              disabled={busy}
              value={collection.count}
              onChange={(e) =>
                setCollection({ ...collection, count: e.target.value })
              }
            />
          </Field>
          <Field label="Collection details">
            <Textarea
              disabled={busy}
              value={collection.notes}
              onChange={(e) =>
                setCollection({ ...collection, notes: e.target.value })
              }
            />
          </Field>
          <div className="flex justify-end">
            <Button
              disabled={busy}
              loading={busy}
              onClick={() => void collect()}
            >
              Record collection
            </Button>
          </div>
        </div>
      </Modal>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Confirm opening balance"
      >
        <div className="space-y-4">
          {error && <Alert tone="error">{error}</Alert>}
          <Field label="Store">
            <Select
              disabled={busy}
              value={form.storeId}
              onChange={(e) => choose(e.target.value)}
            >
              {summaries.map((s) => (
                <option key={s.storeId} value={s.storeId}>
                  {s.storeName}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Opening date (start of day)">
            <DatePicker
              value={form.date}
              onChange={(date) => date && setForm({ ...form, date })}
              disabled={busy}
            />
          </Field>
          <Field label="Confirmed physical cash">
            <Input
              inputMode="decimal"
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
              disabled={busy}
            />
          </Field>
          <Field label="Confirmation / correction reason">
            <Textarea
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              disabled={busy}
            />
          </Field>
          <Alert>
            Reports before the opening date remain historical. Cash movements on
            and after that date are added to this opening amount.
          </Alert>
          <div className="flex justify-end">
            <Button onClick={() => void save()} disabled={busy} loading={busy}>
              Confirm balance
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
