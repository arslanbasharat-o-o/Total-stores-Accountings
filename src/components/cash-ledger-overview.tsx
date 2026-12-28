"use client";
import * as React from "react";
import { api } from "@/lib/client";
import { formatDate, toDateInput } from "@/lib/dates";
import { formatCents, parseAmountToCents } from "@/lib/money";
import { cn } from "@/lib/utils";
import {
  Alert,
  Button,
  Card,
  CardHeader,
  DatePicker,
  EmptyState,
  Field,
  Input,
  Modal,
  Money,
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
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [form, setForm] = React.useState({
    storeId: "",
    date: "",
    amount: "",
    notes: "",
    version: 0,
  });

  const shown = summaries.filter((s) => !storeId || s.storeId === storeId);

  const choose = (id: string) => {
    const s = summaries.find((item) => item.storeId === id);
    setForm({
      storeId: id,
      date: s?.opening?.date ?? asOf,
      amount: ((s?.opening?.amountCents ?? 0) / 100).toFixed(2),
      notes: s?.opening?.notes ?? "",
      version: s?.opening?.version ?? 0,
    });
  };

  const openOpeningModal = (preferredStoreId?: string) => {
    choose(
      preferredStoreId ||
        storeId ||
        summaries.find((s) => !s.opening)?.storeId ||
        summaries[0]?.storeId ||
        "",
    );
    setError("");
    setOpen(true);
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

  const openCollectModal = (preferredStoreId?: string) => {
    setCollection({
      storeId:
        preferredStoreId ||
        storeId ||
        summaries.find((s) => (s.expectedCents ?? 0) > 0)?.storeId ||
        summaries[0]?.storeId ||
        "",
      date: toDateInput(new Date()),
      amount: "",
      person: "",
      notes: "",
      count: "",
    });
    setError("");
    setCollectOpen(true);
  };

  const selectedCollectStore = summaries.find(
    (s) => s.storeId === collection.storeId,
  );
  let projectedRemaining: number | null = null;
  let projectedCountVariance: number | null = null;
  if (selectedCollectStore?.expectedCents != null) {
    try {
      const collected = collection.amount.trim()
        ? parseAmountToCents(collection.amount)
        : 0;
      projectedRemaining = selectedCollectStore.expectedCents - collected;
      if (collection.count.trim()) {
        projectedCountVariance =
          parseAmountToCents(collection.count) - projectedRemaining;
      }
    } catch {
      /* Validated on submit. */
    }
  }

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
    <Card className="overflow-hidden">
      <CardHeader
        title={`Store balances · ${formatDate(asOf)}`}
        action={
          canManage && companyId ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={!summaries.length}
                onClick={() => openOpeningModal()}
              >
                Confirm opening balance
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={!summaries.length}
                onClick={() => openCollectModal()}
              >
                Record collection
              </Button>
            </div>
          ) : undefined
        }
      />

      {canManage && shown.some((s) => !s.opening) && (
        <div className="border-b border-border px-5 py-3">
          <Alert tone="warning">
            Confirm an opening balance for each store to establish cash held.
            Imported cash movements alone do not establish physical cash on hand.
          </Alert>
        </div>
      )}

      <Table
        sheetTitle="Store balances"
        columnVisibility
        toolbar={
          <span className="text-xs font-medium text-muted-foreground tabular-nums">
            {shown.length} {shown.length === 1 ? "store" : "stores"}
          </span>
        }
        scrollClassName="max-h-80"
        className="min-w-[720px] [&_thead]:sticky [&_thead]:top-0 [&_thead]:z-10 [&_thead_th]:bg-muted"
        empty={
          shown.length === 0 ? (
            <EmptyState title="No store balances found" />
          ) : undefined
        }
      >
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
        {shown.length > 0 && (
          <tbody>
            {shown.map((s) => {
              const openLoanCents = s.loans.reduce(
                (n, l) => n + l.remainingCents,
                0,
              );
              return (
                <tr key={s.storeId} className="transition-colors hover:bg-muted/30">
                  <Td className="whitespace-nowrap font-medium text-foreground">
                    {s.storeName}
                  </Td>
                  <Td align="right">
                    {s.expectedCents === null ? (
                      canManage && companyId ? (
                        <button
                          type="button"
                          onClick={() => openOpeningModal(s.storeId)}
                          className="text-xs font-medium text-warning underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          Confirm opening
                        </button>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          Opening needed
                        </span>
                      )
                    ) : (
                      <Money cents={s.expectedCents} className="font-medium" />
                    )}
                  </Td>
                  <Td align="right">
                    {s.latestCountCents === null ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      <Money cents={s.latestCountCents} />
                    )}
                  </Td>
                  <Td className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                    {s.latestCountDate ? formatDate(s.latestCountDate) : "—"}
                  </Td>
                  <Td align="right">
                    {s.varianceCents === null ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      <Money
                        cents={s.varianceCents}
                        className={cn(
                          s.varianceCents > 0 && "text-warning",
                          s.varianceCents === 0 && "text-muted-foreground",
                        )}
                      />
                    )}
                  </Td>
                  <Td align="right">
                    {openLoanCents > 0 ? (
                      <div className="flex flex-col items-end">
                        <Money cents={openLoanCents} className="font-medium" />
                        <span className="mt-0.5 max-w-[200px] truncate text-xs text-muted-foreground">
                          {s.loans
                            .map((l) => `${l.person} ${formatCents(l.remainingCents)}`)
                            .join(", ")}
                        </span>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </Td>
                </tr>
              );
            })}
          </tbody>
        )}
      </Table>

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

          <div className="grid gap-3 rounded-lg border border-border bg-muted/30 px-3.5 py-2.5 text-xs sm:grid-cols-2">
            <div>
              <span className="text-muted-foreground">Expected cash held</span>
              <p className="mt-0.5 text-sm font-medium tabular-nums text-foreground">
                {selectedCollectStore?.expectedCents == null
                  ? "Opening needed"
                  : formatCents(selectedCollectStore.expectedCents)}
              </p>
            </div>
            <div>
              <span className="text-muted-foreground">
                Remaining after collection
              </span>
              <p
                className={cn(
                  "mt-0.5 text-sm font-medium tabular-nums",
                  projectedRemaining !== null && projectedRemaining < 0
                    ? "text-danger"
                    : "text-foreground",
                )}
              >
                {projectedRemaining == null
                  ? "—"
                  : formatCents(projectedRemaining)}
              </p>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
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
                placeholder="0.00"
                disabled={busy}
                value={collection.amount}
                onChange={(e) =>
                  setCollection({ ...collection, amount: e.target.value })
                }
              />
            </Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Collected by">
              <Input
                placeholder="Collector name"
                disabled={busy}
                value={collection.person}
                onChange={(e) =>
                  setCollection({ ...collection, person: e.target.value })
                }
              />
            </Field>
            <Field
              label="Closing count after collection"
              hint="Required if a count already exists on this date."
            >
              <Input
                inputMode="decimal"
                placeholder="0.00"
                disabled={busy}
                value={collection.count}
                onChange={(e) =>
                  setCollection({ ...collection, count: e.target.value })
                }
              />
            </Field>
          </div>

          {projectedCountVariance !== null && (
            <Alert tone={projectedCountVariance === 0 ? "info" : "warning"}>
              {projectedCountVariance === 0
                ? "Closing count matches remaining cash ($0.00 discrepancy)."
                : `Count discrepancy: ${formatCents(projectedCountVariance)}. Explain the difference in collection details.`}
            </Alert>
          )}

          <Field label="Collection details">
            <Textarea
              rows={2}
              disabled={busy}
              value={collection.notes}
              onChange={(e) =>
                setCollection({ ...collection, notes: e.target.value })
              }
            />
          </Field>
          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setCollectOpen(false)}
            >
              Cancel
            </Button>
            <Button
              disabled={
                busy ||
                selectedCollectStore?.expectedCents == null ||
                (projectedRemaining !== null && projectedRemaining < 0)
              }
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
          <div className="grid gap-3 sm:grid-cols-2">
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
                placeholder="0.00"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
                disabled={busy}
              />
            </Field>
          </div>
          <Field label="Confirmation / correction reason">
            <Textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              disabled={busy}
            />
          </Field>
          <Alert>
            Reports before the opening date remain historical. Cash movements on
            and after that date are added to this opening amount.
          </Alert>
          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button onClick={() => void save()} disabled={busy} loading={busy}>
              Confirm balance
            </Button>
          </div>
        </div>
      </Modal>
    </Card>
  );
}
