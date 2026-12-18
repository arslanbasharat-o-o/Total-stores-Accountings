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
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div aria-label="Cash entry type" className="flex gap-1">
          <Button
            type="button"
            variant={view === "uses" ? "secondary" : "ghost"}
            aria-pressed={view === "uses"}
            onClick={() => setView("uses")}
          >
            Cash use
          </Button>
          <Button
            type="button"
            variant={view === "references" ? "secondary" : "ghost"}
            aria-pressed={view === "references"}
            onClick={() => setView("references")}
          >
            Transaction references
          </Button>
        </div>
        {!disabled && (
          <Button type="button" variant="secondary" onClick={add}>
            <Plus className="h-4 w-4" />
            Add line
          </Button>
        )}
      </div>
      {lines
        .filter((l) => (l.type === "REFERENCE") === (view === "references"))
        .map((line) => {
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
          return (
            <div
              key={line.id}
              className="space-y-3 rounded-lg border border-border p-3"
            >
              <div className="grid gap-3 sm:grid-cols-2">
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
                    inputMode="decimal"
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
                      value={line.loanId}
                      disabled={locked}
                      onChange={(e) =>
                        update(line.id, { loanId: e.target.value })
                      }
                    >
                      <option value="">Choose a loan</option>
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
                      value={line.category}
                      disabled={locked}
                      onChange={(e) =>
                        update(line.id, { category: e.target.value })
                      }
                    />
                  </Field>
                )}
              </div>
              {receipts.length > 0 && (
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
              )}
              <Field
                label={
                  line.type === "REFERENCE" ? "Memo (optional)" : "Description"
                }
              >
                <Textarea
                  rows={2}
                  value={line.memo}
                  disabled={locked}
                  onChange={(e) => update(line.id, { memo: e.target.value })}
                />
              </Field>
              {!locked && (
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label="Remove cash line"
                    onClick={() =>
                      onChange(lines.filter((l) => l.id !== line.id))
                    }
                  >
                    <Trash2 className="h-4 w-4" />
                    Remove
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      {!lines.some(
        (l) => (l.type === "REFERENCE") === (view === "references"),
      ) && (
        <p className="py-3 text-sm text-muted-foreground">
          {view === "references"
            ? "No transaction references"
            : "No cash movements"}
        </p>
      )}
    </div>
  );
}
