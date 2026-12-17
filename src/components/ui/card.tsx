"use client";

import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";

export function Card({ id, className, children }: { id?: string; className?: string; children: React.ReactNode }) {
  return (
    <div id={id} className={cn("rounded-xl border border-border bg-card text-card-foreground shadow-neu", className)}>
      {children}
    </div>
  );
}

export function CardHeader({
  title,
  action,
}: {
  title: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
      <h2 className="line-clamp-2 min-w-0 flex-1 basis-36 text-balance text-base font-medium leading-[1.25] text-card-foreground">{title}</h2>
      {action}
    </div>
  );
}

export function PageHeader({
  title,
  actions,
}: {
  title: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col items-start gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-4">
      <div className="min-w-0 flex-1 sm:basis-44">
        <h1 className="page-title line-clamp-2 text-balance font-medium text-foreground">{title}</h1>
      </div>
      {actions && <div className="flex w-full min-w-0 max-w-full flex-wrap items-center gap-2 [&>div]:max-w-full sm:w-auto sm:justify-end">{actions}</div>}
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
  tone = "default",
  onClick,
  href,
  active = false,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  tone?: "default" | "success" | "warning" | "danger";
  onClick?: () => void;
  href?: string;
  active?: boolean;
}) {
  const tones: Record<string, string> = {
    default: "text-card-foreground",
    success: "text-success",
    warning: "text-warning",
    danger: "text-danger",
  };
  const inner = (
    <>
      <p className="text-xs font-medium leading-none text-muted-foreground">{label}</p>
      <p className={cn("mt-2 truncate font-sans text-xl font-medium leading-none tabular-nums sm:text-2xl", tones[tone])}>
        {value}
      </p>
      {hint && <p className="readable-copy mt-2 text-xs leading-[1.4] text-muted-foreground">{hint}</p>}
    </>
  );
  const interactiveClass = cn(
    "block w-full min-w-0 rounded-xl border bg-card p-4 text-left text-card-foreground shadow-neu sm:p-5",
    "transition-[transform,box-shadow,border-color,background-color] duration-150 [transition-timing-function:cubic-bezier(0.23,1,0.32,1)]",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.985]",
    "[@media(hover:hover)_and_(pointer:fine)]:hover:-translate-y-0.5 [@media(hover:hover)_and_(pointer:fine)]:hover:border-primary/40 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-muted/20",
    active ? "border-primary/60 bg-primary/[0.04] ring-1 ring-primary/30" : "border-border",
  );
  if (href) {
    return (
      <Link href={href} className={interactiveClass}>
        {inner}
      </Link>
    );
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-pressed={active} className={interactiveClass}>
        {inner}
      </button>
    );
  }
  return <Card className="min-w-0 p-4 sm:p-5">{inner}</Card>;
}
