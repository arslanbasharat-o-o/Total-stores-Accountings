import ExcelJS from "exceljs";
import Papa from "papaparse";
import { PDFParse } from "pdf-parse";
import { isValid } from "date-fns";
import { ApiError } from "@/lib/errors";
import { MAX_AMOUNT_CENTS } from "@/lib/money";
import { extractSpreadsheetWithAI } from "@/server/ai/import-enhancer";
import { isSensitiveColumnHeader } from "@/server/security/private-fields";

interface ParsedTable {
  headers: string[];
  rows: unknown[][];
  sheetName?: string;
  sheetNames?: string[];
}

type RawRow = unknown[];
interface FinalizedTable extends ParsedTable {
  headerRowIndex: number;
}

function cleanCell(value: unknown): unknown {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") return value.trim();
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    if ("text" in obj) return String(obj.text ?? "").trim();
    if ("result" in obj) return cleanCell(obj.result);
    if ("richText" in obj && Array.isArray(obj.richText)) {
      return (obj.richText as { text?: string }[]).map((r) => r.text ?? "").join("").trim();
    }
    if ("hyperlink" in obj) return String(obj.hyperlink ?? "").trim();
    if ("error" in obj || "formula" in obj || "sharedFormula" in obj) return "";
  }
  return String(value).trim();
}

function cellDisplayText(cell: ExcelJS.Cell, cleanedValue: unknown): string {
  // ExcelJS throws in MergeValue.toString() when a merged cell's master cell is blank.
  try {
    const text = cell.text;
    if (typeof text === "string" && text.trim()) return text.trim();
  } catch {
    // Fall back to cleanedValue below when cell.text throws.
  }
  if (cleanedValue === null || cleanedValue === undefined) return "";
  if (cleanedValue instanceof Date) return cleanedValue.toISOString().slice(0, 10);
  return String(cleanedValue).trim();
}

function invalidSpreadsheet(message: string): ApiError {
  return new ApiError(400, message, "invalid_spreadsheet");
}

