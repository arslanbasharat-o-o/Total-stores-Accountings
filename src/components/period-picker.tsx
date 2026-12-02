"use client";

import * as React from "react";
import { format, isValid, parse } from "date-fns";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { MONTH_NAMES } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar, type DateRange } from "@/components/ui/calendar";
import { FieldControlContext } from "@/components/ui/primitives";

export interface PeriodValue {
  year: number;
  month: number;
  from?: string;
  to?: string;
}

export interface OptionalPeriodValue {
  year: number | "";
  month: number | "";
  from?: string;
  to?: string;
}

function parseIsoDay(value?: string): Date | undefined {
  if (!value) return undefined;
  const parsed = parse(value.slice(0, 10), "yyyy-MM-dd", new Date());
  return isValid(parsed) ? parsed : undefined;
}

function formatRangeButtonText({
  year,
  month,
  from,
  to,
  compact = false,
}: {
  year: number | "";
  month: number | "";
  from?: string;
  to?: string;
  compact?: boolean;
}) {
  const fromDate = parseIsoDay(from);
  const toDate = parseIsoDay(to);

  if (fromDate && toDate) {
    const start = fromDate.getTime() <= toDate.getTime() ? fromDate : toDate;
    const end = fromDate.getTime() <= toDate.getTime() ? toDate : fromDate;
    const sameDay =
      start.getFullYear() === end.getFullYear() &&
      start.getMonth() === end.getMonth() &&
      start.getDate() === end.getDate();
    if (sameDay) {
      return format(start, compact ? "MMM d, yyyy" : "MMMM d, yyyy");
    }
    const sameMonth = start.getFullYear() === end.getFullYear() && start.getMonth() === end.getMonth();
    if (sameMonth) {
      return `${format(start, compact ? "MMM d" : "MMMM d")} – ${end.getDate()}, ${end.getFullYear()}`;
    }
    const sameYear = start.getFullYear() === end.getFullYear();
    if (sameYear) {
      return `${format(start, "MMM d")} – ${format(end, "MMM d, yyyy")}`;
    }
    return `${format(start, "MMM d, yyyy")} – ${format(end, "MMM d, yyyy")}`;
  }

  if (fromDate) {
    return format(fromDate, compact ? "MMM d, yyyy" : "MMMM d, yyyy");
  }

  const monthName = month ? (MONTH_NAMES[Number(month) - 1] ?? "") : "";
  const shortMonth = monthName.slice(0, 3);
  const displayMonth = compact ? shortMonth : monthName;

  if (month && year) return `${displayMonth} ${year}`;
  if (year) return `${year}`;
  if (month) return monthName;
  return "All periods";
}

function toIsoRange(range: DateRange): { year: number; month: number; from: string; to: string } | null {
  if (!range.from) return null;
  const rawEnd = range.to ?? range.from;
  const start = range.from.getTime() <= rawEnd.getTime() ? range.from : rawEnd;
  const end = range.from.getTime() <= rawEnd.getTime() ? rawEnd : range.from;
  return {
    year: end.getFullYear(),
    month: end.getMonth() + 1,
    from: format(start, "yyyy-MM-dd"),
    to: format(end, "yyyy-MM-dd"),
  };
}

