"use client";

import { SheetControls, SheetFrame, sheetColorRules, useSheetView } from "./sheet-view";
import { useColumnOrder } from "./column-order";
import * as React from "react";
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
  type VisibilityState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { canViewColumn } from "@/lib/auth/access";
import { useOptionalApp } from "@/components/providers";
import { EmptyState } from "@/components/ui/primitives";
import { ColumnVisibilityMenu } from "@/components/ui/column-visibility-menu";

interface DataTableProps<TData> {
  ariaLabel: string;
  data: TData[];
  columns: ColumnDef<TData, unknown>[];
  tableKey?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  toolbar?: React.ReactNode;
  stickyHeader?: boolean;
  stickyFirstColumn?: boolean;
}

export function DataTable<TData>({
  ariaLabel,
  data,
  columns,
  tableKey,
  emptyTitle = "No records found",
  emptyDescription,
  emptyAction,
  toolbar,
  stickyHeader = false,
  stickyFirstColumn = false,
}: DataTableProps<TData>) {
  const app = useOptionalApp();
  const user = app?.user ?? null;
  const permittedColumns = React.useMemo(() => {
    if (!tableKey || !user) return columns;
    return columns.filter((col) => {
      const label = typeof col.header === "string" ? col.header : col.id ?? "";
      if (!label || col.id === "select") return true;
      return canViewColumn(user, tableKey, label);
    });
  }, [columns, tableKey, user]);

  const [sorting, setSorting] = React.useState<SortingState>([]);
  const [columnVisibility, setColumnVisibility] = React.useState<VisibilityState>({});

  const ids = permittedColumns.map((col, i) => col.id ?? ("accessorKey" in col ? String(col.accessorKey).replaceAll(".", "_") : typeof col.header === "string" ? col.header : String(i)));
  const { order, header: dragHeader } = useColumnOrder(ids);
  const columnOrder = order.map(i => ids[i]);
  const sheet = useSheetView(ids, tableKey);
  const sheetId = React.useId();
  const colorRules = sheetColorRules(`table[data-sheet="${sheetId}"]`, columnOrder, sheet.colors);
  const table = useReactTable({
    data,
    columns: permittedColumns,
    state: { sorting, columnVisibility, columnOrder },
    onSortingChange: setSorting,
    onColumnVisibilityChange: setColumnVisibility,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const colorColumns = table
    .getAllColumns()
    .filter((column) => column.id !== "select")
    .map((column) => ({
      id: column.id,
      label: typeof column.columnDef.header === "string" ? column.columnDef.header : column.id,
    }));

  const columnMenu = (
    <ColumnVisibilityMenu
      columns={table
        .getAllColumns()
        .filter((column) => column.getCanHide())
        .map((column) => ({
          id: column.id,
          label: typeof column.columnDef.header === "string" ? column.columnDef.header : column.id,
          visible: column.getIsVisible(),
        }))}
      onChange={(id, visible) => table.getColumn(id)?.toggleVisibility(visible)}
    />
  );

  return (
    <SheetFrame
      view={sheet}
      title={ariaLabel}
      actions={
        <>
          <SheetControls view={sheet} columns={colorColumns} showFullButton={false} />
          {columnMenu}
        </>
      }
    >
      {!sheet.full && <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
        <div className="flex flex-wrap items-center gap-2">{toolbar}</div>
        <div className="flex flex-wrap items-center gap-2">
          <SheetControls view={sheet} columns={colorColumns} />
          {columnMenu}
        </div>
      </div>}
      {colorRules && <style>{colorRules}</style>}

      <div
        className={cn(
          "overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          sheet.full && table.getRowModel().rows.length > 0 && "min-h-0 flex-1 overflow-y-auto",
        )}
        role="region"
        aria-label={`Scrollable ${ariaLabel} table`}
        tabIndex={0}
      >
          <table data-sheet={sheetId} aria-label={ariaLabel} className="w-full min-w-[960px] border-collapse text-left text-sm">
            <thead className={cn((stickyHeader || sheet.full) && "sticky top-0 z-20 bg-card")}>
              {table.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id}>
                  {headerGroup.headers.map((header, headerIndex) => {
                    const canSort = header.column.getCanSort();
                    const sorted = header.column.getIsSorted();
                    const meta = header.column.columnDef.meta as { align?: "left" | "right" | "center"; width?: string } | undefined;
                    return (
                      <th
                        key={header.id}
                        {...dragHeader(ids.indexOf(header.column.id))}
                        scope="col"
                        aria-sort={
                          sorted === "asc"
                            ? "ascending"
                            : sorted === "desc"
                              ? "descending"
                              : undefined
                        }
                        className={cn(
                          "whitespace-nowrap border-b border-r border-border bg-muted/50 px-4 py-2.5 align-middle text-sm font-medium text-muted-foreground last:border-r-0",
                          meta?.align === "right" && "text-right",
                          meta?.align === "center" && "text-center",
                          stickyFirstColumn && headerIndex === 0 && "sticky left-0 z-20 bg-muted shadow-[1px_0_0_hsl(var(--border))]",
                        )}
                        style={meta?.width ? { width: meta.width } : undefined}
                      >
                        {header.isPlaceholder ? null : canSort ? (
                          <button
                            type="button"
                            onClick={header.column.getToggleSortingHandler()}
                            className={cn(
                              "-mx-2 inline-flex min-h-8 items-center gap-1 rounded-md px-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                              meta?.align === "right" && "flex-row-reverse",
                            )}
                          >
                            {flexRender(header.column.columnDef.header, header.getContext())}
                            {sorted === "asc" ? (
                              <ArrowUp className="h-3.5 w-3.5 text-primary" strokeWidth={1.75} aria-hidden="true" />
                            ) : sorted === "desc" ? (
                              <ArrowDown className="h-3.5 w-3.5 text-primary" strokeWidth={1.75} aria-hidden="true" />
                            ) : (
                              <ArrowUpDown className="h-3 w-3 opacity-50" strokeWidth={1.5} aria-hidden="true" />
                            )}
                          </button>
                        ) : (
                          flexRender(header.column.columnDef.header, header.getContext())
                        )}
                      </th>
                    );
                  })}
                </tr>
              ))}
            </thead>
            {table.getRowModel().rows.length > 0 && (
              <tbody>
                {table.getRowModel().rows.map((row) => (
                  <tr key={row.id} className="transition-colors duration-100 hover:bg-muted/40">
                    {row.getVisibleCells().map((cell, cellIndex) => {
                      const meta = cell.column.columnDef.meta as { align?: "left" | "right" | "center"; width?: string } | undefined;
                      return (
                        <td
                          key={cell.id}
                          className={cn(
                            "border-b border-r border-border/70 px-4 py-2.5 align-middle text-card-foreground last:border-r-0",
                            meta?.align === "right" && "text-right tabular-nums",
                            meta?.align === "center" && "text-center",
                            stickyFirstColumn && cellIndex === 0 && "sticky left-0 z-10 bg-card shadow-[1px_0_0_hsl(var(--border))]",
                          )}
                          style={meta?.width ? { width: meta.width } : undefined}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            )}
          </table>
        </div>
        {table.getRowModel().rows.length === 0 && (
          <div className={sheet.full ? "flex flex-1 items-center justify-center p-6" : undefined}>
            <EmptyState title={emptyTitle} description={emptyDescription} action={emptyAction} />
          </div>
        )}
    </SheetFrame>
  );
}
