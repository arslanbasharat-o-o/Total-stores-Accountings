"use client";

import * as React from "react";
import { DayPicker, DayFlag, SelectionState, UI, type DateRange } from "react-day-picker";
import { format, isValid, parse } from "date-fns";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { MONTH_NAMES } from "@/lib/dates";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { FieldControlContext } from "@/components/ui/primitives";

export type { DateRange };

const SHORT_MONTHS = MONTH_NAMES.map((m) => m.slice(0, 3));

const DAY_PICKER_CLASS_NAMES = {
  [UI.Root]: "w-full select-none",
  [UI.Months]: "w-full",
  [UI.Month]: "w-full",
  [UI.MonthCaption]: "hidden",
  [UI.Nav]: "hidden",
  [UI.MonthGrid]: "w-full border-collapse",
  [UI.Weekdays]: "grid grid-cols-7 mb-1",
  [UI.Weekday]: "text-center text-[11px] font-medium text-muted-foreground py-1",
  [UI.Weeks]: "space-y-0.5",
  [UI.Week]: "grid grid-cols-7",
  [UI.Day]: "flex items-center justify-center p-0 text-center",
  [UI.DayButton]:
    "inline-flex size-10 items-center justify-center rounded-lg text-sm font-medium text-foreground tabular-nums transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
  [DayFlag.today]: "[&>button]:border [&>button]:border-primary/40 [&:not([aria-selected=true])>button]:text-primary",
  [DayFlag.outside]: "[&>button]:text-muted-foreground/45",
  [DayFlag.disabled]: "[&>button]:opacity-35 [&>button]:pointer-events-none",
  [SelectionState.selected]:
    "[&>button]:bg-primary [&>button]:!text-primary-foreground [&>button]:shadow-neu-inset [&>button]:hover:bg-primary",
  [SelectionState.range_start]:
    "bg-primary/15 rounded-l-lg [&>button]:bg-primary [&>button]:!text-primary-foreground [&>button]:shadow-neu-inset [&>button]:hover:bg-primary",
  [SelectionState.range_end]:
    "bg-primary/15 rounded-r-lg [&>button]:bg-primary [&>button]:!text-primary-foreground [&>button]:shadow-neu-inset [&>button]:hover:bg-primary",
  [SelectionState.range_middle]:
    "bg-primary/15 rounded-none [&>button]:bg-transparent [&>button]:!text-foreground [&>button]:rounded-none [&>button]:hover:bg-primary/20",
};

