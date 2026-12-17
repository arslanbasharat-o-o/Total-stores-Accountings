"use client";

import * as React from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { cn } from "@/lib/utils";

export function TabNav({
  tabs,
  active,
  onChange,
  persistKey,
}: {
  tabs: { key: string; label: string; count?: number }[];
  active: string;
  onChange: (key: string) => void;
  persistKey?: string;
}) {
  const tabsRef = React.useRef(tabs);
  const onChangeRef = React.useRef(onChange);
  const activeRef = React.useRef(active);
  const hydratedRef = React.useRef(false);
  const restoringRef = React.useRef(false);
  tabsRef.current = tabs;
  onChangeRef.current = onChange;
  activeRef.current = active;

  React.useEffect(() => {
    hydratedRef.current = false;
    if (!persistKey) {
      hydratedRef.current = true;
      return;
    }
    try {
      const saved = window.localStorage.getItem(`tsm.ui.${persistKey}`);
      if (saved && tabsRef.current.some((tab) => tab.key === saved) && saved !== activeRef.current) {
        restoringRef.current = true;
        onChangeRef.current(saved);
      }
    } catch {
      // A blocked or malformed preference should not prevent tab navigation.
    } finally {
      hydratedRef.current = true;
    }
  }, [persistKey]);

  React.useEffect(() => {
    if (!persistKey || !hydratedRef.current) return;
    if (restoringRef.current) {
      restoringRef.current = false;
      return;
    }
    if (!tabs.some((tab) => tab.key === active)) return;
    try {
      window.localStorage.setItem(`tsm.ui.${persistKey}`, active);
    } catch {
      // Persistence is best-effort and never blocks tab navigation.
    }
  }, [active, persistKey, tabs]);

  return (
    <TabsPrimitive.Root value={active} onValueChange={onChange} className="min-w-0 max-w-full">
      <TabsPrimitive.List className="flex max-w-full flex-nowrap items-center gap-1 overflow-x-auto border-b border-border whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {tabs.map((tab) => {
          const isActive = active === tab.key;
          return (
            <TabsPrimitive.Trigger
              key={tab.key}
              value={tab.key}
              className={cn(
                "relative shrink-0 rounded-t-md px-3 py-2 text-sm font-medium outline-none transition-[color,transform] duration-150 ease-out active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-ring after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:origin-center after:transition-[transform,background-color] after:duration-150 after:ease-out",
                isActive ? "text-foreground after:scale-x-100 after:bg-primary" : "text-muted-foreground hover:text-foreground after:scale-x-0 after:bg-transparent",
              )}
            >
              <span className="relative z-10 inline-flex items-center">
                {tab.label}
                {tab.count !== undefined && (
                  <span className="ml-2 text-xs text-muted-foreground tabular-nums">
                    {tab.count}
                  </span>
                )}
              </span>
            </TabsPrimitive.Trigger>
          );
        })}
      </TabsPrimitive.List>
    </TabsPrimitive.Root>
  );
}
