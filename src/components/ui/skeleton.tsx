import * as React from "react";
import { cn } from "@/lib/utils";

export function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("ui-skeleton rounded-md", className)} {...props} />;
}

function kpiGridClass(count: 3 | 4 | 5 | 6): string {
  if (count === 3) return "mb-6 grid grid-cols-2 gap-4 sm:grid-cols-3 [&>*:last-child]:col-span-2 sm:[&>*:last-child]:col-span-1";
  if (count === 5) return "mb-6 grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-5 [&>*:last-child]:col-span-2 lg:[&>*:last-child]:col-span-1";
  if (count === 6) return "mb-6 grid grid-cols-2 gap-4 md:grid-cols-6";
  return "mb-6 grid grid-cols-2 gap-4 md:grid-cols-4";
}

export function KpiSkeletonStrip({
  count = 4,
  className,
}: {
  count?: 3 | 4 | 5 | 6;
  className?: string;
}) {
  return (
    <div className={cn(kpiGridClass(count), className)} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-neu sm:p-5">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-7 w-28" />
        </div>
      ))}
    </div>
  );
}

export function TableSkeleton({
  rows = 6,
  columns = 6,
  showToolbar = true,
}: {
  rows?: number;
  columns?: number;
  showToolbar?: boolean;
}) {
  const widths = ["w-28", "w-24", "w-20", "w-32", "w-20", "w-24", "w-16", "w-20"];
  return (
    <div aria-hidden="true">
      {showToolbar && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <Skeleton className="h-8 w-44 rounded-full" />
            <Skeleton className="h-8 w-24 rounded-full" />
            <Skeleton className="h-8 w-28 rounded-full" />
          </div>
          <Skeleton className="h-8 w-24 rounded-lg" />
        </div>
      )}
      <div className="overflow-hidden">
        <div className="grid border-b border-border bg-muted/40 px-4 py-3" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap: "1rem" }}>
          {Array.from({ length: columns }, (_, c) => (
            <Skeleton key={c} className={cn("h-3", widths[c % widths.length])} />
          ))}
        </div>
        <div className="divide-y divide-border/70">
          {Array.from({ length: rows }, (_, r) => (
            <div key={r} className="grid items-center px-4 py-3.5" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap: "1rem" }}>
              {Array.from({ length: columns }, (_, c) => (
                <Skeleton
                  key={c}
                  className={cn(
                    "h-4",
                    c === 0 ? "w-32" : widths[(r + c) % widths.length],
                    c === columns - 1 && "ml-auto w-14",
                  )}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function LoadingBar({ active }: { active: boolean }) {
  if (!active) return null;
  return <div className="ui-loading-bar" aria-hidden="true" />;
}

export function DashboardSkeleton({ label }: { label?: string }) {
  return (
    <div className="space-y-6 pb-8" role="status" aria-busy="true" aria-live="polite">
      <span className="sr-only">{label ?? "Loading dashboard"}</span>
      <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
        <Skeleton className="h-7 w-36" />
        <Skeleton className="h-9 w-72 max-w-full rounded-full" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="min-h-28 space-y-3 rounded-xl border border-border bg-card p-5 shadow-neu">
            <Skeleton className="h-3 w-28" />
            <Skeleton className="h-7 w-32" />
            <Skeleton className="h-3 w-24" />
          </div>
        ))}
      </div>
      <div className="space-y-3" aria-hidden="true">
        <Skeleton className="h-4 w-36" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="min-h-28 space-y-3 rounded-xl border border-border bg-card p-5 shadow-neu">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-7 w-28" />
              <Skeleton className="h-3 w-36" />
            </div>
          ))}
        </div>
      </div>
      <div className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-neu" aria-hidden="true">
        <Skeleton className="h-4 w-36" />
        <Skeleton className="h-3 w-full rounded-full" />
        <div className="grid gap-3 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-4 w-40" />
          ))}
        </div>
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(340px,1fr)]" aria-hidden="true">
        <div className="rounded-xl border border-border bg-card p-5 shadow-neu">
          <Skeleton className="mb-4 h-4 w-48" />
          <Skeleton className="h-64 w-full" />
        </div>
        <div className="rounded-xl border border-border bg-card p-5 shadow-neu">
          <Skeleton className="mb-4 h-4 w-40" />
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    </div>
  );
}

export function LoadingBlock({
  label,
  kpiCount = 4,
  rows = 6,
  showHeader = true,
  showKpis = true,
}: {
  label?: string;
  kpiCount?: 0 | 3 | 4 | 5 | 6;
  rows?: number;
  showHeader?: boolean;
  showKpis?: boolean;
}) {
  return (
    <div className="space-y-6" role="status" aria-busy="true" aria-live="polite">
      <span className="sr-only">{label ?? "Loading"}</span>
      {showHeader && (
        <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center" aria-hidden="true">
          <Skeleton className="h-7 w-40" />
          <div className="flex flex-wrap items-center gap-2">
            <Skeleton className="h-9 w-28 rounded-lg" />
            <Skeleton className="h-9 w-32 rounded-lg" />
          </div>
        </div>
      )}
      {showKpis && kpiCount > 0 && <KpiSkeletonStrip count={kpiCount as 3 | 4 | 5 | 6} className="mb-0" />}
      <div className="overflow-hidden rounded-xl border border-border bg-card shadow-neu" aria-hidden="true">
        <TableSkeleton rows={rows} columns={6} />
      </div>
    </div>
  );
}
