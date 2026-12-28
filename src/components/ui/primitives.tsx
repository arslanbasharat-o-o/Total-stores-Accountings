"use client";

import { SheetControls, SheetFrame, sheetColorRules, useSheetView } from "./sheet-view";
import { useColumnOrder, orderRows } from "./column-order";
import * as React from "react";
import { cn } from "@/lib/utils";
import { canViewColumn } from "@/lib/auth/access";
import { useOptionalApp } from "@/components/providers";
import { formatCents } from "@/lib/money";
import { Button } from "@/components/ui/button";
import { ColumnVisibilityMenu } from "@/components/ui/column-visibility-menu";

const INPUT_CLASS =
  "h-11 w-full rounded-lg border border-border bg-input px-3 py-2 text-base text-foreground shadow-neu-inset outline-none transition-colors duration-150 ease-out placeholder:text-muted-foreground focus:border-ring focus:ring-2 focus:ring-ring/20 disabled:cursor-not-allowed disabled:bg-muted sm:text-sm";

interface FieldControl {
  id: string;
  describedBy?: string;
  invalid?: boolean;
}

export const FieldControlContext = React.createContext<FieldControl | null>(null);

function mergeDescribedBy(...values: (string | undefined)[]) {
  const ids = values.flatMap((value) => value?.split(/\s+/) ?? []).filter(Boolean);
  return ids.length ? Array.from(new Set(ids)).join(" ") : undefined;
}

function hasRequiredControl(children: React.ReactNode): boolean {
  return React.Children.toArray(children).some((child) => {
    if (!React.isValidElement(child)) return false;
    const props = child.props as { required?: boolean; children?: React.ReactNode };
    return Boolean(props.required) || hasRequiredControl(props.children);
  });
}

export function Money({
  cents,
  className,
  tone,
}: {
  cents: number;
  className?: string;
  tone?: "muted";
}) {
  return (
    <span
      className={cn(
        "tabular-nums",
        tone === "muted" && "text-muted-foreground",
        cents < 0 && "text-danger",
        className,
      )}
    >
      {formatCents(cents)}
    </span>
  );
}

export function Field({
  label,
  hint,
  error,
  children,
  className,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: React.ReactNode;
  className?: string;
}) {
  const id = React.useId();
  const hintId = hint ? id + "-hint" : undefined;
  const errorId = error ? id + "-error" : undefined;
  const describedBy = mergeDescribedBy(hintId, errorId);
  const context = { id, describedBy, invalid: Boolean(error) };
  const required = hasRequiredControl(children);
  const connectedChildren = React.Children.map(children, (child) => {
    if (!React.isValidElement(child) || typeof child.type !== "string") return child;
    if (!["input", "select", "textarea"].includes(child.type)) return child;
    const props = child.props as React.HTMLAttributes<HTMLElement>;
    return React.cloneElement(child as React.ReactElement<React.HTMLAttributes<HTMLElement>>, {
      id: props.id ?? id,
      "aria-describedby": mergeDescribedBy(props["aria-describedby"], describedBy),
      "aria-invalid": error ? true : props["aria-invalid"],
    });
  });

  return (
    <div className={className}>
      <label htmlFor={id} className="mb-2 block text-sm font-medium text-foreground">
        {label}
        {required && (
          <>
            <span aria-hidden="true"> *</span>
            <span className="sr-only"> (required)</span>
          </>
        )}
      </label>
      <FieldControlContext.Provider value={context}>{connectedChildren}</FieldControlContext.Provider>
      {hint && <p id={hintId} className="readable-copy mt-2 max-w-prose text-xs leading-relaxed text-muted-foreground">{hint}</p>}
      {error && <p id={errorId} className="readable-copy mt-2 max-w-prose text-xs leading-relaxed text-danger" role="alert">{error}</p>}
    </div>
  );
}

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, id, "aria-describedby": describedBy, "aria-invalid": invalid, ...props }, ref) => {
    const field = React.useContext(FieldControlContext);
    return (
      <input
        ref={ref}
        id={id ?? field?.id}
        aria-describedby={mergeDescribedBy(field?.describedBy, describedBy)}
        aria-invalid={invalid ?? field?.invalid ?? undefined}
        {...props}
        className={cn(INPUT_CLASS, className)}
      />
    );
  },
);
Input.displayName = "Input";

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, id, "aria-describedby": describedBy, "aria-invalid": invalid, ...props }, ref) => {
    const field = React.useContext(FieldControlContext);
    return (
      <textarea
        ref={ref}
        id={id ?? field?.id}
        aria-describedby={mergeDescribedBy(field?.describedBy, describedBy)}
        aria-invalid={invalid ?? field?.invalid ?? undefined}
        {...props}
        className={cn(INPUT_CLASS, "min-h-[80px]", className)}
      />
    );
  },
);
Textarea.displayName = "Textarea";

