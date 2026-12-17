"use client";

import type { ReactNode } from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { Button, Input } from "@/components/ui";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export const FILTER_PILL_CONTROL_CLASS =
  "h-8 rounded-full border-0 bg-transparent px-2.5 text-xs font-medium shadow-none hover:bg-muted/70 focus-visible:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring/20 sm:text-xs";

export function FilterBar({
  children,
  active = false,
  onClear,
  className,
}: {
  children: ReactNode;
  active?: boolean;
  onClear?: () => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label="Filters"
      className={cn(
        "inline-flex w-full max-w-full flex-wrap items-center gap-1 rounded-xl border border-border bg-card px-2 py-1.5 shadow-neu sm:w-auto sm:rounded-full sm:py-1",
        className,
      )}
    >
      {children}
      {active && onClear && (
        <button
          type="button"
          onClick={onClear}
          className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-3.5" aria-hidden="true" />
          Clear
        </button>
      )}
    </div>
  );
}

export function FilterDivider() {
  return <span className="hidden h-4 w-px shrink-0 bg-border sm:inline-block" aria-hidden="true" />;
}

export function FilterSearch({
  value,
  onChange,
  placeholder,
  ariaLabel,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <div className={cn("relative w-full min-w-0 sm:w-auto", className)}>
      <Search
        className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
        strokeWidth={1.75}
        aria-hidden="true"
      />
      <Input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="h-8 w-full rounded-full border-0 bg-transparent pl-8 pr-2 text-xs shadow-none focus:bg-muted/40 focus:ring-0 sm:w-48 sm:text-xs"
      />
    </div>
  );
}

export function FilterPanel({
  children,
  active = false,
  variant = "pill",
  onClear,
}: {
  children: ReactNode;
  active?: boolean;
  variant?: "default" | "pill";
  onClear?: () => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        {variant === "pill" ? (
          <button
            type="button"
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/20 data-[state=open]:bg-muted/70",
              active && "bg-primary/10 text-primary hover:bg-primary/15",
            )}
          >
            <SlidersHorizontal className="size-3.5" aria-hidden="true" />
            Filters
            {active && <span className="size-1.5 rounded-full bg-primary" aria-label="Active filters" />}
          </button>
        ) : (
          <Button variant="secondary" size="sm">
            <SlidersHorizontal className="size-4" aria-hidden="true" />
            Filters{active && <span className="size-2 rounded-full bg-primary" aria-label="Active filters" />}
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 max-w-[calc(100vw-2rem)] p-3" aria-label="More filters">
        <div className="flex flex-col items-stretch gap-2 [&_select]:!w-full [&_select]:!max-w-none">
          {children}
          {active && onClear && (
            <div className="border-t border-border pt-2">
              <Button type="button" variant="ghost" size="sm" onClick={onClear} className="w-full justify-center">
                Clear filters
              </Button>
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
