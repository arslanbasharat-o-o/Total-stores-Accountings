"use client";

import * as React from "react";
import { Check, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Input, Select } from "@/components/ui";

interface InlineEditBaseProps {
  value: string;
  displayValue?: React.ReactNode;
  ariaLabel: string;
  disabled?: boolean;
  className?: string;
  onSave: (value: string) => Promise<void>;
}

function InlineDisplay({
  value,
  displayValue,
  ariaLabel,
  disabled,
  className,
  onDoubleClick,
  onKeyDown,
}: Omit<InlineEditBaseProps, "onSave"> & {
  onDoubleClick: () => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      className={cn(
        "min-h-9 max-w-full rounded-md px-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        !disabled && "cursor-text hover:bg-primary/10",
        disabled && "cursor-default",
        className,
      )}
      disabled={disabled}
      title={disabled ? undefined : "Double-click or press Enter to edit"}
      aria-label={ariaLabel}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
    >
      {displayValue ?? (value || "—")}
    </button>
  );
}

export function InlineEdit({
  value,
  displayValue,
  ariaLabel,
  disabled = false,
  className,
  onSave,
  inputMode,
  placeholder,
  type,
}: InlineEditBaseProps & {
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  placeholder?: string;
  type?: React.HTMLInputTypeAttribute;
}) {
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(value);
  const [saving, setSaving] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const committing = React.useRef(false);

  React.useEffect(() => {
    if (!editing) setDraft(value);
  }, [editing, value]);

  React.useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  const start = () => {
    if (disabled || saving) return;
    setDraft(value);
    setEditing(true);
  };

  const cancel = () => {
    if (saving) return;
    setDraft(value);
    setEditing(false);
  };

  const commit = async () => {
    if (committing.current || saving) return;
    committing.current = true;
    const next = draft.trim();
    if (next === value.trim()) {
      setEditing(false);
      committing.current = false;
      return;
    }
    setSaving(true);
    try {
      await onSave(next);
      setEditing(false);
    } finally {
      setSaving(false);
      committing.current = false;
    }
  };

  if (!editing) {
    return (
      <InlineDisplay
        value={value}
        displayValue={displayValue}
        ariaLabel={ariaLabel}
        disabled={disabled}
        className={className}
        onDoubleClick={start}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            start();
          }
        }}
      />
    );
  }

  return (
    <div className="flex min-w-32 items-center gap-1">
      <Input
        ref={inputRef}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void commit();
          }
          if (event.key === "Escape") {
            event.preventDefault();
            cancel();
          }
        }}
        aria-label={ariaLabel}
        placeholder={placeholder}
        inputMode={inputMode}
        type={type}
        disabled={saving}
        className="h-9 min-w-0 px-2 text-sm"
      />
      <button
        type="button"
        className="inline-flex size-9 shrink-0 items-center justify-center rounded-md text-success hover:bg-success/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => void commit()}
        disabled={saving}
        aria-label={`Save ${ariaLabel}`}
      >
        <Check className="size-4" aria-hidden="true" />
      </button>
      <button
        type="button"
        className="inline-flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        onMouseDown={(event) => event.preventDefault()}
        onClick={cancel}
        disabled={saving}
        aria-label={`Cancel ${ariaLabel}`}
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}

export function InlineSelect({
  value,
  displayValue,
  ariaLabel,
  options,
  disabled = false,
  className,
  onSave,
}: InlineEditBaseProps & {
  options: { value: string; label: string }[];
}) {
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(value);
  const [saving, setSaving] = React.useState(false);
  const selectRef = React.useRef<HTMLButtonElement>(null);
  const committing = React.useRef(false);

  React.useEffect(() => {
    if (!editing) setDraft(value);
  }, [editing, value]);

  React.useEffect(() => {
    if (editing) {
      selectRef.current?.focus();
      selectRef.current?.click();
    }
  }, [editing]);

  const start = () => {
    if (disabled || saving) return;
    setDraft(value);
    setEditing(true);
  };

  const cancel = () => {
    if (saving) return;
    setDraft(value);
    setEditing(false);
  };

  const commit = async (next = draft) => {
    if (committing.current || saving) return;
    committing.current = true;
    if (next === value) {
      setEditing(false);
      committing.current = false;
      return;
    }
    setSaving(true);
    try {
      await onSave(next);
      setEditing(false);
    } finally {
      setSaving(false);
      committing.current = false;
    }
  };

  if (!editing) {
    return (
      <InlineDisplay
        value={value}
        displayValue={displayValue}
        ariaLabel={ariaLabel}
        disabled={disabled}
        className={className}
        onDoubleClick={start}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            start();
          }
        }}
      />
    );
  }

  return (
    <div className="flex min-w-40 items-center gap-1">
      <Select
        ref={selectRef}
        value={draft}
        onChange={(event) => {
          const next = event.target.value;
          setDraft(next);
          void commit(next);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            cancel();
          }
        }}
        onBlur={() => void commit()}
        aria-label={ariaLabel}
        disabled={saving}
        className="h-9 min-w-0 text-sm"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
      <button
        type="button"
        className="inline-flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        onMouseDown={(event) => event.preventDefault()}
        onClick={cancel}
        disabled={saving}
        aria-label={`Cancel ${ariaLabel}`}
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}
