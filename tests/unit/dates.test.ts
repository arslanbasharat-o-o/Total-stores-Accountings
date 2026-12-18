import { describe, expect, it } from "vitest";
import {
  advanceRangeDraft,
  agingBucket,
  daysBetween,
  daysOverdue,
  dueDateFor,
  formatDate,
  formatDateRangeLabel,
  InvalidDateInputError,
  parseDateInput,
  parseDateOnly,
  periodEnd,
  periodLabel,
  resolveDateBounds,
  toDateInput,
} from "@/lib/dates";
import { currentSalaryTerm, ordinalDay, salaryTermInfo } from "@/lib/salary-periods";

describe("period helpers", () => {
  it("labels periods", () => {
    expect(periodLabel(2026, 11)).toBe("November 2026");
  });

  it("clamps a due day to the end of the month", () => {
    expect(dueDateFor(2026, 2, 31).getDate()).toBe(28); // 2026 is not a leap year
    expect(dueDateFor(2024, 2, 31).getDate()).toBe(29);
    expect(dueDateFor(2026, 11, 10).getDate()).toBe(10);
  });

  it("computes the end of month", () => {
    expect(periodEnd(2026, 11).getDate()).toBe(30);
  });

  it("rejects impossible calendar dates instead of rolling them into another month", () => {
    expect(() => parseDateOnly("2026-02-31")).toThrow(InvalidDateInputError);
    expect(parseDateOnly("2024-02-29").getDate()).toBe(29);
  });
});

describe("aging buckets", () => {
  const asOf = new Date(2026, 10, 30);

  it("classifies not-yet-due balances", () => {
    expect(agingBucket(new Date(2026, 11, 15), asOf)).toBe("NOT_DUE");
  });

  it("classifies overdue balances by day range", () => {
    expect(agingBucket(new Date(2026, 10, 29), asOf)).toBe("1_30");
    expect(agingBucket(new Date(2026, 9, 15), asOf)).toBe("31_60");
    expect(agingBucket(new Date(2026, 8, 15), asOf)).toBe("61_90");
    expect(agingBucket(new Date(2026, 5, 1), asOf)).toBe("OVER_90");
  });

  it("does not report negative overdue days", () => {
    expect(daysOverdue(new Date(2026, 11, 31), asOf)).toBe(0);
    expect(daysOverdue(new Date(2026, 10, 20), asOf)).toBe(10);
  });

  it("computes calendar day differences", () => {
    expect(daysBetween(new Date(2026, 10, 1), new Date(2026, 10, 11))).toBe(10);
  });
});

describe("date range helpers", () => {
  it("resolves ordered and single-sided date bounds", () => {
    const reversed = resolveDateBounds("2026-11-20", "2026-11-05");
    expect(reversed.from?.getDate()).toBe(5);
    expect(reversed.to?.getDate()).toBe(20);
    expect(reversed.from?.getHours()).toBe(0);
    expect(reversed.to?.getHours()).toBe(23);

    const single = resolveDateBounds("2026-11-12", undefined);
    expect(single.from?.getDate()).toBe(12);
    expect(single.to?.getDate()).toBe(12);
    expect(resolveDateBounds("", "")).toEqual({});
  });

  it("formats day, month, and cross-year ranges", () => {
    expect(formatDateRangeLabel(new Date(2026, 10, 5), new Date(2026, 10, 5))).toBe("Nov 5, 2026");
    expect(formatDateRangeLabel(new Date(2026, 10, 1), new Date(2026, 10, 15))).toBe("Nov 1 – 15, 2026");
    expect(formatDateRangeLabel(new Date(2026, 9, 20), new Date(2026, 10, 10))).toBe("Oct 20 – Nov 10, 2026");
    expect(formatDateRangeLabel(new Date(2025, 11, 20), new Date(2026, 0, 5))).toBe("Dec 20, 2025 – Jan 5, 2026");
  });
});

