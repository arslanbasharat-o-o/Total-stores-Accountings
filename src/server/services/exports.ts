import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { formatDate } from "@/lib/dates";
import { centsToMajorString } from "@/lib/money";
import { STATUS_STYLES } from "@/lib/status";
import { DEFAULT_BRAND_NAME } from "@/lib/branding";
import type { PayableReportRow } from "@/server/services/reports";
import type { MatrixRow } from "@/server/services/reports";

const HEADER_FILL = "FF1C2F4A";
const HEADER_FONT = "FFFFFFFF";

function styleHeader(sheet: ExcelJS.Worksheet, columns: number) {
  const row = sheet.getRow(1);
  row.font = { bold: true, color: { argb: HEADER_FONT }, size: 10 };
  row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEADER_FILL } };
  row.alignment = { vertical: "middle", horizontal: "center" };
  row.height = 24;
  for (let i = 1; i <= columns; i += 1) {
    sheet.getColumn(i).width = Math.max(12, (sheet.getColumn(i).width ?? 10));
  }
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns } };
}

function money(sheet: ExcelJS.Worksheet, column: number) {
  sheet.getColumn(column).numFmt = '"$"#,##0.00';
  sheet.getColumn(column).alignment = { horizontal: "right" };
}

function titleBlock(sheet: ExcelJS.Worksheet, title: string, subtitle: string) {
  sheet.spliceRows(1, 0, [], []);
  sheet.getCell("A1").value = title;
  sheet.getCell("A1").font = { bold: true, size: 16, color: { argb: HEADER_FILL } };
  sheet.getCell("A2").value = subtitle;
  sheet.getCell("A2").font = { italic: true, size: 10, color: { argb: "FF666666" } };
  sheet.mergeCells("A1:F1");
  sheet.mergeCells("A2:F2");
}

