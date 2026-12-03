"use client";

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "relative inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg font-medium transition-[transform,box-shadow,background-color,color] duration-150 ease-out active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        primary: "bg-primary text-primary-foreground shadow-neu hover:brightness-95 active:shadow-neu-inset",
        secondary: "border border-border bg-card text-foreground shadow-neu hover:bg-muted active:shadow-neu-inset",
        ghost: "text-muted-foreground hover:bg-muted hover:text-foreground",
        danger: "bg-destructive text-destructive-foreground shadow-neu hover:opacity-90 active:shadow-neu-inset",
      },
      size: {
        sm: "h-10 px-3.5 text-sm",
        md: "h-11 px-5 text-sm",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  },
);

interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  loading?: boolean;
  loadingLabel?: string;
  success?: boolean;
  successLabel?: string;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant,
      size,
      type = "button",
      loading = false,
      loadingLabel = "Working…",
      success = false,
      successLabel = "Saved",
      children,
      disabled,
      onClick,
      "aria-label": ariaLabel,
      ...props
    },
    ref,
  ) => {
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        aria-label={loading ? loadingLabel : success ? successLabel : ariaLabel}
        onClick={onClick}
        className={cn(
          buttonVariants({ variant, size }),
          loading && "disabled:opacity-100",
          success && !loading && "bg-success text-success-foreground shadow-neu-inset disabled:opacity-100",
          className,
        )}
        {...props}
      >
        <span className={cn("inline-flex min-w-0 items-center gap-2", (loading || success) && "invisible")} aria-hidden={loading || success || undefined}>{children}</span>
        {(loading || success) && (
          <span role="status" className="absolute inset-0 flex items-center justify-center gap-1.5 overflow-hidden px-1 text-xs">
            {loading && <Loader2 className="size-3.5 shrink-0 motion-safe:animate-spin" aria-hidden="true" />}
            <span className="truncate">{loading ? loadingLabel : successLabel}</span>
          </span>
        )}
      </button>
    );
  },
);
Button.displayName = "Button";