function tableCellText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(tableCellText).join(" ");
  if (!React.isValidElement(node)) return "";
  const props = node.props as { children?: React.ReactNode; columnLabel?: string; "aria-label"?: string };
  return props.columnLabel ?? props["aria-label"] ?? tableCellText(props.children);
}

function tableHeaderLabels(children: React.ReactNode): string[] {
  const rows: React.ReactElement<{ children?: React.ReactNode }>[] = [];
  const collectRows = (node: React.ReactNode) => {
    React.Children.forEach(node, (child) => {
      if (!React.isValidElement(child)) return;
      const element = child as React.ReactElement<{ children?: React.ReactNode }>;
      if (element.type === "tr") rows.push(element);
      else if (element.type === React.Fragment || typeof element.type === "string") collectRows(element.props.children);
    });
  };
  const findHeader = (node: React.ReactNode) => {
    React.Children.forEach(node, (child) => {
      if (!React.isValidElement(child)) return;
      const element = child as React.ReactElement<{ children?: React.ReactNode }>;
      if (element.type === "thead") collectRows(element.props.children);
      else if (element.type === React.Fragment) findHeader(element.props.children);
    });
  };
  findHeader(children);

  const row = rows.at(-1);
  if (!row) return [];
  const cells: React.ReactElement[] = [];
  const collectCells = (node: React.ReactNode) => {
    React.Children.forEach(node, (child) => {
      if (!React.isValidElement(child)) return;
      if (child.type === "th" || child.type === Th) cells.push(child);
      else if (child.type === React.Fragment) {
        collectCells((child as React.ReactElement<{ children?: React.ReactNode }>).props.children);
      }
    });
  };
  collectCells(row.props.children);
  return cells.map((cell, index) => {
    const props = cell.props as { children?: React.ReactNode; columnLabel?: string; "aria-label"?: string };
    return tableCellText(props.columnLabel ?? props["aria-label"] ?? props.children).trim() || `Column ${index + 1}`;
  });
}

