"use client";

import * as React from "react";
import { format, isValid, parse } from "date-fns";
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { MONTH_NAMES, advanceRangeDraft, type RangeFocusMode } from "@/lib/dates";
import { currentSalaryTerm, salaryTermInfo, type SalaryPeriodIndex } from "@/lib/salary-periods";
import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar, MonthYearPanel, type DateRange } from "@/components/ui/calendar";
import { FieldControlContext } from "@/components/ui/primitives";

export interface PeriodValue {
  year: number;
  month: number;
  from?: string;
  to?: string;
  periodIndex?: SalaryPeriodIndex | "";
}

export interface OptionalPeriodValue {
  year: number | "";
  month: number | "";
  from?: string;
  to?: string;
  periodIndex?: SalaryPeriodIndex | "";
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
  periodIndex,
  salaryTerms = false,
  compact = false,
}: {
  year: number | "";
  month: number | "";
  from?: string;
  to?: string;
  periodIndex?: SalaryPeriodIndex | "";
  salaryTerms?: boolean;
  compact?: boolean;
}) {
  if (!salaryTerms) {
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
  }

  const monthName = month ? (MONTH_NAMES[Number(month) - 1] ?? "") : "";
  const shortMonth = monthName.slice(0, 3);
  const displayMonth = compact ? shortMonth : monthName;

  if (salaryTerms && month && year && (periodIndex === 1 || periodIndex === 2)) {
    const term = salaryTermInfo(Number(year), Number(month), periodIndex);
    return `${displayMonth} ${year} · ${term.shortRangeLabel}`;
  }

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

function toDateRange(from?: string, to?: string): DateRange | undefined {
  const start = parseIsoDay(from);
  const end = parseIsoDay(to);
  return start ? { from: start, to: end } : undefined;
}

function usePeriodPopoverState(from?: string, to?: string) {
  const [open, setOpen] = React.useState(false);
  const [draftRange, setDraftRange] = React.useState<DateRange | undefined>(() => toDateRange(from, to));

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (nextOpen) {
        setDraftRange(toDateRange(from, to));
      }
      setOpen(nextOpen);
    },
    [from, to],
  );

  return { open, setOpen, draftRange, setDraftRange, handleOpenChange };
}

