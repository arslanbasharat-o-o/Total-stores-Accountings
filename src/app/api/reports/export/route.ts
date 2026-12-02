import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, searchParams, intParam, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { currentPeriod, formatDateRangeLabel, periodLabel, resolveDateBounds } from "@/lib/dates";
import { getAgingReport, getExpenseMatrix, getMonthlyExpenseComparison, getPayableReportRows, getStoreFinancialProfile } from "@/server/services/reports";
import {
  buildAgingWorkbook,
  buildMatrixWorkbook,
  buildPayablesWorkbook,
  buildReportPdf,
  buildTableWorkbook,
  exportFileName,
} from "@/server/services/exports";
import { formatDate } from "@/lib/dates";
import { formatCents } from "@/lib/money";

export const runtime = "nodejs";

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.REPORT_EXPORT);
  const params = searchParams(req);
  if (!params.companyId) throw new ApiError(400, "companyId is required", "invalid");
  const now = currentPeriod();
  const { from, to } = resolveDateBounds(params.from, params.to);
  const anchor = to ?? from;
  const year = params.year ? intParam(params.year, now.year) : anchor ? anchor.getFullYear() : now.year;
  const month = params.month ? intParam(params.month, now.month) : anchor ? anchor.getMonth() + 1 : now.month;
  const period = from && to ? formatDateRangeLabel(from, to) : periodLabel(year, month);
  const filters = {
    companyId: params.companyId,
    state: params.state,
    storeId: params.storeId,
    categoryId: params.categoryId,
    year,
    month,
    from,
    to,
  };

  let buffer: Buffer;
  let fileName: string;
  const asPdf = params.format === "pdf";
  if (params.type === "aging") {
    const data = await getAgingReport(user, filters);
    if (asPdf) {
      buffer = await buildReportPdf({
        title: "Accounts Payable Aging",
        subtitle: `As at ${period} | Generated ${formatDate(new Date())}`,
        headers: ["Store", ...data.buckets.map((bucket) => bucket.label), "Outstanding", "Overdue items"],
        rows: [
          ...data.rows.map((row) => [row.storeName, ...data.buckets.map((bucket) => formatCents(row.buckets[bucket.key] ?? 0)), formatCents(row.total), row.months]),
          ["TOTAL", ...data.buckets.map((bucket) => formatCents(data.totals[bucket.key] ?? 0)), formatCents(data.totals.total ?? 0), data.rows.reduce((sum, row) => sum + row.months, 0)],
        ],
      });
    } else {
      buffer = await buildAgingWorkbook({ rows: data.rows, totals: data.totals, buckets: data.buckets, period });
    }
    fileName = exportFileName("aging", period, asPdf ? "pdf" : "xlsx");
  } else if (params.type === "matrix") {
    const data = await getExpenseMatrix(user, filters);
    if (asPdf) {
      const headers = ["Store", ...data.columns.flatMap((column) => [`${column.label} total`, `${column.label} verified`]), "Grand total", "Grand verified", "Outstanding"];
      buffer = await buildReportPdf({
        title: "Expense Matrix",
        subtitle: `${period} | Generated ${formatDate(new Date())}`,
        headers,
        rows: [
          ...data.rows.map((row) => [row.storeName, ...data.columns.flatMap((column) => [formatCents(row.cells[column.key]?.total ?? 0), formatCents(row.cells[column.key]?.verified ?? 0)]), formatCents(row.totals.total), formatCents(row.totals.verified), formatCents(row.totals.outstanding)]),
          ["TOTAL", ...data.columns.flatMap((column) => [formatCents(data.columnTotals[column.key]?.total ?? 0), formatCents(data.columnTotals[column.key]?.verified ?? 0)]), formatCents(data.grand.total), formatCents(data.grand.verified), formatCents(data.grand.outstanding)],
        ],
      });
    } else {
      buffer = await buildMatrixWorkbook({ rows: data.rows, columns: data.columns, columnTotals: data.columnTotals, grand: data.grand, period });
    }
    fileName = exportFileName("expense-matrix", period, asPdf ? "pdf" : "xlsx");
  } else if (params.type === "comparison") {
    const data = await getMonthlyExpenseComparison(user, params.companyId, year, month, {
      state: params.state,
      storeId: params.storeId,
    });
    const headers = ["Period", "Total", "Paid", "Verified", "Outstanding"];
    const rows = data.rows.map((row) => [row.label, formatCents(row.total), formatCents(row.paid), formatCents(row.verified), formatCents(row.outstanding)]);
    if (asPdf) {
      buffer = await buildReportPdf({ title: "Monthly Expense Comparison", subtitle: `Generated ${formatDate(new Date())}`, headers, rows });
    } else {
      buffer = await buildTableWorkbook({ title: "Monthly Expense Comparison", subtitle: `Generated ${formatDate(new Date())}`, sheetName: "Comparison", headers, rows });
    }
    fileName = exportFileName("monthly-comparison", period, asPdf ? "pdf" : "xlsx");
  } else if (params.type === "store") {
    if (!params.storeId) throw new ApiError(400, "storeId is required", "invalid");
    const data = await getStoreFinancialProfile(user, params.storeId);
    if (!data) throw new ApiError(404, "Store not found", "not_found");
    const headers = ["Item", "Value"];
    const rows: (string | number)[][] = [
      ["Store", data.store.name],
      ["Manager", data.store.manager?.name ?? "Not set"],
      ["Location", [data.store.city, data.store.state].filter(Boolean).join(", ") || "Not set"],
      ["Status", data.store.status],
      ["Bills in report", data.summary.payableCount],
      ["Outstanding", formatCents(data.summary.outstandingCents)],
      ["Overdue", formatCents(data.summary.overdueCents)],
      ["Overdue bills", data.summary.overdueCount],
      ["Payments recorded", formatCents(data.summary.recordedCents)],
      ["Bank verified", formatCents(data.summary.verifiedCents)],
      ...data.monthly.map((row) => [`Payables ${row.key}`, formatCents(row.value)]),
    ];
    const title = `${data.store.name} Store Profile`;
    const subtitle = `Generated ${formatDate(new Date())}`;
    if (asPdf) buffer = await buildReportPdf({ title, subtitle, headers, rows });
    else buffer = await buildTableWorkbook({ title, subtitle, sheetName: "Store Profile", headers, rows });
    fileName = exportFileName(`store-profile-${data.store.name}`, period, asPdf ? "pdf" : "xlsx");
  } else {
    const rows = await getPayableReportRows(user, { ...filters, status: params.status });
    if (asPdf) {
      buffer = await buildReportPdf({
        title: "Payables",
        subtitle: `${period} | ${params.storeId ? "Single store" : "All stores"} | Generated ${formatDate(new Date())}`,
        headers: ["Store", "Category", "Payee", "Description", "Period", "Due date", "Total", "Paid", "Outstanding", "Status"],
        rows: rows.map((row) => [row.storeName, row.category, row.employee ?? row.vendor ?? "", row.description, row.billingPeriod, formatDate(row.dueDate), formatCents(row.totalAmountCents), formatCents(row.paidCents), formatCents(row.outstandingCents), row.status]),
      });
    } else {
      buffer = await buildPayablesWorkbook({ rows, period, filtersSummary: params.storeId ? "Single store" : "All stores" });
    }
    fileName = exportFileName("payables", period, asPdf ? "pdf" : "xlsx");
  }

  return new NextResponse(buffer as unknown as BodyInit, {
    headers: {
      "Content-Type": asPdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Content-Length": String(buffer.length),
    },
  });
});