export async function parseSpreadsheet(buffer: Buffer, fileName: string, headerHints: string[] = [], requestedSheet?: string, options?: { preferredSheet?: string; preserveTextHeaders?: string[] }): Promise<ParsedTable> {
  const ext = fileName.toLowerCase().split(".").pop();
  if (ext === "xls") throw invalidSpreadsheet("Legacy XLS files are not supported; save the file as XLSX or CSV.");
  if (ext === "csv" || ext === "txt") {
    const text = buffer.toString("utf8").replace(/^\uFEFF/, "");
    const result = Papa.parse<string[]>(text, { skipEmptyLines: "greedy" });
    const matrix = (result.data as unknown[][]).map((row) => row.map(cleanCell));
    try {
      const { headerRowIndex: _headerRowIndex, ...table } = finalizeTable(matrix, headerHints);
      return { ...table, sheetName: "Data", sheetNames: ["Data"] };
    } catch (err) {
      const aiTable = await extractSpreadsheetWithAI(text, headerHints);
      if (aiTable) return { ...aiTable, sheetName: "Data", sheetNames: ["Data"] };
      throw err;
    }
  }

  if (ext === "pdf") {
    const parser = new PDFParse({ data: buffer });
    try {
      const tableResult = await parser.getTable();
      const tables = tableResult.mergedTables.length
        ? tableResult.mergedTables
        : tableResult.pages.flatMap((page) => page.tables);
      const extracted = tables.find((table) => table.some((row) => row.filter(Boolean).length >= 2));
      if (extracted) {
        const { headerRowIndex: _headerRowIndex, ...table } = finalizeTable(extracted.map((row) => row.map(cleanCell)), headerHints);
        return { ...table, sheetName: "Data", sheetNames: ["Data"] };
      }

      const text = (await parser.getText()).text;
      const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const matrix = lines.map((line) => {
        const columns = line.split(/\s{2,}|\t+/).map((cell) => cell.trim()).filter(Boolean);
        return columns.length > 1 ? columns : [line];
      });
      try {
        if (!matrix.some((row) => row.length > 1)) {
          throw invalidSpreadsheet("This PDF has no readable table text. Upload a PDF with selectable text, or use a CSV/Excel statement.");
        }
        const { headerRowIndex: _headerRowIndex, ...table } = finalizeTable(matrix, headerHints);
        return { ...table, sheetName: "Data", sheetNames: ["Data"] };
      } catch (err) {
        const aiTable = await extractSpreadsheetWithAI(text, headerHints);
        if (aiTable) return { ...aiTable, sheetName: "Data", sheetNames: ["Data"] };
        throw err;
      }
    } finally {
      await parser.destroy();
    }
  }

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw invalidSpreadsheet("This Excel file could not be read. Save a fresh .xlsx or .csv copy (unprotected) and try again.");
  }
  const sheets = workbook.worksheets.filter((sheet) => sheet.state === "visible");
  if (!sheets.length) throw invalidSpreadsheet("The workbook has no visible worksheets");
  const sheetNames = sheets.map((sheet) => sheet.name);
  if (requestedSheet && !sheetNames.includes(requestedSheet)) throw invalidSpreadsheet("Choose a visible worksheet from this workbook.");
  const rawMatrices: { sheet: ExcelJS.Worksheet; displayRows: string[][] }[] = [];
  const candidates = sheets.flatMap((sheet) => {
    const matrix: RawRow[] = [];
    const displayRows: string[][] = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const values: RawRow = [];
      const display: string[] = [];
      const cellCount = Math.max(row.cellCount, 1);
      for (let i = 1; i <= cellCount; i += 1) {
        const cell = row.getCell(i);
        const value = cleanCell(cell.value);
        values.push(value);
        display.push(cellDisplayText(cell, value));
      }
      while (
        values.length > 0 &&
        (values[values.length - 1] === "" || values[values.length - 1] === null || values[values.length - 1] === undefined) &&
        !display[values.length - 1]
      ) {
        values.pop();
        display.pop();
      }
      if (values.length > 0) {
        matrix.push(values);
        displayRows.push(display);
      }
    });
    if (displayRows.length > 0) rawMatrices.push({ sheet, displayRows });
    try {
      const table = finalizeTable(matrix, headerHints);
      return [{ sheet, table, displayRows }];
    } catch {
      return [];
    }
  });
  if (!candidates.length) {
    const fallbackSource = (requestedSheet
      ? rawMatrices.find((entry) => entry.sheet.name === requestedSheet)
      : rawMatrices[0]);
    if (fallbackSource) {
      const sampleText = fallbackSource.displayRows.slice(0, 120).map((r) => r.join("\t")).join("\n");
      const aiTable = await extractSpreadsheetWithAI(sampleText, headerHints);
      if (aiTable) {
        return { ...aiTable, sheetName: fallbackSource.sheet.name, sheetNames };
      }
    }
    throw invalidSpreadsheet("Could not detect a header row in any visible worksheet.");
  }
  const hintKeys = headerHints.map(normalizeHeader).filter((hint) => hint.length >= 3);
  const score = (headers: string[]) => headers.reduce((total, header) => {
    const normalized = normalizeHeader(header);
    if (!normalized) return total;
    const exact = hintKeys.some((hint) => hint === normalized);
    const partial = !exact && hintKeys.some((hint) => normalized.includes(hint) || hint.includes(normalized));
    return total + (exact ? 3 : partial ? 1 : 0);
  }, 0);
  const selected = requestedSheet
    ? candidates.find((candidate) => candidate.sheet.name === requestedSheet)
    : candidates.find((candidate) => candidate.sheet.name.toLowerCase() === options?.preferredSheet?.toLowerCase()) ?? [...candidates].sort((a, b) => score(b.table.headers) - score(a.table.headers))[0];
  if (!selected) throw invalidSpreadsheet("The selected worksheet could not be read.");
  const headers = selected.table.headers;
  const rowData = selected.displayRows.slice(selected.table.headerRowIndex + 1)
    .filter((row) => row.some((cell) => String(cell ?? "").trim()));
  const preserved = new Set(options?.preserveTextHeaders?.map((header) => header.trim().toLowerCase()));
  const rows = selected.table.rows.map((row, rowIndex) => row.map((value, columnIndex) =>
    (isSensitiveColumnHeader(headers[columnIndex]) || preserved.has(headers[columnIndex].trim().toLowerCase())) ? rowData[rowIndex]?.[columnIndex] ?? value : value,
  ));
  return {
    headers,
    rows,
    sheetName: selected.sheet.name,
    sheetNames,
  };
}