export function Table({
  children,
  className,
  scrollClassName,
  toolbar,
  empty,
  columnVisibility,
  tableKey,
  sheetTitle,
}: {
  children: React.ReactNode;
  className?: string;
  scrollClassName?: string;
  toolbar?: React.ReactNode;
  empty?: React.ReactNode;
  columnVisibility?: boolean;
  tableKey?: string;
  sheetTitle?: string;
}) {
  const app = useOptionalApp();
  const user = app?.user ?? null;
  const tableId = React.useId();
  const columnLabels = tableHeaderLabels(children);
  const layout = useColumnOrder(columnLabels);
  const sheet = useSheetView(columnLabels, tableKey);
  const colorRules = sheetColorRules(`table[data-column-visibility-id="${tableId}"]`, layout.order.map(String), sheet.colors);
  const signature = columnLabels.join("\u001f");
  const [visibility, setVisibility] = React.useState<{ signature: string; hidden: Set<number> }>({ signature: "", hidden: new Set() });
  const hidden = React.useMemo(
    () => (visibility.signature === signature ? visibility.hidden : new Set<number>()),
    [visibility, signature],
  );
  const disallowedIndices = React.useMemo(() => {
    const blocked = new Set<number>();
    if (!tableKey || !user) return blocked;
    columnLabels.forEach((label, index) => {
      if (label && !canViewColumn(user, tableKey, label)) blocked.add(index);
    });
    return blocked;
  }, [columnLabels, tableKey, user]);
  const effectiveHidden = React.useMemo(() => {
    if (!disallowedIndices.size) return hidden;
    return new Set([...hidden, ...disallowedIndices]);
  }, [hidden, disallowedIndices]);
  const selector = `table[data-column-visibility-id="${tableId}"]`;
  const hiddenRules = [...effectiveHidden].map((index) => {
    const column = layout.order.indexOf(index) + 1;
    return `${selector} > thead tr > :nth-child(${column}):not([colspan]), ${selector} > tbody tr > :nth-child(${column}):not([colspan]), ${selector} > tfoot tr > :nth-child(${column}):not([colspan]) { display: none !important; }`;
  }).join("\n");

  const visibleMenuColumns = columnLabels
    .map((label, index) => ({
      id: String(index),
      label,
      visible: !hidden.has(index),
      blocked: disallowedIndices.has(index),
    }))
    .filter((entry) => !entry.blocked);

  const showColumnMenu = (columnVisibility ?? Boolean(toolbar)) && visibleMenuColumns.length > 0;
  const colorColumns = visibleMenuColumns
    .filter(({ label }) => !label.toLowerCase().startsWith("select all"))
    .map(({ id, label }) => ({ id, label }));
  const columnMenu = showColumnMenu ? (
    <ColumnVisibilityMenu
      columns={visibleMenuColumns.map(({ id, label, visible }) => ({ id, label, visible }))}
      onChange={(id, visible) => {
        const index = Number(id);
        setVisibility((current) => {
          const next = current.signature === signature ? new Set(current.hidden) : new Set<number>();
          if (visible) next.delete(index);
          else next.add(index);
          return { signature, hidden: next };
        });
      }}
    />
  ) : null;

  return (
    <SheetFrame
      view={sheet}
      title={sheetTitle ?? tableKey ?? "Sheet"}
      actions={
        showColumnMenu ? (
          <>
            <SheetControls view={sheet} columns={colorColumns} showFullButton={false} />
            {columnMenu}
          </>
        ) : undefined
      }
    >
      {!sheet.full && (toolbar || showColumnMenu) && (
        <div
          className={cn(
            "flex flex-wrap items-center gap-3 border-b border-border px-5 py-3",
            toolbar ? "justify-between" : "justify-end",
          )}
        >
          {toolbar && <div className="flex flex-wrap items-center gap-2">{toolbar}</div>}
          {showColumnMenu && (
            <div className="flex flex-wrap items-center gap-2">
              <SheetControls view={sheet} columns={colorColumns} />
              {columnMenu}
            </div>
          )}
        </div>
      )}
      {colorRules && <style>{colorRules}</style>}
      {hiddenRules && <style>{hiddenRules}</style>}
      <div
        className={cn(
          "overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          sheet.full ? (empty ? "shrink-0" : "min-h-0 flex-1 overflow-y-auto") : scrollClassName,
        )}
      >
        <table
          data-column-visibility-id={tableId}
          className={cn(
            "w-full min-w-[900px] border-collapse text-left text-sm",
            sheet.full && "[&_thead]:sticky [&_thead]:top-0 [&_thead]:z-20 [&_thead]:bg-card",
            className,
          )}
        >
          {orderRows(children, layout)}
        </table>
      </div>
      {empty && (sheet.full ? <div className="flex flex-1 items-center justify-center p-6">{empty}</div> : empty)}
    </SheetFrame>
  );
}

