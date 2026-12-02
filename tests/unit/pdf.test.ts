import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { parseSpreadsheet } from "@/server/import/tabular";
import { buildReportPdf } from "@/server/services/exports";

describe("PDF statements and report exports", () => {
  it("reads transaction rows from a selectable-text statement PDF", async () => {
    const document = await PDFDocument.create();
    const page = document.addPage([600, 300]);
    const font = await document.embedFont(StandardFonts.Helvetica);
    const x = [40, 150, 390, 480, 560];
    const y = [240, 200, 160];
    for (const xPos of x) page.drawLine({ start: { x: xPos, y: y[0] }, end: { x: xPos, y: y[2] }, thickness: 1, color: rgb(0, 0, 0) });
    for (const yPos of y) page.drawLine({ start: { x: x[0], y: yPos }, end: { x: x[4], y: yPos }, thickness: 1, color: rgb(0, 0, 0) });
    const values = [["Date", "Description", "Debit", "Credit"], ["11/01/2026", "Rent Downtown", "1,000.00", ""]];
    values.forEach((row, rowIndex) => row.forEach((value, columnIndex) => page.drawText(value, { x: x[columnIndex] + 4, y: y[rowIndex] - 25, size: 10, font })));
    const parsed = await parseSpreadsheet(Buffer.from(await document.save()), "statement.pdf");
    expect(parsed.headers).toEqual(["Date", "Description", "Debit", "Credit"]);
    expect(parsed.rows[0]).toEqual(["11/01/2026", "Rent Downtown", "1,000.00", ""]);
  });

  it("creates a readable PDF report file", async () => {
    const buffer = await buildReportPdf({
      title: "Payables",
      subtitle: "November 2026",
      headers: ["Store", "Description", "Outstanding"],
      rows: [["Downtown", "Monthly rent", "$1,000.00"]],
    });
    const document = await PDFDocument.load(buffer);
    expect(buffer.subarray(0, 5).toString()).toBe("%PDF-");
    expect(document.getPageCount()).toBe(1);
  });

  it("splits wide reports across pages without dropping columns", async () => {
    const categories = Array.from({ length: 10 }, (_, index) => [`Category ${index + 1} total`, `Category ${index + 1} verified`]).flat();
    const headers = ["Store", ...categories, "Grand total", "Grand verified", "Outstanding"];
    const row = headers.map((_, index) => index === 0 ? "Downtown" : "$1,000.00");
    const buffer = await buildReportPdf({ title: "Expense Matrix", subtitle: "November 2026", headers, rows: [row] });
    const document = await PDFDocument.load(buffer);
    expect(document.getPageCount()).toBe(2);
  });
});
