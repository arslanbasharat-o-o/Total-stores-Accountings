"use client";
import * as React from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { formatCents, parseAmountToCents } from "@/lib/money";
import type { CashEntry, CashEntryType } from "@/lib/cash-ledger";

export type CashLineDraft = Omit<CashEntry, "amountCents"> & { amount: string };

export function entryDraft(entry: CashEntry): CashLineDraft {
  const { amountCents, ...rest } = entry;
  return { ...rest, amount: (amountCents / 100).toFixed(2) };
}

const TYPE_LABELS: Record<CashEntryType, string> = {
  EXPENSE: "Expense",
  LOAN: "Employee loan",
  REPAYMENT: "Loan repayment",
  WITHDRAWAL: "Other withdrawal",
  COLLECTION: "Cash collection",
  REFERENCE: "Transaction reference",
};

export function CashLedgerEditor({
  lines,
  onChange,
  disabled,
  canCollect,
  loans,
  receipts,
}: {
  lines: CashLineDraft[];
  onChange: (lines: CashLineDraft[]) => void;
  disabled: boolean;
  canCollect: boolean;
  loans: { id: string; person: string; remainingCents: number }[];
  receipts: { id: string; label: string; fileName: string }[];
}) {
  const [view, setView] = React.useState<"uses" | "references">("uses");

  const useCount = lines.filter((l) => l.type !== "REFERENCE").length;
  const refCount = lines.filter((l) => l.type === "REFERENCE").length;

  const update = (id: string, patch: Partial<CashLineDraft>) =>
    onChange(lines.map((l) => (l.id === id ? { ...l, ...patch } : l)));

  const add = () =>
    onChange([
      ...lines,
      {
        id: crypto.randomUUID(),
        type: view === "references" ? "REFERENCE" : "EXPENSE",
        amount: "",
        memo: "",
        person: "",
        category: "",
        reference: "",
        treatment: "IDENTIFY_ONLY",
        loanId: "",
      },
    ]);

  const options: [CashEntryType, string][] = [
    ["EXPENSE", "Expense"],
    ["LOAN", "Employee loan"],
    ["REPAYMENT", "Loan repayment"],
    ["WITHDRAWAL", "Other withdrawal"],
    ...(canCollect
      ? [["COLLECTION", "Cash collection"] as [CashEntryType, string]]
      : []),
  ];

  const visibleLines = lines.filter(
    (l) => (l.type === "REFERENCE") === (view === "references"),
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Cash entry type"
          className="inline-flex rounded-lg border border-border bg-muted/40 p-1"
        >
          <Button
            type="button"
            size="sm"
            variant={view === "uses" ? "secondary" : "ghost"}
            className="h-8 px-3 text-xs"
            aria-pressed={view === "uses"}
            onClick={() => setView("uses")}
          >
            {useCount > 0 ? `Cash use (${useCount})` : "Cash use"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={view === "references" ? "secondary" : "ghost"}
            className="h-8 px-3 text-xs"
            aria-pressed={view === "references"}
            onClick={() => setView("references")}
          >
            {refCount > 0
              ? `Transaction references (${refCount})`
              : "Transaction references"}
          </Button>
        </div>
        {!disabled && (
          <Button type="button" size="sm" variant="secondary" onClick={add}>
            <Plus className="h-4 w-4" />
            Add line
          </Button>
        )}
      </div>

      {visibleLines.map((line) => {
        const locked =
          disabled || (line.type === "COLLECTION" && !canCollect);
        const loanChoices = [
          ...loans,
          ...lines
            .filter(
              (l) => l.type === "LOAN" && !loans.some((p) => p.id === l.id),
            )
            .map((l) => ({
              id: l.id,
              person: l.person,
              remainingCents: (() => {
                try {
                  return parseAmountToCents(l.amount);
                } catch {
                  return 0;
                }
              })(),
            })),
        ];

        const receiptField =
          receipts.length > 0 ? (
            <Field label="Receipt">
              <Select
                value={line.receiptId ?? ""}
                disabled={locked}
                onChange={(e) =>
                  update(line.id, { receiptId: e.target.value })
                }
              >
                <option value="">No linked receipt</option>
                {receipts.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label || r.fileName}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null;

        return (
          <div
            key={line.id}
            className="space-y-3 rounded-lg border border-border bg-muted/15 p-3.5"
          >
            <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-2">
              <span className="text-xs font-medium text-foreground">
                {TYPE_LABELS[line.type]}
              </span>
              {!locked && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-8 px-2 text-xs text-muted-foreground hover:text-danger"
                  aria-label="Remove cash line"
                  onClick={() =>
                    onChange(lines.filter((l) => l.id !== line.id))
                  }
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Remove
                </Button>
              )}
            </div>

            <div
              className={
                !receiptField &&
                (line.type === "EXPENSE" || line.type === "REFERENCE")
                  ? "grid gap-3 sm:grid-cols-3"
                  : "grid gap-3 sm:grid-cols-2"
              }
            >
              {line.type !== "REFERENCE" ? (
                <Field label="Movement">
                  <Select
                    value={line.type}
                    disabled={locked}
                    onChange={(e) =>
                      update(line.id, {
                        type: e.target.value as CashEntryType,
                      })
                    }
                  >
                    {!canCollect && line.type === "COLLECTION" && (
                      <option value="COLLECTION">Cash collection</option>
                    )}
                    {options.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : (
                <Field label="Transaction number">
                  <Input
                    required
                    placeholder="e.g. POS transaction ID"
                    value={line.reference}
                    disabled={locked}
                    onChange={(e) =>
                      update(line.id, { reference: e.target.value })
                    }
                  />
                </Field>
              )}

              <Field label="Amount">
                <Input
                  required
                  inputMode="decimal"
                  placeholder="0.00"
                  value={line.amount}
                  disabled={locked}
                  onChange={(e) =>
                    update(line.id, { amount: e.target.value })
                  }
                />
              </Field>

              {line.type === "REFERENCE" && (
                <Field label="Cash treatment">
                  <Select
                    value={line.treatment}
                    disabled={locked}
                    onChange={(e) =>
                      update(line.id, {
                        treatment: e.target.value as CashEntry["treatment"],
                      })
                    }
                  >
                    <option value="IDENTIFY_ONLY">
                      Reference only · no cash adjustment
                    </option>
                    <option value="NO_CASH_RECEIVED">
                      POS shows cash · no physical cash received
                    </option>
                    <option value="CASH_PAID">Physical cash paid out</option>
                  </Select>
                </Field>
              )}

              {line.type === "LOAN" && (
                <Field label="Borrower">
                  <Input
                    required
                    placeholder="Employee name"
                    value={line.person}
                    disabled={locked}
                    onChange={(e) =>
                      update(line.id, { person: e.target.value })
                    }
                  />
                </Field>
              )}

              {line.type === "COLLECTION" && (
                <Field label="Collected by">
                  <Input
                    required
                    placeholder="Collector name"
                    value={line.person}
                    disabled={locked}
                    onChange={(e) =>
                      update(line.id, { person: e.target.value })
                    }
                  />
                </Field>
              )}

              {line.type === "REPAYMENT" && (
                <Field label="Loan">
                  <Select
                    required
                    value={line.loanId}
                    disabled={locked}
                    onChange={(e) =>
                      update(line.id, { loanId: e.target.value })
                    }
                  >
                    <option value="">
                      {loanChoices.length > 0 || line.loanId
                        ? "Choose a loan"
                        : "No open loans for this store"}
                    </option>
                    {line.loanId &&
                      !loanChoices.some((l) => l.id === line.loanId) && (
                        <option value={line.loanId}>
                          Saved loan · {line.loanId.slice(0, 8)}
                        </option>
                      )}
                    {loanChoices.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.person} · {formatCents(l.remainingCents)} remaining
                      </option>
                    ))}
                  </Select>
                </Field>
              )}

              {line.type === "EXPENSE" && (
                <Field label="Category">
                  <Input
                    placeholder="e.g. Supplies"
                    value={line.category}
                    disabled={locked}
                    onChange={(e) =>
                      update(line.id, { category: e.target.value })
                    }
                  />
                </Field>
              )}

              {receiptField}
            </div>

            <Field
              label={
                line.type === "REFERENCE" ? "Memo (optional)" : "Description"
              }
            >
              <Textarea
                rows={2}
                required={line.type !== "REFERENCE"}
                placeholder={
                  line.type === "REFERENCE"
                    ? "Optional context for this transaction"
                    : "Describe what the cash was used for"
                }
                value={line.memo}
                disabled={locked}
                onChange={(e) => update(line.id, { memo: e.target.value })}
              />
            </Field>
          </div>
        );
      })}

      {visibleLines.length === 0 && (
        <div className="rounded-lg border border-dashed border-border px-4 py-5 text-center text-sm text-muted-foreground">
          {view === "references"
            ? "No transaction references added"
            : "No cash movements added"}
        </div>
      )}
    </div>
  );
}