export function Th({
  children,
  className,
  align = "left",
  columnLabel,
  ...drag
}: React.HTMLAttributes<HTMLTableCellElement> & {
  children?: React.ReactNode;
  className?: string;
  align?: "left" | "right";
  columnLabel?: string;
}) {
  return (
    <th
      {...drag}
      scope="col"
      aria-label={columnLabel}
      className={cn(
        "whitespace-nowrap border-b border-r border-border bg-muted/50 px-4 py-2.5 align-middle text-sm font-medium text-muted-foreground last:border-r-0",
        align === "right" && "text-right",
        className,
      )}
    >
      {children}
    </th>
  );
}

export function Td({
  children,
  className,
  align = "left",
}: {
  children?: React.ReactNode;
  className?: string;
  align?: "left" | "right";
}) {
  return (
    <td
      className={cn(
        "border-b border-r border-border/70 px-4 py-2.5 align-middle text-card-foreground last:border-r-0",
        align === "right" && "text-right tabular-nums",
        className,
      )}
    >
      {children}
    </td>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-10 text-center" role="status" aria-live="polite" aria-atomic="true">
      <p className="text-balance text-sm font-medium text-foreground">{title}</p>
      {description && <p className="readable-copy mt-1 max-w-prose text-pretty text-xs leading-relaxed text-muted-foreground">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function StepProgress({ step, total, label }: { step: number; total: number; label: string }) {
  const progress = Math.min(100, Math.max(0, Math.round((step / total) * 100)));
  return (
    <div className="mb-4 max-w-prose" aria-label={`Step ${step} of ${total}: ${label}`}>
      <div className="mb-2 flex items-center justify-between gap-3 text-xs">
        <p className="font-medium text-foreground">Step {step} of {total}: {label}</p>
        <span className="shrink-0 tabular-nums text-muted-foreground">{progress}%</span>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-full border border-border bg-muted"
        role="progressbar"
        aria-label={`Step ${step} of ${total}`}
        aria-valuemin={1}
        aria-valuemax={total}
        aria-valuenow={step}
      >
        <div
          className="h-full origin-left scale-x-0 rounded-full bg-primary motion-safe:transition-transform motion-safe:duration-200"
          style={{ transform: `scaleX(${progress / 100})` }}
        />
      </div>
    </div>
  );
}

export function Alert({
  tone = "info",
  title,
  children,
  className,
}: {
  tone?: "info" | "success" | "warning" | "error";
  title?: string;
  children?: React.ReactNode;
  className?: string;
}) {
  const tones = {
    info: "border-border bg-card text-foreground",
    success: "border-border bg-card text-foreground",
    warning: "border-warning/30 bg-warning/10 text-warning",
    error: "border-destructive/30 bg-destructive/10 text-danger",
  } as const;
  return (
    <div
      className={cn("rounded-lg border px-4 py-3 text-sm shadow-neu", tones[tone], className)}
      role={tone === "error" || tone === "warning" ? "alert" : "status"}
    >
      {title && <p className="font-medium">{title}</p>}
      {children && <div className={cn(title && "mt-1", "readable-copy max-w-prose text-pretty text-xs leading-relaxed")}>{children}</div>}
    </div>
  );
}

export function Pagination({
  page,
  pageCount,
  total,
  onPage,
}: {
  page: number;
  pageCount: number;
  total: number;
  onPage: (page: number) => void;
}) {
  if (pageCount <= 1) return null;
  return (
    <nav className="flex items-center justify-between gap-3 px-4 py-3 text-xs text-muted-foreground" aria-label="Pagination">
      <span className="tabular-nums" aria-live="polite" aria-atomic="true">
        Page {page} of {pageCount} · {total} {total === 1 ? "record" : "records"}
      </span>
      <div className="flex gap-1">
        <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </Button>
        <Button variant="secondary" size="sm" disabled={page >= pageCount} onClick={() => onPage(page + 1)}>
          Next
        </Button>
      </div>
    </nav>
  );
}
