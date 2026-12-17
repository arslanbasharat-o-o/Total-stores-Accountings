"use client";

import * as React from "react";
import { Check, ChevronDown } from "lucide-react";
import { formatDate } from "@/lib/dates";
import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export interface StoreAssignmentHistoryEntry {
  id?: string;
  storeId: string;
  storeName: string;
  effectiveFrom: string | Date;
  effectiveTo: string | Date | null;
  isCurrent?: boolean;
}

export interface SimpleStoreOption {
  id: string;
  name: string;
  state?: string | null;
}

function StoreDots({ count }: { count: number }) {
  if (count <= 0) {
    return (
      <span className="inline-flex items-center" aria-hidden="true">
        <span className="size-2 rounded-full border border-muted-foreground/60" />
      </span>
    );
  }
  const visible = Math.min(count, 4);
  return (
    <span className="inline-flex items-center gap-0.5" aria-hidden="true">
      {Array.from({ length: visible }, (_, i) => (
        <span key={i} className="size-2 rounded-full bg-primary" />
      ))}
      {count > 4 && <span className="ml-0.5 text-xs font-semibold text-primary">+{count - 4}</span>}
    </span>
  );
}

function formatHistoryDates(from: string | Date, to: string | Date | null) {
  const fromStr = formatDate(from);
  if (!to) return `Since ${fromStr}`;
  return `${fromStr} – ${formatDate(to)}`;
}

/**
 * Displays an employee's store(s) with representative dots (1 dot = 1 store, 2 dots = 2 stores...),
 * an expanded hover card showing current stores and assignment history, and optional inline store editing.
 */
