import {
  differenceInCalendarDays,
  endOfDay,
  endOfMonth,
  format,
  isValid,
  parse,
  startOfDay,
  startOfMonth,
} from "date-fns";

export class InvalidDateInputError extends Error {
  constructor(value: string) {
    super(`Invalid date: ${value}`);
    this.name = "InvalidDateInputError";
  }
}

export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export const BUSINESS_TIME_ZONE = "America/Chicago";

const businessDateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: BUSINESS_TIME_ZONE,
  year: "numeric",
  month: "numeric",
  day: "numeric",
});

function dateValue(value: Date | string): Date {
  if (value instanceof Date) return value;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!dateOnly) return new Date(value);

  const year = Number(dateOnly[1]);
  const month = Number(dateOnly[2]);
  const day = Number(dateOnly[3]);
  const date = new Date(Date.UTC(year, month - 1, day, 18));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date
    : new Date(Number.NaN);
}

function businessCalendarDate(value: Date | string): Date {
  const date = dateValue(value);
  if (!isValid(date)) return date;
  const parts = businessDateFormatter.formatToParts(date);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  const day = Number(parts.find((part) => part.type === "day")?.value);
  return new Date(year, month - 1, day, 12);
}

export function monthName(month: number): string {
  return MONTH_NAMES[month - 1] ?? "";
}

export function periodLabel(year: number, month: number): string {
  return `${monthName(month)} ${year}`;
}

export function periodStart(year: number, month: number): Date {
  return startOfMonth(new Date(year, month - 1, 1));
}

export function periodEnd(year: number, month: number): Date {
  return endOfMonth(new Date(year, month - 1, 1));
}

/** Due date within a billing period, clamped to the last day of the month. */
export function dueDateFor(year: number, month: number, dueDay: number): Date {
  const last = periodEnd(year, month).getDate();
  const day = Math.min(Math.max(1, dueDay || 1), last);
  return new Date(year, month - 1, day, 12, 0, 0, 0);
}

export function parseDateOnly(value: string | Date): Date {
  if (value instanceof Date) {
    if (!isValid(value)) throw new InvalidDateInputError(String(value));
    return value;
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    const date = new Date(0);
    date.setFullYear(year, month - 1, day);
    date.setHours(12, 0, 0, 0);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
      throw new InvalidDateInputError(value);
    }
    return date;
  }
  const parsed = parse(value, "yyyy-MM-dd", new Date());
  if (!isValid(parsed)) {
    const fallback = new Date(value);
    if (!isValid(fallback)) throw new InvalidDateInputError(value);
    return fallback;
  }
  return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), 12, 0, 0, 0);
}

/** Parse a date field without shifting date-only values across business time zones. */
export function parseDateInput(value: string): Date {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? parseDateOnly(value) : new Date(value);
}

export function toDateInput(value: Date | string | null | undefined): string {
  if (!value) return "";
  const d = businessCalendarDate(value);
  if (!isValid(d)) return "";
  return format(d, "yyyy-MM-dd");
}

export function formatDate(value: Date | string | null | undefined): string {
  if (!value) return "—";
  const d = businessCalendarDate(value);
  if (!isValid(d)) return "—";
  return format(d, "MMM d, yyyy");
}

export function daysOverdue(dueDate: Date | string, asOf: Date = new Date()): number {
  const due = businessCalendarDate(dueDate);
  return Math.max(0, differenceInCalendarDays(businessCalendarDate(asOf), due));
}

export function daysBetween(from: Date | string, to: Date | string): number {
  const a = businessCalendarDate(from);
  const b = businessCalendarDate(to);
  return differenceInCalendarDays(b, a);
}

export function agingBucket(
  dueDate: Date | string,
  asOf: Date = new Date(),
): "NOT_DUE" | "1_30" | "31_60" | "61_90" | "OVER_90" {
  const days = daysOverdue(dueDate, asOf);
  if (days <= 0) return "NOT_DUE";
  if (days <= 30) return "1_30";
  if (days <= 60) return "31_60";
  if (days <= 90) return "61_90";
  return "OVER_90";
}

