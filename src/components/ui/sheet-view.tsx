"use client";

import * as React from "react";
import { Maximize2, Minimize2, Palette } from "lucide-react";
import { SheetSaveContext, type SheetSaves } from "./sheet-save";
import { Button } from "./button";
import { usePreferenceOwner } from "../providers";

export function useSheetView(labels: string[], name?: string) {
  const owner = usePreferenceOwner();
  const signature = JSON.stringify(labels);
  const [colors, setColors] = React.useState<Record<string, string>>({});
  const [full, setFull] = React.useState(false);
  const key = typeof window === "undefined" ? "" : JSON.stringify(["sheet-colors", owner, location.pathname, name ?? signature]);
  const [loadedKey, setLoadedKey] = React.useState("");
  React.useEffect(() => {
    let saved: Record<string, string> = {};
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        saved = Object.fromEntries(Object.entries(raw).filter(([, value]) => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)));
      }
    } catch { /* Storage may be unavailable. */ }
    setColors(saved);
    setLoadedKey(key);
  }, [key]);
  function setColor(id: string, color?: string) {
    const next = { ...colors };
    if (color && /^#[0-9a-f]{6}$/i.test(color)) next[id] = color;
    else delete next[id];
    setColors(next);
    if (loadedKey === key) {
      try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Keep session colors. */ }
    }
  }
  React.useEffect(() => {
    if (!full) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, [full]);
  return { colors, setColor, full, setFull };
}

export function SheetControls({ view, columns }: {
  view: ReturnType<typeof useSheetView>;
  columns: { id: string; label: string }[];
}) {
  const details = React.useRef<HTMLDetailsElement>(null);
  return <>
    <details ref={details} className="relative">
      <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium">
        <Palette className="size-4" aria-hidden /> Column colors
      </summary>
      <div className="absolute right-0 z-40 mt-2 max-h-72 w-64 overflow-auto rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-float">
        {columns.map(({ id, label }) => <div key={id} className="flex items-center gap-2 py-1">
          <span className="min-w-0 flex-1 truncate text-sm">{label}</span>
          <input type="color" aria-label={`Color for ${label}`} value={view.colors[id] ?? "#93c5fd"} onChange={e => view.setColor(id, e.target.value)} className="h-8 w-9 cursor-pointer rounded border border-border bg-transparent" />
          {view.colors[id] && <button type="button" className="text-xs text-muted-foreground underline" onClick={() => view.setColor(id)}>Reset</button>}
        </div>)}
      </div>
    </details>
    <Button variant="secondary" size="sm" onClick={() => view.setFull(true)}><Maximize2 className="size-4" /> Full view</Button>
  </>;
}

export function SheetFrame({ view, title, children }: {
  view: ReturnType<typeof useSheetView>; title: string; children: React.ReactNode;
}) {
  const saves = React.useRef<SheetSaves>({ pending: new Set(), failed: new Set() });
  const [closing, setClosing] = React.useState(false);
  const [error, setError] = React.useState(false);
  const opener = React.useRef<HTMLElement | null>(null);
  React.useEffect(() => {
    if (view.full) opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, [view.full]);
  async function finish() {
    if (closing) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    setClosing(true);
    setError(false);
    await Promise.resolve();
    await Promise.allSettled([...saves.current.pending]);
    setClosing(false);
    if (saves.current.failed.size) {
      setError(true);
      return;
    }
    view.setFull(false);
    requestAnimationFrame(() => opener.current?.focus());
  }
  return <SheetSaveContext.Provider value={saves.current}><div className={view.full ? "fixed inset-0 z-[80] flex flex-col bg-card text-card-foreground" : undefined}
    role={view.full ? "dialog" : undefined} aria-modal={view.full || undefined} aria-label={view.full ? title : undefined}>
    {view.full && <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-3">
      <span className="font-medium">{title}</span>
      <Button variant="secondary" size="sm" loading={closing} onClick={() => void finish()}><Minimize2 className="size-4" /> Save and exit</Button>
    </div>}
    {view.full && error && <p role="alert" className="px-4 py-2 text-sm text-destructive">A cell could not be saved. Correct or cancel the edit before exiting.</p>}
    <div className={view.full ? "min-h-0 flex-1 overflow-auto" : undefined}>{children}</div>
  </div></SheetSaveContext.Provider>;
}

export function sheetColorRules(selector: string, order: string[], colors: Record<string, string>) {
  return order.map((id, index) => {
    const color = colors[id];
    if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return "";
    const n = index + 1;
    return `${selector} > thead tr > :nth-child(${n}):not([colspan]), ${selector} > tbody tr > :nth-child(${n}):not([colspan]) { background-color: color-mix(in srgb, ${color} 25%, hsl(var(--card))) !important; }`;
  }).filter(Boolean).join("\n");
}