function finalizeTable(matrix: RawRow[], headerHints: string[] = []): FinalizedTable {
  // If callers know the expected column vocabulary, prefer the strongest header
  // candidate. This handles bank exports with account metadata above the table.
  const normalize = (value: unknown) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  const hints = headerHints.map(normalize).filter((hint) => hint.length >= 3);
  let headerIndex = -1;
  let bestScore = 1;
  for (let i = 0; hints.length && i < Math.min(matrix.length, 30); i += 1) {
    const cells = matrix[i].map(normalize).filter(Boolean);
    const score = cells.reduce((total, cell) => total + (hints.some((hint) => cell === hint || cell.includes(hint) || hint.includes(cell)) ? 1 : 0), 0);
    if (score > bestScore) {
      bestScore = score;
      headerIndex = i;
    }
  }
  // Otherwise use the first row with at least two populated cells.
  if (headerIndex === -1) {
  for (let i = 0; i < Math.min(matrix.length, 15); i += 1) {
    const nonEmpty = matrix[i].filter((c) => c !== "" && c !== null && c !== undefined).length;
    if (nonEmpty >= 2) {
      headerIndex = i;
      break;
    }
  }
  }
  if (headerIndex === -1) throw invalidSpreadsheet("Could not detect a header row in the uploaded file");

  const headerRow = matrix[headerIndex];
  const width = Math.max(...matrix.slice(headerIndex).map((r) => r.length));
  const headers: string[] = [];
  const used = new Map<string, number>();
  for (let i = 0; i < width; i += 1) {
    let base = String(headerRow[i] ?? "").trim();
    if (!base) base = `Column ${i + 1}`;
    const count = (used.get(base) ?? 0) + 1;
    used.set(base, count);
    headers.push(count > 1 ? `${base} (${count})` : base);
  }

  const rows = matrix
    .slice(headerIndex + 1)
    .filter((row) => row.some((cell) => cell !== "" && cell !== null && cell !== undefined))
    .map((row) => {
      const padded = [...row];
      while (padded.length < width) padded.push("");
      return padded;
    });

  return { headers, rows, headerRowIndex: headerIndex };
}

/** Normalise a header for matching. */
function normalizeHeader(header: string): string {
  return header
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function autoMapColumns(headers: string[], synonyms: Record<string, string[]>): Record<string, number> {
  const mapping: Record<string, number> = {};
  const normalized = headers.map(normalizeHeader);
  for (const [field, aliases] of Object.entries(synonyms)) {
    const exact = normalized.findIndex((h) => aliases.some((a) => h === normalizeHeader(a)));
    if (exact >= 0) {
      mapping[field] = exact;
      continue;
    }
    const partial = normalized.findIndex((h) => aliases.some((a) => h.includes(normalizeHeader(a))));
    if (partial >= 0) mapping[field] = partial;
  }
  return mapping;
}

const MONTH_ABBREVIATIONS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export function parseFlexibleDate(value: unknown): Date | null {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) return isValid(value) ? value : null;
  if (typeof value === "number" && value > 20000 && value < 80000) {
    const utcDays = Math.floor(value - 25569);
    return new Date(utcDays * 86400 * 1000 + 12 * 3600 * 1000);
  }
  const str = String(value).trim();
  if (!str) return null;

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(.*)$/.exec(str);
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    const date = new Date(year, month - 1, day, 12);
    if (year >= 0 && year < 100) date.setFullYear(year);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    if (!iso[4]) return date;
    const withTime = new Date(str);
    return isValid(withTime) ? withTime : null;
  }

  const slash = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/.exec(str);
  if (slash) {
    let a = Number(slash[1]);
    let b = Number(slash[2]);
    let y = Number(slash[3]);
    if (y < 100) y += 2000;
    // US convention MM/DD/YYYY; fall back to DD/MM if the first number > 12.
    if (a > 12 && b <= 12) [a, b] = [b, a];
    const date = new Date(y, a - 1, b, 12);
    if (y >= 0 && y < 100) date.setFullYear(y);
    return date.getFullYear() === y && date.getMonth() === a - 1 && date.getDate() === b ? date : null;
  }

  const monthYear = /^([A-Za-z]{3,9})[,\s-]+(\d{4})$/.exec(str);
  if (monthYear) {
    const idx = MONTH_ABBREVIATIONS.indexOf(monthYear[1].slice(0, 3).toLowerCase());
    if (idx >= 0) return new Date(Number(monthYear[2]), idx, 1, 12);
  }

  const d = new Date(str);
  return isValid(d) ? d : null;
}