export const AGING_LABELS: Record<string, string> = {
  NOT_DUE: "Not yet due",
  "1_30": "1–30 days",
  "31_60": "31–60 days",
  "61_90": "61–90 days",
  OVER_90: "Over 90 days",
};

export function currentPeriod(): { year: number; month: number } {
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

/** Parse a YYYY-MM-DD query value into a local day start/end bound. */
function parseRangeDate(
  value: string | undefined | null,
  bound: "start" | "end",
): Date | undefined {
  if (!value) return undefined;
  const parsed = parse(value.slice(0, 10), "yyyy-MM-dd", new Date());
  if (!isValid(parsed)) return undefined;
  return bound === "start" ? startOfDay(parsed) : endOfDay(parsed);
}

/** Normalize optional from/to YYYY-MM-DD bounds so start <= end. */
export function resolveDateBounds(fromStr?: string | null, toStr?: string | null): { from?: Date; to?: Date } {
  const rawFrom = parseRangeDate(fromStr, "start");
  const rawTo = parseRangeDate(toStr, "end");
  if (!rawFrom && !rawTo) return {};
  const from = rawFrom ?? parseRangeDate(toStr, "start");
  const to = rawTo ?? parseRangeDate(fromStr, "end");
  if (from && to && from.getTime() > to.getTime()) {
    return { from: startOfDay(to), to: endOfDay(from) };
  }
  return { from, to };
}

/** Format an active YYYY-MM-DD range cleanly for headers, reports, and exports. */
export function formatDateRangeLabel(from: Date, to: Date): string {
  from = businessCalendarDate(from);
  to = businessCalendarDate(to);
  const sameDay =
    from.getFullYear() === to.getFullYear() &&
    from.getMonth() === to.getMonth() &&
    from.getDate() === to.getDate();
  if (sameDay) return format(from, "MMM d, yyyy");
  const sameMonth = from.getFullYear() === to.getFullYear() && from.getMonth() === to.getMonth();
  if (sameMonth) return `${format(from, "MMM d")} – ${format(to, "d, yyyy")}`;
  const sameYear = from.getFullYear() === to.getFullYear();
  if (sameYear) return `${format(from, "MMM d")} – ${format(to, "MMM d, yyyy")}`;
  return `${format(from, "MMM d, yyyy")} – ${format(to, "MMM d, yyyy")}`;
}

export interface CalendarRangeDraft {
  from?: Date;
  to?: Date;
}

export type RangeFocusMode = "auto" | "from" | "to";

function calendarDayValue(date: Date): number {
  return date.getFullYear() * 10_000 + date.getMonth() * 100 + date.getDate();
}

/** Update a From–To draft range when a user clicks a day cell. */
export function advanceRangeDraft(
  current: CalendarRangeDraft | undefined,
  clickedDay: Date,
  focusMode: RangeFocusMode = "auto",
): { range: CalendarRangeDraft; nextFocus: RangeFocusMode } {
  const clickedKey = calendarDayValue(clickedDay);

  if (focusMode === "to" && current?.from) {
    const anchor = current.from;
    const ordered =
      clickedKey < calendarDayValue(anchor)
        ? { from: clickedDay, to: anchor }
        : { from: anchor, to: clickedDay };
    return { range: ordered, nextFocus: "auto" };
  }

  if (focusMode === "from" && current?.to) {
    const end = current.to;
    if (clickedKey <= calendarDayValue(end)) {
      return { range: { from: clickedDay, to: end }, nextFocus: "auto" };
    }
    return { range: { from: clickedDay, to: undefined }, nextFocus: "to" };
  }

  return { range: { from: clickedDay, to: undefined }, nextFocus: "to" };
}