describe("business time zone formatting", () => {
  it("keeps date-only API values on the selected business calendar day", () => {
    const dueDate = parseDateInput("2026-12-01");
    expect(toDateInput(dueDate)).toBe("2026-12-01");
    expect(formatDate(dueDate)).toBe("Dec 1, 2026");
  });

  it("formats timestamps using America/Chicago, including dates near midnight", () => {
    const lateChicagoEvening = new Date("2026-12-02T03:30:00.000Z");
    expect(formatDate(lateChicagoEvening)).toBe("Dec 1, 2026");
    expect(toDateInput(lateChicagoEvening)).toBe("2026-12-01");
    expect(formatDate("2026-12-02")).toBe("Dec 2, 2026");
  });

  it("uses Chicago calendar days for date ranges", () => {
    const start = new Date("2026-12-02T03:30:00.000Z");
    const end = new Date("2026-12-02T07:00:00.000Z");
    expect(daysBetween(start, end)).toBe(1);
    expect(formatDateRangeLabel(start, end)).toBe("Dec 1 – 2, 2026");
  });
});

describe("calendar draft range selection", () => {
  const dec5 = new Date(2026, 11, 5);
  const dec12 = new Date(2026, 11, 12);
  const dec18 = new Date(2026, 11, 18);
  const nov20 = new Date(2026, 10, 20);

  it("picks from -> to across clicks and orders backwards selections chronologically", () => {
    const step1 = advanceRangeDraft(undefined, dec12, "from");
    expect(step1.range).toEqual({ from: dec12, to: undefined });
    expect(step1.nextFocus).toBe("to");

    const step2 = advanceRangeDraft(step1.range, dec18, step1.nextFocus);
    expect(step2.range).toEqual({ from: dec12, to: dec18 });
    expect(step2.nextFocus).toBe("auto");

    const reverse = advanceRangeDraft(step1.range, nov20, "to");
    expect(reverse.range).toEqual({ from: nov20, to: dec12 });
    expect(reverse.nextFocus).toBe("auto");

    const single = advanceRangeDraft(step1.range, dec12, "to");
    expect(single.range).toEqual({ from: dec12, to: dec12 });
    expect(single.nextFocus).toBe("auto");
  });

  it("starts fresh on auto clicks and adjusts endpoints when explicitly targeted", () => {
    const initial = { from: dec5, to: dec12 };
    const restart = advanceRangeDraft(initial, dec18, "auto");
    expect(restart.range).toEqual({ from: dec18, to: undefined });
    expect(restart.nextFocus).toBe("to");

    const adjustTo = advanceRangeDraft(initial, dec18, "to");
    expect(adjustTo.range).toEqual({ from: dec5, to: dec18 });

    const adjustFrom = advanceRangeDraft(initial, nov20, "from");
    expect(adjustFrom.range).toEqual({ from: nov20, to: dec12 });

    const fromPastEnd = advanceRangeDraft(initial, dec18, "from");
    expect(fromPastEnd.range).toEqual({ from: dec18, to: undefined });
    expect(fromPastEnd.nextFocus).toBe("to");
  });
});

describe("salary pay term labels", () => {
  it("formats 1st–15th and 16th–month-end labels and due dates", () => {
    expect(ordinalDay(15)).toBe("15th");
    expect(ordinalDay(30)).toBe("30th");
    expect(ordinalDay(31)).toBe("31st");
    expect(salaryTermInfo(2026, 11, 1)).toEqual({
      rangeLabel: "1st – 15th",
      shortRangeLabel: "1–15",
      dueLabel: "Due Nov 16",
    });
    expect(salaryTermInfo(2026, 11, 2)).toEqual({
      rangeLabel: "16th – 30th",
      shortRangeLabel: "16–30",
      dueLabel: "Due Dec 1",
    });
    expect(salaryTermInfo(2026, 12, 2)).toEqual({
      rangeLabel: "16th – 31st",
      shortRangeLabel: "16–31",
      dueLabel: "Due Jan 1",
    });
  });

  it("resolves active salary term from the calendar date", () => {
    expect(currentSalaryTerm(new Date(2026, 11, 1))).toEqual({ year: 2026, month: 12, periodIndex: 1 });
    expect(currentSalaryTerm(new Date(2026, 11, 15))).toEqual({ year: 2026, month: 12, periodIndex: 1 });
    expect(currentSalaryTerm(new Date(2026, 11, 16))).toEqual({ year: 2026, month: 12, periodIndex: 2 });
    expect(currentSalaryTerm(new Date(2026, 11, 18))).toEqual({ year: 2026, month: 12, periodIndex: 2 });
  });
});
