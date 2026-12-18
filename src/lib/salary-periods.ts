import { MONTH_NAMES } from "@/lib/dates";

export type SalaryPeriodIndex = 0 | 1 | 2;

export function salaryPeriodDates(year: number, month: number, periodIndex: SalaryPeriodIndex) {
  const lastDay = new Date(year, month, 0).getDate();
  if (periodIndex === 0) {
    return {
      start: new Date(year, month - 1, 1, 0, 0, 0, 0),
      end: new Date(year, month - 1, lastDay, 23, 59, 59, 999),
      dueDate: new Date(year, month - 1, lastDay, 12, 0, 0, 0),
      label: `${MONTH_NAMES[month - 1]} ${year} (monthly)`,
    };
  }
  if (periodIndex === 1) {
    return {
      start: new Date(year, month - 1, 1, 0, 0, 0, 0),
      end: new Date(year, month - 1, 15, 23, 59, 59, 999),
      dueDate: new Date(year, month - 1, 16, 12, 0, 0, 0),
      label: `${MONTH_NAMES[month - 1]} 1–15, ${year}`,
    };
  }
  if (periodIndex === 2) {
    return {
      start: new Date(year, month - 1, 16, 0, 0, 0, 0),
      end: new Date(year, month - 1, lastDay, 23, 59, 59, 999),
      dueDate: new Date(year, month, 1, 12, 0, 0, 0),
      label: `${MONTH_NAMES[month - 1]} 16–${lastDay}, ${year}`,
    };
  }
  throw new RangeError("Salary period must be 0, 1, or 2");
}

export function fixedSalaryForPeriod(monthlySalaryCents: number, periodIndex: SalaryPeriodIndex) {
  if (periodIndex === 0) return monthlySalaryCents;
  const firstHalf = Math.ceil(monthlySalaryCents / 2);
  return periodIndex === 1 ? firstHalf : monthlySalaryCents - firstHalf;
}

export function salaryPeriodLabel(year: number, month: number, periodIndex: SalaryPeriodIndex) {
  return salaryPeriodDates(year, month, periodIndex).label;
}

export function ordinalDay(day: number) {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1: return `${day}st`;
    case 2: return `${day}nd`;
    case 3: return `${day}rd`;
    default: return `${day}th`;
  }
}

export function currentSalaryTerm(now = new Date()): {
  year: number;
  month: number;
  periodIndex: 1 | 2;
} {
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    periodIndex: now.getDate() <= 15 ? 1 : 2,
  };
}

export function salaryTermInfo(year: number, month: number, periodIndex: 1 | 2) {
  const lastDay = new Date(year, month, 0).getDate();
  const shortMonth = (MONTH_NAMES[month - 1] ?? "").slice(0, 3);
  const nextMonthDate = new Date(year, month, 1);
  const nextShortMonth = (MONTH_NAMES[nextMonthDate.getMonth()] ?? "").slice(0, 3);
  if (periodIndex === 1) {
    return {
      rangeLabel: "1st – 15th",
      shortRangeLabel: "1–15",
      dueLabel: `Due ${shortMonth} 16`,
    };
  }
  return {
    rangeLabel: `16th – ${ordinalDay(lastDay)}`,
    shortRangeLabel: `16–${lastDay}`,
    dueLabel: `Due ${nextShortMonth} 1`,
  };
}
