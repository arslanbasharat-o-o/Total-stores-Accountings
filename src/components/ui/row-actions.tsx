"use client";

import * as React from "react";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

/**
 * The shared row-action affordance for dense admin tables. Keep the trigger
 * visually quiet, but large enough for touch and always named for assistive
 * technology. Menu content stays with the row so each page can preserve its
 * own permissions and workflows.
 */
export function RowActions({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className={cn("h-10 w-10 shrink-0 p-0", className)}
          aria-label={label}
          title={label}
        >
          <MoreHorizontal className="size-4" strokeWidth={1.75} aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52 max-w-[calc(100vw-2rem)]">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