function PeriodCalendarBody({
  activeYear,
  activeMonth,
  allowRange = true,
  draftRange,
  setDraftRange,
  onApplyRange,
  onSelectMonth,
  onClearAll,
  onClose,
}: {
  activeYear?: number;
  activeMonth?: number;
  allowRange?: boolean;
  draftRange: DateRange | undefined;
  setDraftRange: (range: DateRange | undefined) => void;
  onApplyRange: (range: { year: number; month: number; from: string; to: string }) => void;
  onSelectMonth: (period: { year: number; month: number }) => void;
  onClearAll?: () => void;
  onClose: () => void;
}) {
  const now = new Date();
  const [viewedMonth, setViewedMonth] = React.useState<Date>(() => {
    const anchor = draftRange?.to ?? draftRange?.from;
    if (anchor) return new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    if (activeYear && activeMonth) return new Date(activeYear, activeMonth - 1, 1);
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  const [focusMode, setFocusMode] = React.useState<RangeFocusMode>(() =>
    draftRange?.from && draftRange?.to ? "auto" : draftRange?.from ? "to" : "from",
  );

  if (!allowRange) {
    return (
      <MonthYearPanel
        selectedYear={activeYear}
        selectedMonth={activeMonth}
        initialMode="months"
        onSelect={(next) => {
          onSelectMonth(next);
          onClose();
        }}
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                onSelectMonth({ year: now.getFullYear(), month: now.getMonth() + 1 });
                onClose();
              }}
              className="inline-flex min-h-9 items-center rounded-md px-2 text-xs font-medium text-primary hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              This month
            </button>
            {onClearAll && (
              <button
                type="button"
                onClick={() => {
                  onClearAll();
                  onClose();
                }}
                className="inline-flex min-h-9 items-center rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                All periods
              </button>
            )}
          </div>
        }
      />
    );
  }

  const viewedLabel = `${(MONTH_NAMES[viewedMonth.getMonth()] ?? "").slice(0, 3)} ${viewedMonth.getFullYear()}`;
  const lastMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const hasRangeSelection = Boolean(draftRange?.from);

  const handleApply = () => {
    if (draftRange?.from) {
      const committed = toIsoRange(draftRange);
      if (committed) onApplyRange(committed);
    } else {
      onSelectMonth({ year: viewedMonth.getFullYear(), month: viewedMonth.getMonth() + 1 });
    }
    onClose();
  };

  return (
    <div className="w-[280px]">
      <div className="mb-2.5 grid grid-cols-[1fr_auto_1fr] items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            setFocusMode("from");
            if (draftRange?.from) {
              setViewedMonth(new Date(draftRange.from.getFullYear(), draftRange.from.getMonth(), 1));
            }
          }}
          className={cn(
            "min-w-0 rounded-lg border px-2.5 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            focusMode === "from" ? "border-primary bg-primary/10" : "border-border bg-input/60 hover:bg-muted",
          )}
        >
          <span className="block text-xs font-medium text-muted-foreground">
            From
          </span>
          <span className="block truncate text-xs font-medium text-foreground tabular-nums">
            {draftRange?.from ? format(draftRange.from, "MMM d, yyyy") : "Start date"}
          </span>
        </button>

        <span className="text-xs text-muted-foreground" aria-hidden="true">
          →
        </span>

        <button
          type="button"
          onClick={() => {
            setFocusMode(draftRange?.from ? "to" : "from");
            const jumpTarget = draftRange?.to ?? draftRange?.from;
            if (jumpTarget) {
              setViewedMonth(new Date(jumpTarget.getFullYear(), jumpTarget.getMonth(), 1));
            }
          }}
          className={cn(
            "min-w-0 rounded-lg border px-2.5 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            focusMode === "to" ? "border-primary bg-primary/10" : "border-border bg-input/60 hover:bg-muted",
          )}
        >
          <span className="block text-xs font-medium text-muted-foreground">
            To
          </span>
          <span className="block truncate text-xs font-medium text-foreground tabular-nums">
            {draftRange?.to
              ? format(draftRange.to, "MMM d, yyyy")
              : draftRange?.from
                ? "Pick end day"
                : "End date"}
          </span>
        </button>
      </div>

      <Calendar
        mode="range"
        selectedRange={draftRange}
        month={viewedMonth}
        onDisplayMonthChange={setViewedMonth}
        onSelectRange={(_range, clickedDay) => {
          if (!clickedDay) return;
          const next = advanceRangeDraft(draftRange, clickedDay, focusMode);
          setDraftRange(next.range.from ? { from: next.range.from, to: next.range.to } : undefined);
          setFocusMode(next.nextFocus);
        }}
      />

      <div className="mt-3 space-y-2 border-t border-border pt-2.5">
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setDraftRange(undefined);
              onSelectMonth({ year: now.getFullYear(), month: now.getMonth() + 1 });
              onClose();
            }}
            className="inline-flex min-h-8 items-center rounded-md px-2 text-xs font-medium text-primary hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            This month
          </button>
          <button
            type="button"
            onClick={() => {
              setDraftRange(undefined);
              onSelectMonth({ year: lastMonthDate.getFullYear(), month: lastMonthDate.getMonth() + 1 });
              onClose();
            }}
            className="inline-flex min-h-8 items-center rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Last month
          </button>
          <button
            type="button"
            onClick={() => {
              setDraftRange(undefined);
              onSelectMonth({ year: viewedMonth.getFullYear(), month: viewedMonth.getMonth() + 1 });
              onClose();
            }}
            className="inline-flex min-h-8 items-center rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Full {viewedLabel}
          </button>
          {onClearAll && (
            <button
              type="button"
              onClick={() => {
                setDraftRange(undefined);
                onClearAll();
                onClose();
              }}
              className="inline-flex min-h-8 items-center rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              All periods
            </button>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 pt-0.5">
          {hasRangeSelection ? (
            <button
              type="button"
              onClick={() => {
                setDraftRange(undefined);
                setFocusMode("from");
              }}
              className="inline-flex min-h-9 items-center rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Clear days
            </button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-9 items-center rounded-lg px-3 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleApply}
              className="inline-flex h-9 items-center rounded-lg bg-primary px-3.5 text-xs font-medium text-primary-foreground shadow-neu transition-[transform,box-shadow,opacity] hover:opacity-90 active:scale-[0.98] active:shadow-neu-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Apply
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function SalaryTermCalendarBody({
  activeYear,
  activeMonth,
  activePeriodIndex,
  allowAllTerms = true,
  onSelectTerm,
  onClearAll,
  onClose,
}: {
  activeYear?: number;
  activeMonth?: number;
  activePeriodIndex?: SalaryPeriodIndex | "";
  allowAllTerms?: boolean;
  onSelectTerm: (period: { year: number; month: number; periodIndex: SalaryPeriodIndex | "" }) => void;
  onClearAll?: () => void;
  onClose: () => void;
}) {
  const now = new Date();
  const [viewedMonth, setViewedMonth] = React.useState<Date>(() => {
    if (activeYear && activeMonth) return new Date(activeYear, activeMonth - 1, 1);
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [panelMode, setPanelMode] = React.useState<"months" | "years" | null>(null);

  if (panelMode !== null) {
    return (
      <MonthYearPanel
        selectedYear={viewedMonth.getFullYear()}
        selectedMonth={viewedMonth.getMonth() + 1}
        initialMode={panelMode}
        onSelect={({ year, month }) => {
          setViewedMonth(new Date(year, month - 1, 1));
          setPanelMode(null);
        }}
        footer={
          <button
            type="button"
            onClick={() => setPanelMode(null)}
            className="inline-flex min-h-9 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            Back to pay periods
          </button>
        }
      />
    );
  }

  const viewedYear = viewedMonth.getFullYear();
  const viewedMonthNum = viewedMonth.getMonth() + 1;
  const viewedMonthName = MONTH_NAMES[viewedMonthNum - 1] ?? "";
  const isViewedActiveMonth = activeYear === viewedYear && activeMonth === viewedMonthNum;
  const currentTerm = currentSalaryTerm(now);
  const lastMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const terms = ([1, 2] as const).map((idx) => ({
    periodIndex: idx,
    ...salaryTermInfo(viewedYear, viewedMonthNum, idx),
  }));

  const pick = (year: number, month: number, periodIndex: SalaryPeriodIndex | "") => {
    onSelectTerm({ year, month, periodIndex });
    onClose();
  };

  return (
    <div className="w-[280px]">
      <div className="mb-2.5 flex items-center justify-between gap-1">
        <button
          type="button"
          onClick={() => setViewedMonth(new Date(viewedYear, viewedMonthNum - 2, 1))}
          className="inline-flex size-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Previous month"
        >
          <ChevronLeft className="h-4 w-4" strokeWidth={1.75} />
        </button>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setPanelMode("months")}
            className="inline-flex h-9 items-center gap-1 rounded-lg px-2 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Select month"
          >
            <span>{viewedMonthName}</span>
            <ChevronDown className="h-3 w-3 text-muted-foreground" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={() => setPanelMode("years")}
            className="inline-flex h-9 items-center gap-1 rounded-lg px-2 text-sm font-medium text-foreground tabular-nums transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Select year"
          >
            <span>{viewedYear}</span>
            <ChevronDown className="h-3 w-3 text-muted-foreground" strokeWidth={1.75} />
          </button>
        </div>

        <button
          type="button"
          onClick={() => setViewedMonth(new Date(viewedYear, viewedMonthNum, 1))}
          className="inline-flex size-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Next month"
        >
          <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>

      <div className="space-y-1.5">
        {terms.map((term) => {
          const selected = isViewedActiveMonth && activePeriodIndex === term.periodIndex;
          const isCurrent =
            viewedYear === currentTerm.year &&
            viewedMonthNum === currentTerm.month &&
            term.periodIndex === currentTerm.periodIndex;
          return (
            <button
              key={term.periodIndex}
              type="button"
              onClick={() => pick(viewedYear, viewedMonthNum, term.periodIndex)}
              className={cn(
                "flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected
                  ? "border-primary bg-primary text-primary-foreground shadow-neu-inset"
                  : "border-border bg-input/60 text-foreground hover:bg-muted",
              )}
            >
              <span className="flex items-center gap-2 text-sm font-medium tabular-nums">
                {selected && <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />}
                <span>{term.rangeLabel}</span>
              </span>
              <span className={cn("text-xs tabular-nums", selected ? "text-primary-foreground/85" : "text-muted-foreground")}>
                {isCurrent ? `Current · ${term.dueLabel}` : term.dueLabel}
              </span>
            </button>
          );
        })}

        {allowAllTerms && (
          <button
            type="button"
            onClick={() => pick(viewedYear, viewedMonthNum, "")}
            className={cn(
              "flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              isViewedActiveMonth && !activePeriodIndex
                ? "border-primary/40 bg-primary/10 text-primary"
                : "border-border bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <span>Both pay periods</span>
            <span className="tabular-nums">Full {viewedMonthName.slice(0, 3)} {viewedYear}</span>
          </button>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-1 border-t border-border pt-2.5">
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => pick(currentTerm.year, currentTerm.month, currentTerm.periodIndex)}
            className="inline-flex min-h-8 items-center rounded-md px-2 text-xs font-medium text-primary hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Current term
          </button>
          {allowAllTerms && (
            <button
              type="button"
              onClick={() => pick(currentTerm.year, currentTerm.month, "")}
              className="inline-flex min-h-8 items-center rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              This month
            </button>
          )}
          <button
            type="button"
            onClick={() => pick(lastMonthDate.getFullYear(), lastMonthDate.getMonth() + 1, allowAllTerms ? "" : 1)}
            className="inline-flex min-h-8 items-center rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Last month
          </button>
        </div>
        {onClearAll && (
          <button
            type="button"
            onClick={() => {
              onClearAll();
              onClose();
            }}
            className="inline-flex min-h-8 items-center rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            All periods
          </button>
        )}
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
  periodIndex,
  salaryTerms = false,
  allowRange = true,
  onChange,
  className,
  compact,
  size = "default",
  variant = "default",
}: {
  year: number;
  month: number;
  from?: string;
  to?: string;
  periodIndex?: SalaryPeriodIndex | "";
  salaryTerms?: boolean;
  allowRange?: boolean;
  onChange: (period: PeriodValue) => void;
  className?: string;
  compact?: boolean;
  size?: "compact" | "default";
  variant?: "default" | "pill";
}) {
  const { open, setOpen, draftRange, setDraftRange, handleOpenChange } = usePeriodPopoverState(
    allowRange && !salaryTerms ? from : undefined,
    allowRange && !salaryTerms ? to : undefined,
  );
  const field = React.useContext(FieldControlContext);

  const label = formatRangeButtonText({
    year,
    month,
    from: allowRange && !salaryTerms ? from : undefined,
    to: allowRange && !salaryTerms ? to : undefined,
    periodIndex,
    salaryTerms,
    compact,
  });
  const compactSize = size === "compact";

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          id={field?.id}
          aria-describedby={field?.describedBy}
          className={cn(
            variant === "pill"
              ? "inline-flex h-8 items-center gap-2 rounded-full border-0 bg-transparent px-2.5 text-xs font-medium text-foreground tabular-nums shadow-none outline-none transition-colors duration-150 hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring/20 data-[state=open]:bg-primary/10 data-[state=open]:text-primary"
              : cn(
                  "inline-flex items-center gap-2 rounded-lg border border-border bg-input px-3 font-medium text-foreground tabular-nums shadow-neu-inset outline-none transition-[transform,box-shadow,background-color,color] duration-150 hover:bg-muted active:shadow-neu focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20",
                  field ? "h-11 w-full justify-between text-base sm:text-sm" : compactSize ? "h-10 text-sm" : "h-11 text-sm",
                ),
            className,
          )}
          aria-label={salaryTerms ? "Choose salary pay period" : allowRange ? "Choose dates, month, and year" : "Choose month and year"}
        >
          <span className="inline-flex min-w-0 items-center gap-2">
            <CalendarDays className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.5} />
            <span className="truncate">{label}</span>
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align={field ? "start" : "end"}
        className="w-auto p-3"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        {salaryTerms ? (
          <SalaryTermCalendarBody
            activeYear={year}
            activeMonth={month}
            activePeriodIndex={periodIndex}
            allowAllTerms={false}
            onSelectTerm={(next) => onChange({ year: next.year, month: next.month, periodIndex: next.periodIndex })}
            onClose={() => setOpen(false)}
          />
        ) : (
          <PeriodCalendarBody
            activeYear={year}
            activeMonth={month}
            allowRange={allowRange}
            draftRange={draftRange}
            setDraftRange={setDraftRange}
            onApplyRange={(next) => onChange(next)}
            onSelectMonth={(next) => onChange(next)}
            onClose={() => setOpen(false)}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Optional date-range, month, and year filter using a single calendar popover with All periods reset. */
export function OptionalPeriodPicker({
  year,
  month,
  from,
  to,
  periodIndex,
  salaryTerms = false,
  allowRange = true,
  onChange,
  className,
  variant = "default",
}: {
  year: number | "";
  month: number | "";
  from?: string;
  to?: string;
  periodIndex?: SalaryPeriodIndex | "";
  salaryTerms?: boolean;
  allowRange?: boolean;
  onChange: (period: OptionalPeriodValue) => void;
  className?: string;
  variant?: "default" | "pill";
}) {
  const { open, setOpen, draftRange, setDraftRange, handleOpenChange } = usePeriodPopoverState(
    allowRange && !salaryTerms ? from : undefined,
    allowRange && !salaryTerms ? to : undefined,
  );

  const hasFilter = month !== "" || year !== "" || Boolean(periodIndex) || Boolean(from) || Boolean(to);
  const label = formatRangeButtonText({ year, month, from, to, periodIndex, salaryTerms, compact: true });

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            variant === "pill"
              ? "inline-flex h-8 items-center gap-1.5 rounded-full border-0 bg-transparent px-2.5 text-xs font-medium text-foreground tabular-nums shadow-none outline-none transition-colors duration-150 hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring/20 data-[state=open]:bg-primary/10 data-[state=open]:text-primary"
              : "inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-input px-3 text-sm font-medium text-foreground tabular-nums shadow-neu-inset outline-none transition-[transform,box-shadow,background-color,color] duration-150 hover:bg-muted active:shadow-neu focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20",
            !hasFilter && "text-muted-foreground",
            className,
          )}
          aria-label={salaryTerms ? "Filter by salary month and pay period" : "Filter by date range, month, and year"}
        >
          <CalendarDays className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.5} />
          <span className="truncate">{label}</span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-auto p-3"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        {salaryTerms ? (
          <SalaryTermCalendarBody
            activeYear={typeof year === "number" ? year : undefined}
            activeMonth={typeof month === "number" ? month : undefined}
            activePeriodIndex={periodIndex}
            allowAllTerms
            onSelectTerm={(next) => onChange({ year: next.year, month: next.month, periodIndex: next.periodIndex })}
            onClearAll={
              hasFilter
                ? () => {
                    onChange({ year: "", month: "", periodIndex: "" });
                  }
                : undefined
            }
            onClose={() => setOpen(false)}
          />
        ) : (
          <PeriodCalendarBody
            activeYear={typeof year === "number" ? year : undefined}
            activeMonth={typeof month === "number" ? month : undefined}
            allowRange={allowRange}
            draftRange={draftRange}
            setDraftRange={setDraftRange}
            onApplyRange={(next) => onChange(next)}
            onSelectMonth={(next) => onChange(next)}
            onClearAll={
              hasFilter
                ? () => {
                    onChange({ year: "", month: "" });
                  }
                : undefined
            }
            onClose={() => setOpen(false)}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

export function usePeriod() {
  const now = new Date();
  return React.useState<PeriodValue>({ year: now.getFullYear(), month: now.getMonth() + 1 });
}