/** Parse a bare month value: "11", "November", "Nov". Returns 1-12 or null. */
export function parseMonthName(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const str = String(value).trim().toLowerCase();
  const numeric = Number(str);
  if (Number.isInteger(numeric) && numeric >= 1 && numeric <= 12) return numeric;
  const letters = str.replace(/[^a-z]/g, "");
  if (letters.length < 3) return null;
  const idx = MONTH_ABBREVIATIONS.indexOf(letters.slice(0, 3));
  return idx >= 0 ? idx + 1 : null;
}

export function parseMonthYear(value: unknown): { year: number; month: number } | null {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) {
    if (!isValid(value)) return null;
    const isUtcMidnight =
      value.getUTCHours() === 0 &&
      value.getUTCMinutes() === 0 &&
      value.getUTCSeconds() === 0 &&
      value.getUTCMilliseconds() === 0;
    return isUtcMidnight
      ? { year: value.getUTCFullYear(), month: value.getUTCMonth() + 1 }
      : { year: value.getFullYear(), month: value.getMonth() + 1 };
  }
  const str = String(value).trim();
  const iso = /^(\d{4})-(\d{1,2})/.exec(str);
  if (iso) {
    const month = Number(iso[2]);
    return month >= 1 && month <= 12 ? { year: Number(iso[1]), month } : null;
  }
  const slash = /^(\d{1,2})\/(\d{4})$/.exec(str);
  if (slash) {
    const month = Number(slash[1]);
    return month >= 1 && month <= 12 ? { year: Number(slash[2]), month } : null;
  }
  const monthYear = /^([A-Za-z]{3,9})[,\s-]+(\d{4})$/.exec(str);
  if (monthYear) {
    const idx = MONTH_ABBREVIATIONS.indexOf(monthYear[1].slice(0, 3).toLowerCase());
    if (idx >= 0) return { year: Number(monthYear[2]), month: idx + 1 };
  }
  return null;
}

export function parseAmountCell(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    const cents = Math.round(value * 100);
    return Number.isSafeInteger(cents) && Math.abs(cents) <= MAX_AMOUNT_CENTS ? cents : null;
  }
  let str = String(value).trim();
  if (!str) return null;
  let negative = false;
  if (str.startsWith("(") && str.endsWith(")")) {
    negative = true;
    str = str.slice(1, -1);
  }
  const suffix = /\s*(CR|DR)$/i.exec(str)?.[1]?.toUpperCase();
  if (suffix) str = str.slice(0, -suffix.length).trim();
  if (str.startsWith("-") || str.endsWith("-")) {
    negative = true;
    str = str.startsWith("-") ? str.slice(1) : str.slice(0, -1);
  }
  if (suffix === "DR") negative = true;
  if (suffix === "CR") negative = false;
  str = str.replace(/[\s\u00a0'’$€£¥]/g, "").replace(/^(?:USD|CAD|EUR|GBP|JPY)/i, "").replace(/(?:USD|CAD|EUR|GBP|JPY)$/i, "");
  const comma = str.lastIndexOf(",");
  const dot = str.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) {
    const decimal = comma > dot ? "," : ".";
    const thousands = decimal === "," ? /\./g : /,/g;
    str = str.replace(thousands, "");
    if (decimal === ",") str = str.replace(",", ".");
  } else if (comma >= 0) {
    const digitsAfter = str.length - comma - 1;
    str = digitsAfter > 0 && digitsAfter <= 2 ? str.replace(",", ".") : str.replace(/,/g, "");
  } else if (dot >= 0 && str.length - dot - 1 === 3) {
    str = str.replace(/\./g, "");
  }
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(str);
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  const signedCents = negative ? -cents : cents;
  return Number.isSafeInteger(signedCents) && Math.abs(signedCents) <= MAX_AMOUNT_CENTS ? signedCents : null;
}
