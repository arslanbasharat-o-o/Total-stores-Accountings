"use client";

import * as React from "react";
import { Filter, Search } from "lucide-react";
import { Button, Input } from "@/components/ui";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export function SalaryColumnFilter({
  label,
  values,
  selected,
  onChange,
}: {
  label: string;
  values: string[];
  selected?: string[];
  onChange: (values: string[] | undefined) => void;
}) {
  const [search, setSearch] = React.useState("");
  const visibleValues = values.filter((value) => value.toLowerCase().includes(search.trim().toLowerCase()));
  const active = selected !== undefined;
  const selectedValues = selected ?? [];

  return (
    <Popover onOpenChange={(open) => { if (!open) setSearch(""); }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Filter ${label}`}
          aria-pressed={active}
          className={`inline-flex size-7 items-center justify-center rounded-md transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? "text-primary" : "text-muted-foreground"}`}
        >
          <Filter className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-2">
        <div className="mb-2 text-xs font-semibold text-foreground">Filter {label}</div>
        <div className="relative mb-2">
          <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search values" aria-label={`Search ${label} values`} className="h-8 pl-7 text-xs" />
        </div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => onChange([...visibleValues])}>Select visible</Button>
          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => onChange(undefined)}>Clear</Button>
        </div>
        <div className="max-h-56 overflow-y-auto overscroll-contain border-t border-border pt-1">
          {visibleValues.length ? visibleValues.map((value) => {
            const checked = selectedValues.includes(value);
            return (
              <label key={value} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs text-foreground hover:bg-muted">
                <input
                  type="checkbox"
                  checked={!active || checked}
                  onChange={() => onChange(active
                    ? checked ? selectedValues.filter((item) => item !== value) : [...selectedValues, value]
                    : values.filter((item) => item !== value))}
                  className="size-3.5 rounded border-border accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <span className="truncate">{value}</span>
              </label>
            );
          }) : <div className="px-2 py-3 text-xs text-muted-foreground">No values</div>}
        </div>
      </PopoverContent>
    </Popover>
  );
}
