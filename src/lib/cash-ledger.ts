import { MAX_AMOUNT_CENTS, parseAmountToCents } from "@/lib/money";

export const CASH_ENTRY_TYPES = [
  "EXPENSE",
  "LOAN",
  "REPAYMENT",
  "REFERENCE",
  "COLLECTION",
  "WITHDRAWAL",
] as const;
export type CashEntryType = (typeof CASH_ENTRY_TYPES)[number];
export interface CashEntry {
  id: string;
  type: CashEntryType;
  amountCents: number;
  memo: string;
  category: string;
  person: string;
  reference: string;
  treatment: "IDENTIFY_ONLY" | "NO_CASH_RECEIVED" | "CASH_PAID";
  loanId: string;
  receiptId?: string;
}
export function readCashEntries(value: unknown): CashEntry[] {
  return Array.isArray(value) ? (value as CashEntry[]) : [];
}
export function parseCashEntries(value: unknown): CashEntry[] {
  if (!Array.isArray(value) || value.length > 100)
    throw new Error("Enter at most 100 cash lines per report");
  const ids = new Set<string>();
  return value.map((item) => {
    if (!item || typeof item !== "object")
      throw new Error("Enter a valid cash line");
    const r = item as Record<string, unknown>;
    const text = (key: string, max = 500) => {
      if (r[key] !== undefined && typeof r[key] !== "string")
        throw new Error("Enter valid cash line details");
      const v = String(r[key] ?? "").trim();
      if (v.length > max) throw new Error(`Cash line ${key} is too long`);
      return v;
    };
    const id = text("id", 80);
    if (!/^[a-zA-Z0-9_-]{8,80}$/.test(id) || ids.has(id))
      throw new Error("Cash lines need unique identifiers");
    ids.add(id);
    const type = text("type") as CashEntryType;
    if (!CASH_ENTRY_TYPES.includes(type))
      throw new Error("Choose a cash line type");
    if (typeof r.amount !== "string")
      throw new Error("Enter the cash line amount");
    const amountCents = parseAmountToCents(r.amount);
    if (amountCents <= 0 || amountCents > MAX_AMOUNT_CENTS)
      throw new Error("Cash line amounts must be positive");
    const memo = text("memo"),
      person = text("person", 120),
      reference = text("reference", 120),
      loanId = text("loanId", 80);
    const treatment = (text("treatment") ||
      "IDENTIFY_ONLY") as CashEntry["treatment"];
    if (!["IDENTIFY_ONLY", "NO_CASH_RECEIVED", "CASH_PAID"].includes(treatment))
      throw new Error("Choose how the transaction affected physical cash");
    if (type === "REFERENCE" && !reference)
      throw new Error("Enter the transaction number");
    if (type !== "REFERENCE" && !memo)
      throw new Error("Describe each cash movement");
    if ((type === "LOAN" || type === "COLLECTION") && !person)
      throw new Error("Name the person receiving the cash");
    if (type === "REPAYMENT" && !loanId)
      throw new Error("Choose the loan being repaid");
    return {
      id,
      type,
      amountCents,
      memo,
      person,
      reference,
      loanId,
      receiptId: text("receiptId", 80),
      treatment,
      category: text("category", 120),
    };
  });
}
export function cashEntryDelta(entry: CashEntry): number {
  if (entry.type === "REPAYMENT") return entry.amountCents;
  if (entry.type === "REFERENCE" && entry.treatment === "IDENTIFY_ONLY")
    return 0;
  return -entry.amountCents;
}
export interface LedgerReport {
  id: string;
  storeId: string;
  date: string;
  cashCents: number;
  posExpectedCents: number | null;
  adnanCents: number;
  employeeCents: number;
  expenseCents: number;
  countedCents: number | null;
  entries: unknown;
  ledgerVersion: number;
  pickedUpAt: unknown;
  verificationStatus: string;
}
export function cashReportDelta(r: LedgerReport): number {
  const received = r.posExpectedCents ?? r.cashCents;
  if (r.ledgerVersion > 0)
    return (
      received +
      readCashEntries(r.entries).reduce((n, e) => n + cashEntryDelta(e), 0)
    );
  const daily = received - r.adnanCents - r.employeeCents - r.expenseCents;
  return r.pickedUpAt || r.verificationStatus === "PICKED_UP" ? 0 : daily;
}
export function buildCashLedger(
  reports: LedgerReport[],
  openings: {
    storeId: string;
    date: string;
    amountCents: number;
    version: number;
    notes: string;
  }[],
  stores: { id: string; name: string }[],
  asOf: string,
) {
  const byReport = new Map<
    string,
    { expectedCents: number | null; varianceCents: number | null }
  >();
  const summaries = stores.map((store) => {
    const opening =
      openings.find((o) => o.storeId === store.id && o.date <= asOf) ?? null;
    let expected = opening?.amountCents ?? 0;
    let latestCount: number | null = null;
    let latestCountDate: string | null = null;
    let latestVariance: number | null = null;
    const loans: {
      id: string;
      person: string;
      date: string;
      amountCents: number;
      remainingCents: number;
    }[] = [];
    for (const r of reports
      .filter((r) => r.storeId === store.id && r.date <= asOf)
      .sort((a, b) => a.date.localeCompare(b.date))) {
      const inLedger = !opening || r.date >= opening.date;
      if (inLedger) expected += cashReportDelta(r);
      if (!Number.isSafeInteger(expected))
        throw new Error("Cash ledger balance is out of range");
      const variance =
        opening && inLedger && r.ledgerVersion > 0 && r.countedCents !== null
          ? r.countedCents - expected
          : null;
      byReport.set(r.id, {
        expectedCents: opening && inLedger ? expected : null,
        varianceCents: variance,
      });
      if (inLedger && r.ledgerVersion > 0 && r.countedCents !== null) {
        latestCount = r.countedCents;
        latestCountDate = r.date;
        latestVariance = variance;
      }
      for (const e of readCashEntries(r.entries)) {
        if (e.type === "LOAN")
          loans.push({
            id: e.id,
            person: e.person,
            date: r.date,
            amountCents: e.amountCents,
            remainingCents: e.amountCents,
          });
      }
    }
    for (const r of reports.filter(
      (r) => r.storeId === store.id && r.date <= asOf,
    ))
      for (const e of readCashEntries(r.entries)) {
        if (e.type === "REPAYMENT") {
          const loan = loans.find((l) => l.id === e.loanId);
          if (loan) loan.remainingCents -= e.amountCents;
        }
      }
    return {
      storeId: store.id,
      storeName: store.name,
      opening,
      expectedCents: opening ? expected : null,
      movementCents: expected - (opening?.amountCents ?? 0),
      latestCountCents: latestCount,
      latestCountDate,
      varianceCents: latestVariance,
      loans: loans.filter((l) => l.remainingCents > 0),
    };
  });
  return { summaries, byReport };
}
