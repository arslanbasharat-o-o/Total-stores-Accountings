"use client";

import * as React from "react";
import { useSheetSave } from "@/components/ui/sheet-save";
import { cn } from "@/lib/utils";
import { Input, Select } from "@/components/ui";

interface InlineEditBaseProps {
  value: string;
  displayValue?: React.ReactNode;
  ariaLabel: string;
  disabled?: boolean;
  align?: "left" | "right";
  className?: string;
  onSave: (value: string) => Promise<void>;
}

function InlineDisplay({
  value,
  displayValue,
  ariaLabel,
  disabled,
  align = "left",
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
        "-mx-1.5 inline-flex min-h-9 max-w-[calc(100%+0.75rem)] items-center rounded-md px-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        align === "right" ? "justify-end text-right tabular-nums" : "justify-start text-left",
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
  align = "left",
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
  const sheetSave = useSheetSave();
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(value);
  const [saving, setSaving] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const committing = React.useRef(false);
  const canceling = React.useRef(false);

  React.useEffect(() => {
    if (!editing) setDraft(value);
  }, [editing, value]);

  React.useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const start = () => {
    if (disabled || saving) return;
    setDraft(value);
    setEditing(true);
  };

  const cancel = () => {
    if (saving) return;
    sheetSave.cancel();
    canceling.current = true;
    setDraft(value);
    setEditing(false);
    requestAnimationFrame(() => { canceling.current = false; });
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
      await sheetSave.save(async () => { await onSave(next); });
      setEditing(false);
    } catch {
      // The caller reports the save error. Keep the field open so it can be corrected.
      requestAnimationFrame(() => inputRef.current?.focus());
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
        align={align}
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
    <div className="w-full min-w-0">
      <Input
        ref={inputRef}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (canceling.current) return;
          void commit();
        }}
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
        className={cn("h-9 w-full min-w-0 max-w-full px-2 text-sm", align === "right" && "text-right tabular-nums")}
      />
    </div>
  );
}

export function InlineSelect({
  value,
  displayValue,
  ariaLabel,
  options,
  disabled = false,
  align = "left",
  className,
  onSave,
}: InlineEditBaseProps & {
  options: { value: string; label: string }[];
}) {
  const sheetSave = useSheetSave();
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(value);
  const [saving, setSaving] = React.useState(false);
  const selectRef = React.useRef<HTMLButtonElement>(null);
  const committing = React.useRef(false);
  const canceling = React.useRef(false);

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
    sheetSave.cancel();
    canceling.current = true;
    setDraft(value);
    setEditing(false);
    requestAnimationFrame(() => { canceling.current = false; });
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
      await sheetSave.save(async () => { await onSave(next); });
      setEditing(false);
    } catch {
      // The caller reports the save error. Keep the selection open for a retry.
      requestAnimationFrame(() => selectRef.current?.focus());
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
        align={align}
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
    <div className="w-full min-w-0">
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
        onBlur={() => {
          if (canceling.current) return;
          void commit();
        }}
        aria-label={ariaLabel}
        disabled={saving}
        className="h-9 w-full min-w-0 max-w-full text-sm"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </div>
  );
}
