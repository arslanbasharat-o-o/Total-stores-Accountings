"use client";

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
import { statusStyle } from "@/lib/status";

const badgeVariants = cva(
  "inline-flex items-center whitespace-nowrap text-xs font-medium leading-none",
  {
    variants: {
      tone: {
        neutral: "text-muted-foreground",
        blue: "text-info",
        green: "text-success",
        amber: "text-warning",
        red: "text-danger",
      },
    },
    defaultVariants: {
      tone: "neutral",
    },
  },
);

interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ children, className, tone, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ tone }), className)} {...props}>
      {children}
    </span>
  );
}

export function StatusBadge({ status, label }: { status: string | null | undefined; label?: string }) {
  const style = statusStyle(status);
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-foreground">
      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", style.dot)} aria-hidden="true" />
      <span>{label ?? style.label}</span>
    </span>
  );
}
