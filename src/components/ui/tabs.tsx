"use client";

import * as TabsPrimitive from "@radix-ui/react-tabs";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

export function TabNav({
  tabs,
  active,
  onChange,
}: {
  tabs: { key: string; label: string; count?: number }[];
  active: string;
  onChange: (key: string) => void;
}) {
  return (
    <TabsPrimitive.Root value={active} onValueChange={onChange}>
      <TabsPrimitive.List className="flex flex-wrap gap-1 border-b border-border pb-px">
        {tabs.map((tab) => {
          const isActive = active === tab.key;
          return (
            <TabsPrimitive.Trigger
              key={tab.key}
              value={tab.key}
              className={cn(
                "relative -mb-px rounded-t-md border-b-2 border-transparent px-3 py-2 text-sm font-medium outline-none transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring",
                isActive ? "border-primary text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="relative z-10 inline-flex items-center">
                <span className="mr-1.5 flex size-3.5 items-center justify-center" aria-hidden="true">
                  {isActive && <Check className="size-3.5 text-primary" strokeWidth={2} />}
                </span>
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
