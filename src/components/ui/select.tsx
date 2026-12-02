"use client";

import * as React from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { FieldControlContext } from "@/components/ui/primitives";

const EMPTY_VALUE = "__EMPTY_OPTION__";

const SelectRoot = SelectPrimitive.Root;
const SelectValue = SelectPrimitive.Value;

const SelectTrigger = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger>
>(({ className, children, ...props }, ref) => (
  <SelectPrimitive.Trigger
    ref={ref}
    className={cn(
      "inline-flex h-11 w-full items-center justify-between gap-2 rounded-lg border border-border bg-input px-3 py-2 text-base text-foreground shadow-neu-inset outline-none transition-colors duration-150 ease-out placeholder:text-muted-foreground hover:bg-muted focus:border-ring focus:ring-2 focus:ring-ring/20 disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-50 sm:text-sm [&>span]:truncate [&>span]:text-left",
      className,
    )}
    {...props}
  >
    {children}
    <SelectPrimitive.Icon asChild>
      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
    </SelectPrimitive.Icon>
  </SelectPrimitive.Trigger>
));
SelectTrigger.displayName = SelectPrimitive.Trigger.displayName;

const SelectContent = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content>
>(({ className, children, position = "popper", ...props }, ref) => (
  <SelectPrimitive.Portal>
    <SelectPrimitive.Content
      ref={ref}
      position={position}
      sideOffset={6}
      className={cn(
        "relative z-[60] origin-[var(--radix-select-content-transform-origin)] max-h-72 min-w-[8rem] overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-float duration-150 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95",
        position === "popper" &&
          "data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1",
        className,
      )}
      {...props}
    >
      <SelectPrimitive.ScrollUpButton className="flex cursor-default items-center justify-center py-1 text-muted-foreground">
        <ChevronUp className="h-3.5 w-3.5" strokeWidth={1.75} />
      </SelectPrimitive.ScrollUpButton>
      <SelectPrimitive.Viewport
        className={cn(
          "p-1",
          position === "popper" && "w-full min-w-[var(--radix-select-trigger-width)]",
        )}
      >
        {children}
      </SelectPrimitive.Viewport>
      <SelectPrimitive.ScrollDownButton className="flex cursor-default items-center justify-center py-1 text-muted-foreground">
        <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.75} />
      </SelectPrimitive.ScrollDownButton>
    </SelectPrimitive.Content>
  </SelectPrimitive.Portal>
));
SelectContent.displayName = SelectPrimitive.Content.displayName;

const SelectItem = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item>
>(({ className, children, ...props }, ref) => (
  <SelectPrimitive.Item
    ref={ref}
    className={cn(
      "relative flex min-h-10 w-full cursor-pointer select-none items-center rounded-lg py-2 pl-7 pr-2 text-sm font-medium outline-none transition-colors focus:bg-muted focus:text-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
      className,
    )}
    {...props}
  >
    <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
      <SelectPrimitive.ItemIndicator>
        <Check className="h-3.5 w-3.5 text-primary" strokeWidth={2} />
      </SelectPrimitive.ItemIndicator>
    </span>
    <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
  </SelectPrimitive.Item>
));
SelectItem.displayName = SelectPrimitive.Item.displayName;

interface ParsedOption {
  value: string;
  label: React.ReactNode;
  disabled?: boolean;
}

function collectOptions(children: React.ReactNode): ParsedOption[] {
  const options: ParsedOption[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    if (child.type === React.Fragment) {
      const fragProps = child.props as { children?: React.ReactNode };
      options.push(...collectOptions(fragProps.children));
      return;
    }
    if (child.type === "option") {
      const props = child.props as React.OptionHTMLAttributes<HTMLOptionElement>;
      const rawValue = props.value === undefined ? String(props.children ?? "") : String(props.value);
      options.push({
        value: rawValue === "" ? EMPTY_VALUE : rawValue,
        label: props.children,
        disabled: props.disabled,
      });
    }
  });
  return options;
}

/** Drop-in Radix UI styled select supporting native <option> children and onChange handlers. */
export const Select = React.forwardRef<HTMLButtonElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  (
    {
      className,
      children,
      value,
      defaultValue,
      onChange,
      disabled,
      required,
      name,
      id,
      "aria-label": ariaLabel,
      "aria-describedby": describedBy,
      "aria-invalid": invalid,
    },
    ref,
  ) => {
    const options = React.useMemo(() => collectOptions(children), [children]);
    const field = React.useContext(FieldControlContext);

    const encode = (v: string | number | readonly string[] | undefined) => {
      if (v === undefined) return undefined;
      const str = String(v);
      return str === "" ? EMPTY_VALUE : str;
    };

    const handleValueChange = (next: string) => {
      const decoded = next === EMPTY_VALUE ? "" : next;
      onChange?.({
        target: { value: decoded, name: name ?? "" },
        currentTarget: { value: decoded, name: name ?? "" },
      } as React.ChangeEvent<HTMLSelectElement>);
    };

    return (
      <SelectRoot
        value={encode(value)}
        defaultValue={encode(defaultValue)}
        onValueChange={handleValueChange}
        disabled={disabled}
        required={required}
        name={name}
      >
        <SelectTrigger
          ref={ref}
          id={id ?? field?.id}
          aria-label={ariaLabel}
          aria-describedby={[field?.describedBy, describedBy].filter(Boolean).join(" ") || undefined}
          aria-invalid={invalid ?? field?.invalid ?? undefined}
          aria-required={required || undefined}
          className={className}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((opt, idx) => (
            <SelectItem key={`${opt.value}-${idx}`} value={opt.value} disabled={opt.disabled}>
              {opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </SelectRoot>
    );
  },
);
Select.displayName = "Select";