export function EmployeeStoreCell({
  displayLabel,
  currentStores,
  history,
  allStores,
  selectedStoreId,
  mode = "single",
  editable = false,
  lockedReason,
  ariaLabel,
  onSelectSingle,
  onSaveMultiple,
}: {
  displayLabel?: string;
  currentStores: { id: string; name: string }[];
  history: StoreAssignmentHistoryEntry[];
  allStores?: SimpleStoreOption[];
  selectedStoreId?: string;
  mode?: "single" | "multi" | "both";
  editable?: boolean;
  lockedReason?: string;
  ariaLabel: string;
  onSelectSingle?: (storeId: string) => Promise<void> | void;
  onSaveMultiple?: (storeIds: string[]) => Promise<void> | void;
}) {
  const [open, setOpen] = React.useState(false);
  const [editOpen, setEditOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [panelMode, setPanelMode] = React.useState<"single" | "multi">(() =>
    mode === "multi" || (mode === "both" && !editable) ? "multi" : "single",
  );
  const currentStoreKey = currentStores.map((s) => s.id).join("|");
  const [singleDraft, setSingleDraft] = React.useState<string>(() => selectedStoreId ?? "");
  const [multiDraft, setMultiDraft] = React.useState<string[]>(() => currentStores.map((s) => s.id));
  const closeTimer = React.useRef<number | null>(null);
  const canEditAny = Boolean(allStores && allStores.length > 0 && (editable || (mode === "both" && Boolean(onSaveMultiple))));

  React.useEffect(() => {
    if (!open || !editOpen) {
      setMultiDraft(currentStoreKey ? currentStoreKey.split("|") : []);
      setSingleDraft(selectedStoreId ?? "");
    }
  }, [currentStoreKey, selectedStoreId, open, editOpen]);

  React.useEffect(() => {
    if (mode === "multi") setPanelMode("multi");
    else if (mode === "single") setPanelMode("single");
    else if (!editable && onSaveMultiple) setPanelMode("multi");
    else if (!open) setPanelMode("single");
  }, [mode, editable, onSaveMultiple, open]);

  React.useEffect(() => {
    return () => {
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
    };
  }, []);

  const clearTimer = () => {
    if (closeTimer.current) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };

  const openHover = () => {
    clearTimer();
    setOpen(true);
  };

  const scheduleClose = () => {
    if (editOpen || busy) return;
    clearTimer();
    closeTimer.current = window.setTimeout(() => {
      setOpen(false);
    }, 160);
  };

  const openEditor = () => {
    clearTimer();
    if (canEditAny) {
      setMultiDraft(currentStoreKey ? currentStoreKey.split("|") : []);
      setSingleDraft(selectedStoreId ?? "");
      setEditOpen(true);
    }
    setOpen(true);
  };

  const closeEditor = () => {
    if (busy) return;
    clearTimer();
    setEditOpen(false);
    setOpen(false);
  };

  const activeCount = currentStores.length;
  const label =
    displayLabel ??
    (activeCount === 0
      ? "No generic store"
      : activeCount === 1
        ? currentStores[0].name
        : `${currentStores[0].name} +${activeCount - 1}`);

  const pastHistory = history.filter((item) => item.effectiveTo !== null);
  const currentHistoryMap = new Map<string, StoreAssignmentHistoryEntry>();
  for (const item of history) {
    if (item.effectiveTo === null && !currentHistoryMap.has(item.storeId)) {
      currentHistoryMap.set(item.storeId, item);
    }
  }

  const handleSingleSave = async () => {
    if (!onSelectSingle || busy || !singleDraft) return;
    if (singleDraft === selectedStoreId) {
      closeEditor();
      return;
    }
    setBusy(true);
    try {
      await onSelectSingle(singleDraft);
      setEditOpen(false);
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const handleMultiSave = async (nextIds: string[]) => {
    if (!onSaveMultiple || busy) return;
    setBusy(true);
    try {
      await onSaveMultiple(nextIds);
      setEditOpen(false);
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const dotDescription = activeCount === 0 ? "No generic store" : `${activeCount} ${activeCount === 1 ? "store" : "stores"}`;

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          if (editOpen || busy) return;
          setEditOpen(false);
          setOpen(false);
          return;
        }
        setOpen(true);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          onMouseEnter={openHover}
          onMouseLeave={scheduleClose}
          onDoubleClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            openEditor();
          }}
          onClick={(event) => {
            clearTimer();
            if (canEditAny && typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)")?.matches) {
              event.preventDefault();
              openEditor();
              return;
            }
            if (canEditAny && !editOpen) {
              // Hover opens preview; double-click enters locked edit mode.
              setOpen(true);
            }
          }}
          title={canEditAny ? "Hover to inspect · Double-click to edit stores" : undefined}
          aria-label={`${ariaLabel} (${dotDescription})`}
          className={cn(
            "-mx-1.5 inline-flex min-h-8 max-w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            canEditAny ? "hover:bg-muted/80" : "hover:bg-muted/50",
          )}
        >
          <StoreDots count={activeCount} />
          <span className={cn("truncate", activeCount === 0 ? "text-muted-foreground" : "text-foreground")}>
            {label}
          </span>
          {canEditAny && (
            <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" strokeWidth={1.75} />
          )}
        </button>
      </PopoverTrigger>

      <PopoverContent
        align="start"
        onMouseEnter={openHover}
        onMouseLeave={scheduleClose}
        onPointerDownOutside={(event) => {
          if (editOpen || busy) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (editOpen || busy) event.preventDefault();
        }}
        onFocusOutside={(event) => {
          if (editOpen || busy) event.preventDefault();
        }}
        onEscapeKeyDown={(event) => {
          if (busy) {
            event.preventDefault();
            return;
          }
          if (editOpen) closeEditor();
        }}
        onOpenAutoFocus={(event) => {
          if (!editOpen) event.preventDefault();
        }}
        className="w-80 max-w-[calc(100vw-2rem)] p-3"
      >
        <div className="space-y-3">
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-foreground">
                Current {activeCount === 1 ? "store" : "stores"} ({activeCount})
              </p>
              <StoreDots count={activeCount} />
            </div>
            {activeCount === 0 ? (
              <p className="text-xs text-muted-foreground">No generic store assigned</p>
            ) : (
              <ul className="space-y-1">
                {currentStores.map((store) => {
                  const activeEntry = currentHistoryMap.get(store.id);
                  return (
                    <li key={store.id} className="flex items-center justify-between gap-2 rounded-md bg-muted/50 px-2.5 py-1.5 text-xs">
                      <span className="flex min-w-0 items-center gap-2 font-medium text-foreground">
                        <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                        <span className="truncate">{store.name}</span>
                      </span>
                      {activeEntry && (
                        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                          {formatHistoryDates(activeEntry.effectiveFrom, null)}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {pastHistory.length > 0 && (
            <div className="border-t border-border pt-2.5">
              <p className="mb-1.5 text-xs font-medium text-foreground">Store history</p>
              <ul className="max-h-28 space-y-1 overflow-y-auto pr-1">
                {pastHistory.map((entry, idx) => (
                  <li key={entry.id ?? `${entry.storeId}-${idx}`} className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span className="truncate text-foreground/85">{entry.storeName}</span>
                    <span className="shrink-0 text-xs tabular-nums">
                      {formatHistoryDates(entry.effectiveFrom, entry.effectiveTo)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {canEditAny && !editOpen && (
            <p className="border-t border-border pt-2 text-xs text-muted-foreground">
              Double-click store cell to assign or change stores.
            </p>
          )}

          {canEditAny && editOpen && allStores && (
            <div className="border-t border-border pt-2.5">
              {mode === "both" && editable && Boolean(onSaveMultiple) && (
                <div className="mb-2 grid grid-cols-2 gap-1 rounded-lg bg-muted p-1" role="tablist" aria-label="Store edit mode">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={panelMode === "single"}
                    onClick={() => setPanelMode("single")}
                    className={cn(
                      "rounded-md px-2 py-1 text-xs font-medium transition-colors",
                      panelMode === "single" ? "bg-card text-foreground shadow-neu" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    Salary store
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={panelMode === "multi"}
                    onClick={() => setPanelMode("multi")}
                    className={cn(
                      "rounded-md px-2 py-1 text-xs font-medium transition-colors",
                      panelMode === "multi" ? "bg-card text-foreground shadow-neu" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    Assign stores
                  </button>
                </div>
              )}

              {(mode === "single" || (mode === "both" && panelMode === "single" && editable)) ? (
                <>
                  <p className="mb-1.5 text-xs font-medium text-foreground">Select store for this salary</p>
                  <div className="max-h-44 space-y-0.5 overflow-y-auto pr-1">
                    {allStores.map((store) => {
                      const isSelected = store.id === singleDraft;
                      return (
                        <button
                          key={store.id}
                          type="button"
                          disabled={busy}
                          onClick={() => setSingleDraft(store.id)}
                          className={cn(
                            "flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            isSelected ? "bg-primary/10 font-medium text-primary" : "text-foreground hover:bg-muted",
                          )}
                        >
                          <span className="truncate">{store.name}</span>
                          {isSelected && <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />}
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-2.5 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={closeEditor}
                      className="inline-flex h-8 items-center rounded-md border border-border bg-card px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={busy || !singleDraft}
                      onClick={() => void handleSingleSave()}
                      className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground shadow-neu hover:opacity-90 disabled:opacity-50"
                    >
                      {busy ? "Saving…" : "Save store"}
                    </button>
                  </div>
                </>
              ) : onSaveMultiple ? (
                <>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <p className="text-xs font-medium text-foreground">Assign current stores</p>
                    {multiDraft.length > 0 && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setMultiDraft([])}
                        className="text-xs font-medium text-muted-foreground hover:text-foreground"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <div className="max-h-44 space-y-1 overflow-y-auto pr-1">
                    {allStores.map((store) => {
                      const checked = multiDraft.includes(store.id);
                      return (
                        <label
                          key={store.id}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-xs text-foreground hover:bg-muted"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={busy}
                            onChange={(e) => {
                              setMultiDraft((current) =>
                                e.target.checked
                                  ? [...new Set([...current, store.id])]
                                  : current.filter((id) => id !== store.id),
                              );
                            }}
                            className="size-3.5 rounded border-border accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          />
                          <span className="truncate">{store.name}</span>
                        </label>
                      );
                    })}
                  </div>
                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {multiDraft.length} {multiDraft.length === 1 ? "store" : "stores"}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={closeEditor}
                        className="inline-flex h-8 items-center rounded-md border border-border bg-card px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleMultiSave(multiDraft)}
                        className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground shadow-neu hover:opacity-90 disabled:opacity-50"
                      >
                        {busy ? "Saving…" : "Save stores"}
                      </button>
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          )}

          {!editable && lockedReason && (
            <p className="border-t border-border pt-2 text-xs text-muted-foreground">{lockedReason}</p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export interface StoreActiveEmployeeItem {
  id: string;
  name: string;
  storeCount: number;
  currentStores: { id: string; name: string; effectiveFrom: string | Date }[];
  history: StoreAssignmentHistoryEntry[];
}

/**
 * Displays a store's employee count with multi-store dot indicators and a hover window
 * listing current employees and their store history.
 */
export function StoreEmployeesHoverCell({
  count,
  employees,
  storeName,
}: {
  count: number;
  employees: StoreActiveEmployeeItem[];
  storeName: string;
}) {
  const [open, setOpen] = React.useState(false);
  const closeTimer = React.useRef<number | null>(null);

  React.useEffect(() => {
    return () => {
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
    };
  }, []);

  const clearTimer = () => {
    if (closeTimer.current) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };

  const maxStores = employees.reduce((max, emp) => Math.max(max, emp.storeCount), count > 0 ? 1 : 0);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          onMouseEnter={() => {
            clearTimer();
            setOpen(true);
          }}
          onMouseLeave={() => {
            clearTimer();
            closeTimer.current = window.setTimeout(() => setOpen(false), 160);
          }}
          onClick={() => {
            clearTimer();
            setOpen((prev) => !prev);
          }}
          className="inline-flex min-h-8 items-center justify-end gap-2 rounded-md px-1.5 py-1 text-xs font-medium text-foreground tabular-nums transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`${count} active employees at ${storeName}`}
        >
          {count > 0 && <StoreDots count={maxStores} />}
          <span>{count}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        onMouseEnter={() => {
          clearTimer();
          setOpen(true);
        }}
        onMouseLeave={() => {
          clearTimer();
          closeTimer.current = window.setTimeout(() => setOpen(false), 160);
        }}
        onOpenAutoFocus={(event) => event.preventDefault()}
        className="w-80 max-w-[calc(100vw-2rem)] p-3"
      >
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-foreground">
              {storeName} · {count} {count === 1 ? "employee" : "employees"}
            </p>
          </div>
          {employees.length === 0 ? (
            <p className="text-xs text-muted-foreground">No active employees assigned to this store</p>
          ) : (
            <ul className="max-h-64 space-y-2 overflow-y-auto pr-1">
              {employees.map((emp) => {
                const past = emp.history.filter((h) => h.effectiveTo !== null);
                return (
                  <li key={emp.id} className="rounded-md border border-border/70 bg-muted/35 p-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-foreground">{emp.name}</span>
                      <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground tabular-nums">
                        <StoreDots count={emp.storeCount} />
                        <span>{emp.storeCount} {emp.storeCount === 1 ? "store" : "stores"}</span>
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Current: {emp.currentStores.map((s) => s.name).join(", ")}
                    </p>
                    {past.length > 0 && (
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        Previous: {past.slice(0, 2).map((h) => `${h.storeName} (${formatHistoryDates(h.effectiveFrom, h.effectiveTo)})`).join(" · ")}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
