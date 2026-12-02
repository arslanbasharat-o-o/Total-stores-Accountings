"use client";

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Check, Loader2 } from "lucide-react";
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
        sm: "h-10 px-3 text-sm",
        md: "h-11 px-4 text-sm",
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
  success?: boolean;
  successLabel?: string;
}

function trimText(children: React.ReactNode) {
  return React.Children.map(children, (child) => {
    if (typeof child === "string" && child.trim()) {
      return <span className="text-box-trim">{child.trim()}</span>;
    }
    if (typeof child === "number") {
      return <span className="text-box-trim">{child}</span>;
    }
    return child;
  });
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant,
      size,
      type = "button",
      loading = false,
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
    const [useCount, setUseCount] = React.useState(0);

    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        aria-label={success ? successLabel : ariaLabel}
        aria-live={success ? "polite" : undefined}
        data-confirmed={success ? "true" : undefined}
        data-use-count={Math.min(useCount, 5)}
        onClick={(event) => {
          setUseCount((count) => Math.min(count + 1, 5));
          onClick?.(event);
        }}
        className={cn(
          buttonVariants({ variant, size }),
          success && "bg-success text-success-foreground shadow-neu-inset disabled:opacity-100",
          className,
        )}
        {...props}
      >
        {(loading || success) && (
          <span className="button-state-icon" data-loading={loading} data-success={success} aria-hidden="true">
            <Loader2 className="button-loading-icon animate-spin" strokeWidth={1.75} />
            <Check className="button-success-icon" strokeWidth={2} />
          </span>
        )}
        <span className="button-label" aria-hidden={success || undefined}>{trimText(children)}</span>
        <span className="button-confirmation" aria-hidden="true"><span className="text-box-trim">{successLabel}</span></span>
      </button>
    );
  },
);
Button.displayName = "Button";
