"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Command } from "cmdk";
import { Moon, Search, Sun } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useApp } from "@/components/providers";
import { useTheme } from "@/components/theme-provider";
import { hasPermission } from "@/lib/auth/access";
import { ACCOUNT_NAV_ITEM, APP_NAVIGATION_SECTIONS } from "@/lib/navigation";
import * as DialogPrimitive from "@radix-ui/react-dialog";

const NAV_COMMANDS = [
  ...APP_NAVIGATION_SECTIONS.flatMap((section) =>
    section.items.map((item) => ({ ...item, group: section.title })),
  ),
  { ...ACCOUNT_NAV_ITEM, group: "Account" },
];
const NAV_GROUPS = [...APP_NAVIGATION_SECTIONS.map((section) => section.title), "Account"];

export function CommandMenu({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const { user } = useApp();
  const { theme, toggleTheme } = useTheme();

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange]);

  const navigate = (href: string) => {
    onOpenChange(false);
    router.push(href);
  };

  const pages = NAV_COMMANDS.filter((item) =>
    item.isAllowed ? item.isAllowed(user) : !item.permission || hasPermission(user, item.permission),
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg overflow-hidden p-0">
        <DialogPrimitive.Title className="sr-only">Quick navigation</DialogPrimitive.Title>
        <DialogPrimitive.Description className="sr-only">Open a page or switch themes</DialogPrimitive.Description>
        <Command className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-2 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground">
          <div className="flex items-center border-b border-border px-3">
            <Search className="mr-2 h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.5} />
            <Command.Input
              aria-label="Search pages and actions"
              placeholder="Search pages and actions"
              className="flex h-11 w-full bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
            />
            <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
              ESC
            </kbd>
          </div>
          <Command.List className="max-h-80 overflow-y-auto p-2">
            <Command.Empty className="py-8 text-center text-xs text-muted-foreground">
              No matching page or action
            </Command.Empty>

            {NAV_GROUPS.map((group) => {
              const items = pages.filter((item) => item.group === group);
              if (!items.length) return null;
              return (
                <Command.Group key={group} heading={group}>
                  {items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <Command.Item
                        key={item.href}
                        value={`${item.label} ${item.href} ${group}`}
                        onSelect={() => navigate(item.href)}
                        className="flex cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-foreground outline-none aria-selected:bg-muted"
                      >
                        <Icon className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
                        <span>{item.label}</span>
                      </Command.Item>
                    );
                  })}
                </Command.Group>
              );
            })}

            <Command.Group heading="Appearance">
              <Command.Item
                value="toggle theme light dark"
                onSelect={() => {
                  toggleTheme();
                  onOpenChange(false);
                }}
                className="flex cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-foreground outline-none aria-selected:bg-muted"
              >
                {theme === "dark" ? (
                  <Sun className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
                ) : (
                  <Moon className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
                )}
                <span>Switch to {theme === "dark" ? "light" : "dark"} theme</span>
              </Command.Item>
            </Command.Group>
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