/** Month grid with a toggleable year selector. */
export function MonthYearPanel({
  selectedYear,
  selectedMonth,
  initialMode = "months",
  onSelect,
  footer,
}: {
  selectedYear?: number;
  selectedMonth?: number;
  initialMode?: "months" | "years";
  onSelect: (period: { year: number; month: number }) => void;
  footer?: React.ReactNode;
}) {
  const now = new Date();
  const baseYear = selectedYear ?? now.getFullYear();
  const [view, setView] = React.useState<"months" | "years">(initialMode);
  const [viewYear, setViewYear] = React.useState(baseYear);
  const [decadeStart, setDecadeStart] = React.useState(() => Math.floor((baseYear - 1) / 12) * 12 + 1);

  React.useEffect(() => {
    setView(initialMode);
  }, [initialMode]);

  React.useEffect(() => {
    if (selectedYear !== undefined) {
      setViewYear(selectedYear);
      setDecadeStart(Math.floor((selectedYear - 1) / 12) * 12 + 1);
    }
  }, [selectedYear]);

  const years = Array.from({ length: 12 }, (_, i) => decadeStart + i);
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;

  return (
    <div className="w-[280px]">
      <div className="mb-3 flex items-center justify-between">
        <button
          type="button"
          onClick={() =>
            view === "months" ? setViewYear((y) => y - 1) : setDecadeStart((d) => d - 12)
          }
          className="inline-flex size-10 items-center justify-center rounded-lg text-muted-foreground transition-[transform,box-shadow,background-color,color] hover:bg-muted hover:text-foreground active:shadow-neu-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={view === "months" ? "Previous year" : "Previous years"}
        >
          <ChevronLeft className="h-4 w-4" strokeWidth={1.75} />
        </button>

        <button
          type="button"
          onClick={() => setView((v) => (v === "months" ? "years" : "months"))}
          className="inline-flex h-10 items-center gap-1 rounded-lg px-2.5 text-sm font-medium text-foreground tabular-nums transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span>{view === "months" ? viewYear : `${decadeStart} – ${decadeStart + 11}`}</span>
          <ChevronDown
            className={cn("h-3.5 w-3.5 text-muted-foreground transition-transform", view === "years" && "rotate-180")}
            strokeWidth={1.75}
          />
        </button>

        <button
          type="button"
          onClick={() =>
            view === "months" ? setViewYear((y) => y + 1) : setDecadeStart((d) => d + 12)
          }
          className="inline-flex size-10 items-center justify-center rounded-lg text-muted-foreground transition-[transform,box-shadow,background-color,color] hover:bg-muted hover:text-foreground active:shadow-neu-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={view === "months" ? "Next year" : "Next years"}
        >
          <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>

      {view === "months" ? (
        <div className="grid grid-cols-3 gap-2">
          {SHORT_MONTHS.map((label, idx) => {
            const monthNum = idx + 1;
            const isSelected = selectedYear === viewYear && selectedMonth === monthNum;
            const isCurrent = currentYear === viewYear && currentMonth === monthNum;
            return (
              <button
                key={label}
                type="button"
                onClick={() => onSelect({ year: viewYear, month: monthNum })}
                className={cn(
                  "h-10 rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isSelected
                    ? "bg-primary text-primary-foreground"
                    : isCurrent
                      ? "border border-primary/40 bg-primary/10 text-primary hover:bg-primary/20"
                      : "text-foreground hover:bg-muted",
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-2">
          {years.map((y) => {
            const isSelected = selectedYear === y;
            const isCurrent = currentYear === y;
            return (
              <button
                key={y}
                type="button"
                onClick={() => {
                  setViewYear(y);
                  setView("months");
                }}
                className={cn(
                  "h-10 rounded-lg text-sm font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isSelected
                    ? "bg-primary text-primary-foreground"
                    : isCurrent
                      ? "border border-primary/40 bg-primary/10 text-primary hover:bg-primary/20"
                      : "text-foreground hover:bg-muted",
                )}
              >
                {y}
              </button>
            );
          })}
        </div>
      )}

      {footer && <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-2.5">{footer}</div>}
    </div>
  );
}

function monthKey(date: Date | undefined): number | undefined {
  return date && isValid(date) ? date.getFullYear() * 12 + date.getMonth() : undefined;
}

/** Single-day or date-range calendar with Year -> Month -> Day drill-down navigation. */
export function Calendar({
  mode = "single",
  selected,
  onSelect,
  selectedRange,
  onSelectRange,
  defaultMonth,
  month,
  onDisplayMonthChange,
  onMonthSelect,
}: {
  mode?: "single" | "range";
  selected?: Date;
  onSelect?: (date: Date | undefined) => void;
  selectedRange?: DateRange;
  onSelectRange?: (range: DateRange | undefined, selectedDay: Date) => void;
  defaultMonth?: Date;
  month?: Date;
  onDisplayMonthChange?: (month: Date) => void;
  onMonthSelect?: (period: { year: number; month: number }) => void;
}) {
  const [internalMonth, setInternalMonth] = React.useState<Date>(
    () => month ?? (mode === "range" ? selectedRange?.to ?? selectedRange?.from : selected) ?? defaultMonth ?? new Date(),
  );
  const [panelMode, setPanelMode] = React.useState<"months" | "years" | null>(null);

  const selectedMonthKey = mode === "single" ? monthKey(selected) : undefined;
  const defaultMonthKey = monthKey(defaultMonth);
  const prevDefaultKeyRef = React.useRef<number | undefined>(defaultMonthKey);

  React.useEffect(() => {
    if (selectedMonthKey !== undefined && selected) {
      setInternalMonth(new Date(selected.getFullYear(), selected.getMonth(), 1));
    }
  }, [selectedMonthKey, selected]);

  React.useEffect(() => {
    if (defaultMonthKey !== undefined && defaultMonth && defaultMonthKey !== prevDefaultKeyRef.current) {
      prevDefaultKeyRef.current = defaultMonthKey;
      setInternalMonth(new Date(defaultMonth.getFullYear(), defaultMonth.getMonth(), 1));
    }
  }, [defaultMonthKey, defaultMonth]);

  const displayMonth = month && isValid(month) ? month : internalMonth;

  const updateDisplayMonth = (next: Date) => {
    const normalized = new Date(next.getFullYear(), next.getMonth(), 1);
    setInternalMonth(normalized);
    onDisplayMonthChange?.(normalized);
  };

  if (panelMode !== null) {
    return (
      <MonthYearPanel
        selectedYear={displayMonth.getFullYear()}
        selectedMonth={displayMonth.getMonth() + 1}
        initialMode={panelMode}
        onSelect={({ year, month: m }) => {
          updateDisplayMonth(new Date(year, m - 1, 1));
          onMonthSelect?.({ year, month: m });
          setPanelMode(null);
        }}
        footer={
          <button
            type="button"
            onClick={() => setPanelMode(null)}
            className="inline-flex min-h-9 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            Back to days
          </button>
        }
      />
    );
  }

  return (
    <div className="w-[280px]">
      <div className="mb-2 flex items-center justify-between gap-1">
        <button
          type="button"
          onClick={() => updateDisplayMonth(new Date(displayMonth.getFullYear(), displayMonth.getMonth() - 1, 1))}
          className="inline-flex size-10 items-center justify-center rounded-lg text-muted-foreground transition-[transform,box-shadow,background-color,color] hover:bg-muted hover:text-foreground active:shadow-neu-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Previous month"
        >
          <ChevronLeft className="h-4 w-4" strokeWidth={1.75} />
        </button>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setPanelMode("months")}
            className="inline-flex h-10 items-center gap-1 rounded-lg px-2 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Select month"
          >
            <span>{format(displayMonth, "MMMM")}</span>
            <ChevronDown className="h-3 w-3 text-muted-foreground" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={() => setPanelMode("years")}
            className="inline-flex h-10 items-center gap-1 rounded-lg px-2 text-sm font-medium text-foreground tabular-nums transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Select year"
          >
            <span>{format(displayMonth, "yyyy")}</span>
            <ChevronDown className="h-3 w-3 text-muted-foreground" strokeWidth={1.75} />
          </button>
        </div>

        <button
          type="button"
          onClick={() => updateDisplayMonth(new Date(displayMonth.getFullYear(), displayMonth.getMonth() + 1, 1))}
          className="inline-flex size-10 items-center justify-center rounded-lg text-muted-foreground transition-[transform,box-shadow,background-color,color] hover:bg-muted hover:text-foreground active:shadow-neu-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Next month"
        >
          <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>

      {mode === "range" ? (
        <DayPicker
          mode="range"
          selected={selectedRange}
          onSelect={(range, selectedDay) => onSelectRange?.(range, selectedDay)}
          month={displayMonth}
          onMonthChange={updateDisplayMonth}
          showOutsideDays
          classNames={DAY_PICKER_CLASS_NAMES}
        />
      ) : (
        <DayPicker
          mode="single"
          selected={selected}
          onSelect={onSelect}
          month={displayMonth}
          onMonthChange={updateDisplayMonth}
          showOutsideDays
          classNames={DAY_PICKER_CLASS_NAMES}
        />
      )}
    </div>
  );
}

function parseIsoDate(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const parsed = parse(value.slice(0, 10), "yyyy-MM-dd", new Date());
  return isValid(parsed) ? parsed : undefined;
}

/** Date input backed by a calendar popover. */
export function DatePicker({
  value,
  onChange,
  placeholder = "Pick a date",
  disabled = false,
  required = false,
  allowClear = false,
  className,
  "aria-label": ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  allowClear?: boolean;
  className?: string;
  "aria-label"?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const field = React.useContext(FieldControlContext);
  const selectedDate = parseIsoDate(value);

  return (
    <div className="relative">
      {required && (
        <input
          tabIndex={-1}
          value={value}
          onChange={() => {}}
          required
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-0"
        />
      )}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            id={field?.id}
            aria-describedby={field?.describedBy}
            aria-label={ariaLabel}
            className={cn(
              "inline-flex h-11 w-full items-center justify-between gap-2 rounded-lg border border-border bg-input px-3 py-2 text-base text-foreground shadow-neu-inset outline-none transition-[transform,box-shadow,background-color,color] duration-150 ease-out hover:bg-muted active:shadow-neu focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-50 sm:text-sm",
              !selectedDate && "text-muted-foreground",
              className,
            )}
          >
            <span className="truncate tabular-nums">
              {selectedDate ? format(selectedDate, "MMM d, yyyy") : placeholder}
            </span>
            <CalendarDays className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.5} />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-auto p-3"
          onOpenAutoFocus={(event) => event.preventDefault()}
        >
          <Calendar
            selected={selectedDate}
            onSelect={(day) => {
              onChange(day ? format(day, "yyyy-MM-dd") : "");
              if (day) setOpen(false);
            }}
          />
          <div className="mt-3 flex items-center justify-between border-t border-border pt-2">
            <button
              type="button"
              onClick={() => {
                onChange(format(new Date(), "yyyy-MM-dd"));
                setOpen(false);
              }}
              className="inline-flex min-h-10 items-center rounded-md px-2 text-sm font-medium text-primary hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Today
            </button>
            {allowClear && value ? (
              <button
                type="button"
                onClick={() => {
                  onChange("");
                  setOpen(false);
                }}
                className="inline-flex min-h-10 items-center rounded-md px-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Clear
              </button>
            ) : (
              <span />
            )}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
