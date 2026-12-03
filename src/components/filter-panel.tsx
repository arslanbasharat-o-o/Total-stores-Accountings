"use client";

import type { ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export function FilterPanel({ children, active = false }: { children: ReactNode; active?: boolean }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="secondary" size="sm">
          <SlidersHorizontal className="size-4" aria-hidden="true" />
          Filters{active && <span className="size-2 rounded-full bg-primary" aria-label="Active filters" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 max-w-[calc(100vw-2rem)] p-3" aria-label="Filters">
        <div className="flex flex-col items-stretch gap-2 [&_select]:!w-full [&_select]:!max-w-none">
          {children}
        </div>
      </PopoverContent>
    </Popover>
  );
}
