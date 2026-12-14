"use client";

import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export interface ColumnVisibilityOption {
  id: string;
  label: string;
  visible: boolean;
  disabled?: boolean;
}

export function ColumnVisibilityMenu({
  columns,
  onChange,
}: {
  columns: ColumnVisibilityOption[];
  onChange: (id: string, visible: boolean) => void;
}) {
  if (!columns.length) return null;
  const visibleCount = columns.filter((column) => column.visible).length;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary" size="sm" aria-label="Choose visible columns">
          <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.5} />
          Columns
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Visible columns</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {columns.map((column) => (
          <DropdownMenuCheckboxItem
            key={column.id}
            checked={column.visible}
            disabled={column.disabled || (column.visible && visibleCount === 1)}
            onCheckedChange={(checked) => onChange(column.id, Boolean(checked))}
          >
            {column.label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