function PeriodCalendarBody({
  activeYear,
  activeMonth,
  from,
  to,
  allowRange = true,
  draftRange,
  setDraftRange,
  onCommitRange,
  onSelectSingleDay,
  onSelectMonthYear,
  onUseMonth,
  onThisMonth,
  onClearAll,
  onClose,
}: {
  activeYear?: number;
  activeMonth?: number;
  from?: string;
  to?: string;
  allowRange?: boolean;
  draftRange: DateRange | undefined;
  setDraftRange: (range: DateRange | undefined) => void;
  onCommitRange: (range: { year: number; month: number; from: string; to: string }) => void;
  onSelectSingleDay: (day: Date) => void;
  onSelectMonthYear?: (period: { year: number; month: number }) => void;
  onUseMonth: (period: { year: number; month: number }) => void;
  onThisMonth: () => void;
  onClearAll?: () => void;
  onClose: () => void;
}) {
  const initialDate = React.useMemo(() => {
    const endDate = parseIsoDay(to) ?? parseIsoDay(from);
    if (endDate) return new Date(endDate.getFullYear(), endDate.getMonth(), 1);
    if (activeYear && activeMonth) return new Date(activeYear, activeMonth - 1, 1);
    return new Date();
  }, [activeYear, activeMonth, from, to]);

  const [viewedMonth, setViewedMonth] = React.useState<Date>(initialDate);

  React.useEffect(() => {
    setViewedMonth(initialDate);
  }, [initialDate]);

  const viewedLabel = `${(MONTH_NAMES[viewedMonth.getMonth()] ?? "").slice(0, 3)} ${viewedMonth.getFullYear()}`;
  const hasRangeSelection = Boolean(draftRange?.from);

  return (
    <div>
      {allowRange && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-2 py-2 text-xs">
          <div className="min-w-0 truncate">
            <span className="text-muted-foreground">From </span>
            <span className="font-medium text-foreground tabular-nums">
              {draftRange?.from ? format(draftRange.from, "MMM d, yyyy") : viewedLabel}
            </span>
          </div>
          <span className="shrink-0 text-muted-foreground">→</span>
          <div className="min-w-0 truncate text-right">
            <span className="text-muted-foreground">To </span>
            <span className="font-medium text-foreground tabular-nums">
              {draftRange?.to
                ? format(draftRange.to, "MMM d, yyyy")
                : draftRange?.from
                  ? "Pick end day"
                  : "Full month"}
            </span>
          </div>
        </div>
      )}

      {allowRange ? (
        <Calendar
          mode="range"
          selectedRange={draftRange}
          defaultMonth={initialDate}
          onDisplayMonthChange={setViewedMonth}
          onMonthSelect={onSelectMonthYear}
          onSelectRange={(next) => {
            setDraftRange(next);
            if (next?.from && next?.to) {
              const committed = toIsoRange(next);
              if (committed) onCommitRange(committed);
            }
          }}
        />
      ) : (
        <Calendar
          mode="single"
          selected={parseIsoDay(from)}
          defaultMonth={initialDate}
          onDisplayMonthChange={setViewedMonth}
          onMonthSelect={onSelectMonthYear}
          onSelect={(day) => {
            if (day) onSelectSingleDay(day);
          }}
        />
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onThisMonth}
            className="inline-flex min-h-10 items-center rounded-md px-2 text-sm font-medium text-primary hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            This month
          </button>
          {onClearAll && (
            <button
              type="button"
              onClick={onClearAll}
              className="inline-flex min-h-10 items-center rounded-md px-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              All periods
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onUseMonth({ year: viewedMonth.getFullYear(), month: viewedMonth.getMonth() + 1 })}
            className="inline-flex min-h-10 items-center rounded-md px-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Full {viewedLabel}
          </button>
          {allowRange && hasRangeSelection && (
            <button
              type="button"
              onClick={() => {
                if (draftRange?.from) {
                  const committed = toIsoRange(draftRange);
                  if (committed) onCommitRange(committed);
                }
                onClose();
              }}
              className="inline-flex min-h-10 items-center rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground shadow-neu transition-[transform,box-shadow,background-color,color] hover:opacity-90 active:scale-[0.98] active:shadow-neu-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Apply
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Unified calendar supporting Year -> Month -> Day selection and From-To date ranges. */
export function PeriodPicker({
  year,
  month,
  from,
  to,
  allowRange = true,
  onChange,
  className,
  compact,
  size = "default",
}: {
  year: number;
  month: number;
  from?: string;
  to?: string;
  allowRange?: boolean;
  onChange: (period: PeriodValue) => void;
  className?: string;
  compact?: boolean;
  size?: "compact" | "default";
}) {
  const [open, setOpen] = React.useState(false);
  const [draftRange, setDraftRange] = React.useState<DateRange | undefined>(() => {
    const start = parseIsoDay(from);
    const end = parseIsoDay(to);
    return start ? { from: start, to: end } : undefined;
  });
  const field = React.useContext(FieldControlContext);

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      const start = parseIsoDay(from);
      const end = parseIsoDay(to);
      setDraftRange(start ? { from: start, to: end } : undefined);
    } else if (allowRange && draftRange?.from && !draftRange.to) {
      const committed = toIsoRange(draftRange);
      if (committed) onChange(committed);
    }
    setOpen(nextOpen);
  };

  const shift = (delta: number) => {
    const date = new Date(year, month - 1 + delta, 1);
    setDraftRange(undefined);
    onChange({ year: date.getFullYear(), month: date.getMonth() + 1 });
  };

  const now = new Date();
  const label = formatRangeButtonText({ year, month, from: allowRange ? from : undefined, to: allowRange ? to : undefined, compact });
  const compactSize = size === "compact";
  const controlHeight = "h-10";
  const navigationWidth = "w-10";

  return (
    <div className={cn("inline-flex items-center rounded-lg border border-border bg-card shadow-neu", compactSize ? "h-10 p-0" : "h-11 p-0.5", className)}>
      <button
        type="button"
        onClick={() => shift(-1)}
        className={cn("inline-flex items-center justify-center rounded-md text-muted-foreground transition-[transform,box-shadow,background-color,color] duration-150 hover:bg-muted hover:text-foreground active:shadow-neu-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", controlHeight, navigationWidth)}
        aria-label="Previous month"
      >
        <ChevronLeft className="h-4 w-4" strokeWidth={1.5} />
      </button>

      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>
          <button
            type="button"
            id={field?.id}
            aria-describedby={field?.describedBy}
            className={cn("inline-flex items-center gap-2 rounded-md text-sm font-medium text-foreground tabular-nums transition-colors duration-150 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", controlHeight, compactSize ? "px-2" : "px-3")}
            aria-label="Choose dates, month, and year"
          >
            <CalendarDays className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.5} />
            <span>{label}</span>
            <ChevronDown className="h-3 w-3 text-muted-foreground" strokeWidth={1.75} />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          className="w-auto p-3"
          onOpenAutoFocus={(event) => event.preventDefault()}
        >
          <PeriodCalendarBody
            activeYear={year}
            activeMonth={month}
            from={from}
            to={to}
            allowRange={allowRange}
            draftRange={draftRange}
            setDraftRange={setDraftRange}
            onCommitRange={(next) => onChange(next)}
            onSelectSingleDay={(day) => {
              onChange({ year: day.getFullYear(), month: day.getMonth() + 1 });
              setOpen(false);
            }}
            onSelectMonthYear={
              allowRange
                ? undefined
                : (next) => {
                    onChange(next);
                  }
            }
            onUseMonth={(next) => {
              setDraftRange(undefined);
              onChange(next);
              setOpen(false);
            }}
            onThisMonth={() => {
              setDraftRange(undefined);
              onChange({ year: now.getFullYear(), month: now.getMonth() + 1 });
              setOpen(false);
            }}
            onClose={() => setOpen(false)}
          />
        </PopoverContent>
      </Popover>

      <button
        type="button"
        onClick={() => shift(1)}
        className={cn("inline-flex items-center justify-center rounded-md text-muted-foreground transition-[transform,box-shadow,background-color,color] duration-150 hover:bg-muted hover:text-foreground active:shadow-neu-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", controlHeight, navigationWidth)}
        aria-label="Next month"
      >
        <ChevronRight className="h-4 w-4" strokeWidth={1.5} />
      </button>
    </div>
  );
}

/** Optional date-range, month, and year filter using a single calendar popover with All periods reset. */
export function OptionalPeriodPicker({
  year,
  month,
  from,
  to,
  allowRange = true,
  onChange,
  className,
}: {
  year: number | "";
  month: number | "";
  from?: string;
  to?: string;
  allowRange?: boolean;
  onChange: (period: OptionalPeriodValue) => void;
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [draftRange, setDraftRange] = React.useState<DateRange | undefined>(() => {
    const start = parseIsoDay(from);
    const end = parseIsoDay(to);
    return start ? { from: start, to: end } : undefined;
  });
  const now = new Date();

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      const start = parseIsoDay(from);
      const end = parseIsoDay(to);
      setDraftRange(start ? { from: start, to: end } : undefined);
    } else if (allowRange && draftRange?.from && !draftRange.to) {
      const committed = toIsoRange(draftRange);
      if (committed) onChange(committed);
    }
    setOpen(nextOpen);
  };

  const hasFilter = month !== "" || year !== "" || Boolean(from) || Boolean(to);
  const label = formatRangeButtonText({ year, month, from, to, compact: true });

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-input px-3 text-sm font-medium text-foreground tabular-nums shadow-neu-inset outline-none transition-[transform,box-shadow,background-color,color] hover:bg-muted active:shadow-neu focus-visible:ring-2 focus-visible:ring-ring",
            !hasFilter && "text-muted-foreground",
            className,
          )}
          aria-label="Filter by date range, month, and year"
        >
          <CalendarDays className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.5} />
          <span>{label}</span>
          <ChevronDown className="h-3 w-3 text-muted-foreground" strokeWidth={1.75} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-auto p-3"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <PeriodCalendarBody
          activeYear={typeof year === "number" ? year : undefined}
          activeMonth={typeof month === "number" ? month : undefined}
          from={from}
          to={to}
          allowRange={allowRange}
          draftRange={draftRange}
          setDraftRange={setDraftRange}
          onCommitRange={(next) => onChange(next)}
          onSelectSingleDay={(day) => {
            onChange({ year: day.getFullYear(), month: day.getMonth() + 1 });
            setOpen(false);
          }}
          onUseMonth={(next) => {
            setDraftRange(undefined);
            onChange(next);
            setOpen(false);
          }}
          onThisMonth={() => {
            setDraftRange(undefined);
            onChange({ year: now.getFullYear(), month: now.getMonth() + 1 });
            setOpen(false);
          }}
          onClearAll={
            hasFilter
              ? () => {
                  setDraftRange(undefined);
                  onChange({ year: "", month: "" });
                  setOpen(false);
                }
              : undefined
          }
          onClose={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  );
}

export function usePeriod() {
  const now = new Date();
  return React.useState<PeriodValue>({ year: now.getFullYear(), month: now.getMonth() + 1 });
}
