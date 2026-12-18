import { NextResponse } from "next/server";
import {
  type Actor,
  getCash,
  parseCashQueryPeriod,
} from "@/server/services/cash";
import {
  cashEntryDelta,
  cashReportDelta,
  readCashEntries,
} from "@/lib/cash-ledger";

export async function exportCash(actor: Actor, search: URLSearchParams) {
  const data = await getCash(
    actor,
    search.get("companyId") || undefined,
    parseCashQueryPeriod(search),
  );
  const rows: unknown[][] = [
    [
      "Store",
      "Date",
      "Row type",
      "Amount",
      "Category",
      "Description",
      "Person",
      "Transaction number",
      "Cash treatment",
      "Loan reference",
      "Receipt labels",
      "Receipt files",
      "Status",
      "Expected closing cash",
      "Physical count",
      "Discrepancy",
      "Recorded by",
      "Cash movement",
    ],
  ];
  const major = (v: number | null | undefined) =>
    v == null ? "" : (v / 100).toFixed(2);
  const storeId = search.get("storeId"),
    status = search.get("status"),
    query = search.get("search")?.trim().toLowerCase();
  const openingByStore = new Map(
    data.ledger.map((s) => [s.storeId, s.opening]),
  );
  for (const s of data.ledger.filter(
    (s) => !storeId || s.storeId === storeId,
  )) {
    const periodReports = data.reports.filter(
      (r) =>
        r.storeId === s.storeId &&
        s.opening &&
        r.date >= s.opening.date &&
        r.date <= data.asOf,
    );
    const periodMovement = periodReports.reduce(
      (n, r) => n + cashReportDelta(r),
      0,
    );
    const carried =
      s.expectedCents === null ? null : s.expectedCents - periodMovement;
    const firstDate = periodReports.map((r) => r.date).sort()[0] ?? data.asOf;
    rows.push([
      s.storeName,
      firstDate,
      "PERIOD_OPENING",
      major(carried),
      "",
      s.opening
        ? `Confirmed opening ${s.opening.date}: ${major(s.opening.amountCents)}; includes prior-period movements. ${s.opening.notes}`
        : "Opening balance not confirmed",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      major(carried),
    ]);
  }
  for (const r of data.reports) {
    if (storeId && r.storeId !== storeId) continue;
    if (
      status === "VERIFIED_OR_PICKED_UP" &&
      !["VERIFIED", "PICKED_UP"].includes(r.verificationStatus)
    )
      continue;
    if (
      status &&
      status !== "all" &&
      status !== "VERIFIED_OR_PICKED_UP" &&
      r.verificationStatus !== status
    )
      continue;
    if (
      query &&
      !`${r.store.name} ${r.date} ${r.updatedBy} ${r.notes}`
        .toLowerCase()
        .includes(query)
    )
      continue;
    const tail = [
      r.receipts.map((v) => v.label).join("; "),
      r.receipts.map((v) => v.fileName).join("; "),
      r.verificationStatus,
      major(r.expectedCents),
      major(r.countedCents),
      major(r.varianceCents),
      r.updatedBy,
    ];
    const received = r.posExpectedCents ?? r.cashCents;
    const opening = openingByStore.get(r.storeId);
    const inLedger = Boolean(
      opening && r.date >= opening.date && r.date <= data.asOf,
    );
    rows.push([
      r.store.name,
      r.date,
      r.posExpectedCents == null ? "MANUAL_RECEIPTS" : "POS_NET_CASH",
      major(received),
      "",
      r.notes,
      "",
      "",
      "",
      "",
      ...tail,
      inLedger ? major(received) : "",
    ]);
    for (const e of readCashEntries(r.entries))
      rows.push([
        r.store.name,
        r.date,
        e.type,
        major(e.amountCents),
        e.category,
        e.memo,
        e.person,
        e.reference,
        e.treatment,
        e.loanId,
        r.receipts
          .filter((v) => v.id === e.receiptId)
          .map((v) => v.label)
          .join("; "),
        r.receipts
          .filter((v) => v.id === e.receiptId)
          .map((v) => v.fileName)
          .join("; "),
        ...tail.slice(2),
        inLedger ? major(cashEntryDelta(e)) : "",
      ]);
    if (!r.ledgerVersion) {
      for (const [kind, amount] of [
        ["LEGACY_OWNER_CASH", r.adnanCents],
        ["LEGACY_EMPLOYEE_CASH", r.employeeCents],
        ["LEGACY_EXPENSE", r.expenseCents],
      ] as const)
        if (amount)
          rows.push([
            r.store.name,
            r.date,
            kind,
            major(amount),
            "",
            r.notes,
            "",
            "",
            "",
            "",
            ...tail,
            inLedger ? major(-amount) : "",
          ]);
      if (r.pickedUpAt || r.verificationStatus === "PICKED_UP")
        rows.push([
          r.store.name,
          r.date,
          "LEGACY_PICKUP",
          major(received - r.adnanCents - r.employeeCents - r.expenseCents),
          "",
          "Historical settled daily report",
          "",
          "",
          "",
          "",
          ...tail,
          inLedger
            ? major(
                -(received - r.adnanCents - r.employeeCents - r.expenseCents),
              )
            : "",
        ]);
    }
  }
  // Quotes alone do not prevent spreadsheet formula execution.
  const cell = (value: unknown) => {
    let s = String(value ?? "");
    if (/^[\s]*[=+@-]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  return new NextResponse(
    "\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\r\n"),
    {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="cash-detail.csv"',
        "Cache-Control": "private, no-store",
      },
    },
  );
}