export async function buildPayablesWorkbook(input: {
  rows: PayableReportRow[];
  period: string;
  filtersSummary: string;
}) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = DEFAULT_BRAND_NAME;
  workbook.created = new Date();
  const sheet = workbook.addWorksheet("Payables");
  sheet.columns = [
    { header: "Store", key: "storeName", width: 26 },
    { header: "Category", key: "category", width: 18 },
    { header: "Vendor / Employee", key: "payee", width: 28 },
    { header: "Description", key: "description", width: 38 },
    { header: "Billing Period", key: "period", width: 16 },
    { header: "Invoice #", key: "invoice", width: 16 },
    { header: "Due Date", key: "dueDate", width: 13 },
    { header: "Total", key: "total", width: 14 },
    { header: "Marked Paid", key: "paid", width: 14 },
    { header: "Bank Verified", key: "verified", width: 14 },
    { header: "Awaiting Clearance", key: "awaiting", width: 18 },
    { header: "Outstanding", key: "outstanding", width: 14 },
    { header: "Status", key: "status", width: 20 },
    { header: "Days Overdue", key: "overdue", width: 13 },
    { header: "Source", key: "source", width: 12 },
  ];
  for (const row of input.rows) {
    sheet.addRow({
      storeName: row.storeName,
      category: row.category,
      payee: row.employee ?? row.vendor ?? "",
      description: row.description,
      period: row.billingPeriod,
      invoice: row.invoiceNumber ?? "",
      dueDate: formatDate(row.dueDate),
      total: Number(centsToMajorString(row.totalAmountCents)),
      paid: Number(centsToMajorString(row.paidCents)),
      verified: Number(centsToMajorString(row.verifiedCents + row.cashVerifiedCents)),
      awaiting: Number(centsToMajorString(row.awaitingClearanceCents)),
      outstanding: Number(centsToMajorString(row.outstandingCents)),
      status: STATUS_STYLES[row.status]?.label ?? row.status,
      overdue: row.daysOverdue || "",
      source: row.source,
    });
  }
  const totals = {
    total: input.rows.reduce((s, r) => s + r.totalAmountCents, 0),
    paid: input.rows.reduce((s, r) => s + r.paidCents, 0),
    verified: input.rows.reduce((s, r) => s + r.verifiedCents + r.cashVerifiedCents, 0),
    awaiting: input.rows.reduce((s, r) => s + r.awaitingClearanceCents, 0),
    outstanding: input.rows.reduce((s, r) => s + r.outstandingCents, 0),
  };
  const totalRow = sheet.addRow({
    storeName: "TOTAL",
    description: `${input.rows.length} payables`,
    total: Number(centsToMajorString(totals.total)),
    paid: Number(centsToMajorString(totals.paid)),
    verified: Number(centsToMajorString(totals.verified)),
    awaiting: Number(centsToMajorString(totals.awaiting)),
    outstanding: Number(centsToMajorString(totals.outstanding)),
  });
  totalRow.font = { bold: true };
  totalRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8EDF4" } };

  for (const col of [8, 9, 10, 11, 12]) money(sheet, col);
  styleHeader(sheet, 15);
  titleBlock(sheet, `${DEFAULT_BRAND_NAME} - Payables`, `${input.period} · ${input.filtersSummary} · Generated ${formatDate(new Date())}`);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function buildAgingWorkbook(input: {
  rows: { storeName: string; buckets: Record<string, number>; total: number; months: number }[];
  totals: Record<string, number>;
  buckets: { key: string; label: string }[];
  period: string;
}) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Aging");
  sheet.columns = [
    { header: "Store", key: "storeName", width: 28 },
    ...input.buckets.map((b) => ({ header: b.label, key: b.key, width: 15 })),
    { header: "Total Outstanding", key: "total", width: 18 },
    { header: "Overdue Items", key: "months", width: 14 },
  ];
  for (const row of input.rows) {
    const values: Record<string, string | number> = { storeName: row.storeName, months: row.months };
    for (const b of input.buckets) values[b.key] = Number(centsToMajorString(row.buckets[b.key] ?? 0));
    values.total = Number(centsToMajorString(row.total));
    sheet.addRow(values);
  }
  const totalValues: Record<string, string | number> = { storeName: "TOTAL" };
  for (const b of input.buckets) totalValues[b.key] = Number(centsToMajorString(input.totals[b.key] ?? 0));
  totalValues.total = Number(centsToMajorString(input.totals.total ?? 0));
  totalValues.months = input.rows.reduce((s, r) => s + r.months, 0);
  const totalRow = sheet.addRow(totalValues);
  totalRow.font = { bold: true };
  totalRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8EDF4" } };
  for (let i = 2; i <= 2 + input.buckets.length; i += 1) money(sheet, i);
  styleHeader(sheet, 1 + input.buckets.length + 2);
  titleBlock(sheet, `${DEFAULT_BRAND_NAME} - Accounts Payable Aging`, `As at ${input.period}`);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function buildMatrixWorkbook(input: {
  rows: MatrixRow[];
  columns: { key: string; label: string }[];
  columnTotals: Record<string, { total: number; paid: number; verified: number; outstanding: number }>;
  grand: { total: number; paid: number; verified: number; outstanding: number };
  period: string;
}) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Expense Matrix");
  const columns: Partial<ExcelJS.Column>[] = [
    { header: "Store", key: "storeName", width: 26 },
  ];
  for (const column of input.columns) {
    columns.push({ header: `${column.label} - Total`, key: `${column.key}_total`, width: 15 });
    columns.push({ header: `${column.label} - Verified`, key: `${column.key}_verified`, width: 17 });
  }
  columns.push({ header: "Grand Total", key: "grand_total", width: 16 });
  columns.push({ header: "Grand Verified", key: "grand_verified", width: 16 });
  columns.push({ header: "Outstanding", key: "grand_outstanding", width: 16 });
  sheet.columns = columns;

  for (const row of input.rows) {
    const values: Record<string, string | number> = { storeName: row.storeName };
    for (const column of input.columns) {
      const cell = row.cells[column.key];
      values[`${column.key}_total`] = Number(centsToMajorString(cell.total));
      values[`${column.key}_verified`] = Number(centsToMajorString(cell.verified));
    }
    values.grand_total = Number(centsToMajorString(row.totals.total));
    values.grand_verified = Number(centsToMajorString(row.totals.verified));
    values.grand_outstanding = Number(centsToMajorString(row.totals.outstanding));
    sheet.addRow(values);
  }
  const totalValues: Record<string, string | number> = { storeName: "TOTAL" };
  for (const column of input.columns) {
    totalValues[`${column.key}_total`] = Number(centsToMajorString(input.columnTotals[column.key]?.total ?? 0));
    totalValues[`${column.key}_verified`] = Number(centsToMajorString(input.columnTotals[column.key]?.verified ?? 0));
  }
  totalValues.grand_total = Number(centsToMajorString(input.grand.total));
  totalValues.grand_verified = Number(centsToMajorString(input.grand.verified));
  totalValues.grand_outstanding = Number(centsToMajorString(input.grand.outstanding));
  const totalRow = sheet.addRow(totalValues);
  totalRow.font = { bold: true };
  totalRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8EDF4" } };
  for (let i = 2; i <= columns.length; i += 1) money(sheet, i);
  styleHeader(sheet, columns.length);
  titleBlock(sheet, `${DEFAULT_BRAND_NAME} - Expense Matrix`, `${input.period}`);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function buildTableWorkbook(input: {
  title: string;
  subtitle: string;
  sheetName: string;
  headers: string[];
  rows: (string | number)[][];
}) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = DEFAULT_BRAND_NAME;
  workbook.created = new Date();
  const sheet = workbook.addWorksheet(input.sheetName.slice(0, 31));
  sheet.columns = input.headers.map((header, index) => ({
    header,
    key: `column${index + 1}`,
    width: Math.min(42, Math.max(14, header.length + 4, ...input.rows.slice(0, 150).map((row) => String(row[index] ?? "").length + 2))),
  }));
  input.rows.forEach((values) => sheet.addRow(values));
  styleHeader(sheet, input.headers.length);
  sheet.spliceRows(1, 0, [], []);
  sheet.getCell("A1").value = input.title;
  sheet.getCell("A1").font = { bold: true, size: 16, color: { argb: HEADER_FILL } };
  sheet.getCell("A2").value = input.subtitle;
  sheet.getCell("A2").font = { italic: true, size: 10, color: { argb: "FF666666" } };
  if (input.headers.length > 1) {
    sheet.mergeCells(1, 1, 1, input.headers.length);
    sheet.mergeCells(2, 1, 2, input.headers.length);
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function buildReportPdf(input: {
  title: string;
  subtitle: string;
  headers: string[];
  rows: (string | number)[][];
}) {
  const document = await PDFDocument.create();
  const regular = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const pageSize: [number, number] = [1008, 612];
  const margin = 28;
  const tableWidth = pageSize[0] - margin * 2;
  const rowHeight = 22;

  const clean = (value: string | number) => String(value)
    .replace(/[–—]/g, "-").replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/•/g, "|").replace(/…/g, "...")
    .replace(/[^\x20-\x7E]/g, "?");
  const fit = (value: string | number, width: number, fontSize: number) => {
    let text = clean(value);
    while (text.length && regular.widthOfTextAtSize(text, fontSize) > width - 8) text = text.slice(0, -1);
    return text === clean(value) ? text : `${text.slice(0, Math.max(0, text.length - 1))}...`;
  };
  const columnSets: number[][] = [];
  if (input.headers.length <= 14) {
    columnSets.push(input.headers.map((_, index) => index));
  } else {
    const first = 0;
    const summaryStart = input.headers.length - 3;
    const middle = Array.from({ length: summaryStart - 1 }, (_, index) => index + 1);
    for (let start = 0; start < middle.length; start += 10) {
      columnSets.push([first, ...middle.slice(start, start + 10), summaryStart, summaryStart + 1, summaryStart + 2]);
    }
  }
  for (let partIndex = 0; partIndex < columnSets.length; partIndex += 1) {
    const indices = columnSets[partIndex];
    const headers = indices.map((index) => input.headers[index]);
    const cellFont = headers.length > 10 ? 6.5 : 7.5;
    const desiredWidths = headers.map((header, position) => {
      const sourceIndex = indices[position];
      const widest = Math.max(header.length, ...input.rows.slice(0, 200).map((row) => String(row[sourceIndex] ?? "").length));
      return Math.max(5, Math.min(widest, 34));
    });
    const desiredTotal = desiredWidths.reduce((sum, width) => sum + width, 0) || 1;
    const widths = desiredWidths.map((width) => width * tableWidth / desiredTotal);
    let page = document.addPage(pageSize);
    let cursorY = pageSize[1] - 82;
    const drawTitle = () => {
      page.drawText(clean(input.title), { x: margin, y: pageSize[1] - 34, size: 16, font: bold, color: rgb(0.055, 0.078, 0.169) });
      page.drawText(clean(input.subtitle), { x: margin, y: pageSize[1] - 52, size: 8, font: regular, color: rgb(0.482, 0.494, 0.549) });
      if (columnSets.length > 1) page.drawText(`Columns ${partIndex + 1} of ${columnSets.length}`, { x: pageSize[0] - margin - 84, y: pageSize[1] - 52, size: 8, font: regular, color: rgb(0.482, 0.494, 0.549) });
      page.drawText(`Page ${document.getPageCount()}`, { x: pageSize[0] - margin - 42, y: pageSize[1] - 34, size: 8, font: regular, color: rgb(0.482, 0.494, 0.549) });
    };
    const drawHeader = () => {
      let x = margin;
      const y = cursorY - rowHeight;
      page.drawRectangle({ x: margin, y, width: tableWidth, height: rowHeight, color: rgb(0.18, 0.404, 1) });
      headers.forEach((header, index) => {
        page.drawText(fit(header, widths[index], cellFont), { x: x + 4, y: y + 7, size: cellFont, font: bold, color: rgb(1, 1, 1) });
        x += widths[index];
      });
      cursorY = y;
    };
    drawTitle();
    drawHeader();
    input.rows.forEach((row, rowIndex) => {
      if (cursorY - rowHeight < margin + 16) {
        page = document.addPage(pageSize);
        cursorY = pageSize[1] - 82;
        drawTitle();
        drawHeader();
      }
      const y = cursorY - rowHeight;
      if (rowIndex % 2 === 1) page.drawRectangle({ x: margin, y, width: tableWidth, height: rowHeight, color: rgb(0.961, 0.969, 1) });
      let x = margin;
      indices.forEach((sourceIndex, columnIndex) => {
        page.drawText(fit(row[sourceIndex] ?? "", widths[columnIndex], cellFont), { x: x + 4, y: y + 7, size: cellFont, font: regular, color: rgb(0.055, 0.078, 0.169) });
        x += widths[columnIndex];
      });
      page.drawLine({ start: { x: margin, y }, end: { x: margin + tableWidth, y }, thickness: 0.25, color: rgb(0.906, 0.894, 0.894) });
      cursorY = y;
    });
  }
  return Buffer.from(await document.save());
}

export function exportFileName(prefix: string, period: string, extension = "xlsx") {
  const safePrefix = prefix.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${safePrefix}-${period.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.${extension}`;
}
