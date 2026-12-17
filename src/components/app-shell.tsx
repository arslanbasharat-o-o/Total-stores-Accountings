"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowDown,
  ArrowUp,
  Bell,
  CheckCheck,
  LogOut,
  Menu,
  Moon,
  Search,
  Sun,
  Wallet,
  X,
} from "lucide-react";
import { cn, initials } from "@/lib/utils";
import { hasAnyPayablePermission, hasCashPermission, hasPermission } from "@/lib/auth/access";
import { PERMISSIONS, ROLE_KEYS } from "@/lib/constants";
import { ACCOUNT_NAV_ITEM, APP_NAVIGATION_SECTIONS } from "@/lib/navigation";
import { api } from "@/lib/client";
import { AppProviders, useApp } from "@/components/providers";
import { useTheme } from "@/components/theme-provider";
import { DEFAULT_BRAND_NAME } from "@/lib/branding";
import { CommandMenu } from "@/components/command-menu";
import { HomeAssistant } from "@/components/home-assistant";
import {
  Badge,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  toast,
} from "@/components/ui";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { AuthUser } from "@/lib/auth/access";
import { getScrollControl, type ScrollTarget } from "@/lib/scroll-control";

function SidebarNavLinks({
  collapsed = false,
  onNavigate,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { user } = useApp();
  const categoryParam = searchParams.get("category");

  return (
    <div className="flex h-full flex-col overflow-x-hidden">
      <div className="flex h-14 shrink-0 items-center border-b border-sidebar-border px-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Wallet className="h-4 w-4" strokeWidth={1.5} />
          </span>
          {!collapsed && <span className="truncate text-sm font-medium text-foreground">{DEFAULT_BRAND_NAME}</span>}
        </div>
      </div>

      <nav
        className="flex flex-1 flex-col overflow-y-auto overflow-x-hidden px-2 py-2.5"
        aria-label="Application pages"
      >
        {APP_NAVIGATION_SECTIONS.map((section) => {
          const items = section.items.filter((item) =>
            item.isAllowed ? item.isAllowed(user) : !item.permission || hasPermission(user, item.permission),
          );
          if (!items.length) return null;
          return (
            <div key={section.title} className={cn("mb-1.5 border-t border-sidebar-border pt-1.5 first:border-0", section.title === "System" && "mt-auto")}>
              <p className={cn("h-5 whitespace-nowrap pl-3 text-xs font-medium text-muted-foreground motion-safe:transition-opacity", collapsed && "opacity-0")} aria-hidden={collapsed || undefined}>
                {section.title}
              </p>
              <ul className="space-y-0.5">
                {items.map((item) => {
                  const [itemPath, itemQuery] = item.href.split("?");
                  const itemCategory = itemQuery ? new URLSearchParams(itemQuery).get("category") : null;
                  const active = itemCategory
                    ? pathname === itemPath && categoryParam?.toUpperCase() === itemCategory.toUpperCase()
                    : pathname === item.href || (item.href !== "/dashboard" && pathname.startsWith(`${item.href}/`));
                  const Icon = item.icon;
                  const link = (
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      className={cn(
                        "flex h-9 items-center rounded-lg border text-sm font-medium transition-[transform,box-shadow,background-color,color] duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-inset",
                        "gap-2.5 overflow-hidden px-[11px]",
                        active
                          ? "border-sidebar-border bg-sidebar-accent text-sidebar-accent-foreground shadow-neu-inset"
                          : "border-transparent text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                      )}
                      aria-current={active ? "page" : undefined}
                      aria-label={item.label}
                    >
                      <Icon
                        className={cn("h-4 w-4 shrink-0", active ? "text-sidebar-accent-foreground" : "text-muted-foreground")}
                        strokeWidth={1.5}
                      />
                      <span className={cn("truncate whitespace-nowrap motion-safe:transition-opacity", collapsed && "opacity-0")} aria-hidden="true">{item.label}</span>
                    </Link>
                  );
                  return (
                    <li key={item.href}>
                      <Tooltip open={collapsed ? undefined : false}>
                        <TooltipTrigger asChild>{link}</TooltipTrigger>
                        <TooltipContent side="right" sideOffset={12}>{item.label}</TooltipContent>
                      </Tooltip>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>
    </div>
  );
}

function SidebarContent({
  collapsed = false,
  onNavigate,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <React.Suspense fallback={<div className="h-full" />}>
      <SidebarNavLinks collapsed={collapsed} onNavigate={onNavigate} />
    </React.Suspense>
  );
}

function ScrollToTopButton({ hidden = false }: { hidden?: boolean }) {
  const [control, setControl] = React.useState<{ visible: boolean; target: ScrollTarget }>({ visible: false, target: "top" });

  React.useEffect(() => {
    let previousScrollY = window.scrollY;
    const update = () => {
      const nextScrollY = window.scrollY;
      const next = getScrollControl(
        nextScrollY,
        window.innerHeight,
        document.documentElement.scrollHeight,
        previousScrollY,
      );
      previousScrollY = nextScrollY;
      setControl(next);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update, { passive: true });
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  if (hidden || !control.visible) return null;

  const goingToTop = control.target === "top";
  const label = goingToTop ? "Back to top" : "Go to bottom";

  return (
    <button
      type="button"
      onClick={() => {
        const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        window.scrollTo({
          top: goingToTop ? 0 : document.documentElement.scrollHeight,
          behavior: reduceMotion ? "auto" : "smooth",
        });
      }}
      className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] right-4 z-40 inline-flex size-11 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-float transition-[transform,box-shadow,background-color] duration-150 ease-out hover:bg-muted active:scale-[0.97] active:shadow-neu-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-safe:animate-in motion-safe:fade-in sm:bottom-[calc(5rem+env(safe-area-inset-bottom))] sm:right-6"
      aria-label={label}
      title={label}
    >
      {goingToTop ? (
        <ArrowUp className="size-5" strokeWidth={1.5} aria-hidden="true" />
      ) : (
        <ArrowDown className="size-5" strokeWidth={1.5} aria-hidden="true" />
      )}
    </button>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  const { user } = useApp();
  const { theme, toggleTheme } = useTheme();
  const AccountIcon = ACCOUNT_NAV_ITEM.icon;
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [sidebarHovered, setSidebarHovered] = React.useState(false);
  const [sidebarFocused, setSidebarFocused] = React.useState(false);
  const [commandOpen, setCommandOpen] = React.useState(false);
  const [assistantOpen, setAssistantOpen] = React.useState(false);
  const [notifications, setNotifications] = React.useState<NotificationItem[]>([]);
  const [unreadNotifications, setUnreadNotifications] = React.useState(0);
  const router = useRouter();
  const pathname = usePathname();
  const sidebarExpanded = sidebarHovered || sidebarFocused;
  const canViewNotifications =
    hasPermission(user, PERMISSIONS.NOTIFICATION_VIEW) &&
    (user?.roleKey === ROLE_KEYS.SUPER_ADMIN ||
      (user?.roleKey === ROLE_KEYS.EMPLOYEE
        ? hasCashPermission(user, "view")
        : hasAnyPayablePermission(user, "view") ||
          hasPermission(user, PERMISSIONS.RECONCILIATION_VIEW) ||
          hasPermission(user, PERMISSIONS.PAYMENT_VIEW) ||
          hasCashPermission(user, "view")));

  const loadNotifications = React.useCallback(async () => {
    if (!canViewNotifications) return;
    try {
      const result = await api.get<{ items: NotificationItem[]; unreadCount: number }>("/api/notifications");
      setNotifications(result.items);
      setUnreadNotifications(result.unreadCount);
    } catch {
      // Notification loading must not interrupt the primary app workflow.
    }
  }, [canViewNotifications]);

  React.useEffect(() => {
    if (!canViewNotifications) return;
    void loadNotifications();
    const interval = window.setInterval(() => void loadNotifications(), 60_000);
    return () => window.clearInterval(interval);
  }, [canViewNotifications, loadNotifications]);

  const openNotification = (notification: NotificationItem) => {
    if (!notification.readAt) {
      setNotifications((current) => current.map((item) => item.id === notification.id ? { ...item, readAt: new Date().toISOString() } : item));
      setUnreadNotifications((count) => Math.max(0, count - 1));
      void api.patch(`/api/notifications/${notification.id}`).catch(() => void loadNotifications());
    }
    router.push(notification.link ?? "/reconciliation");
  };

  const markAllNotificationsRead = async () => {
    if (!unreadNotifications) return;
    setNotifications((current) => current.map((item) => ({ ...item, readAt: item.readAt ?? new Date().toISOString() })));
    setUnreadNotifications(0);
    try {
      await api.post("/api/notifications/read-all");
    } catch {
      void loadNotifications();
    }
  };

  const logout = async () => {
    await api.post("/api/auth/logout").catch(() => undefined);
    toast.success("Signed out");
    router.push("/login");
    router.refresh();
  };

  return (
    <TooltipProvider delayDuration={250}>
      <div className="flex min-h-screen bg-background">
        <aside
          aria-label="Primary navigation"
          onMouseEnter={() => setSidebarHovered(true)}
          onMouseLeave={() => setSidebarHovered(false)}
          onFocusCapture={(event) => {
            if (event.target instanceof HTMLElement && event.target.matches(":focus-visible")) {
              setSidebarFocused(true);
            }
          }}
          onBlurCapture={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              setSidebarFocused(false);
            }
          }}
          className={cn(
            "fixed inset-y-0 left-0 z-30 hidden border-r border-sidebar-border bg-sidebar motion-safe:transition-[width,box-shadow] duration-200 ease-out lg:block",
            sidebarExpanded ? "w-56 shadow-float" : "w-14",
          )}
        >
          <SidebarContent collapsed={!sidebarExpanded} />
        </aside>

        <Dialog open={mobileOpen} onOpenChange={setMobileOpen}>
          <DialogContent className="left-0 top-0 origin-left data-[state=open]:slide-in-from-left data-[state=closed]:slide-out-to-left block h-dvh w-64 max-w-[calc(100vw-2rem)] translate-x-0 translate-y-0 overflow-hidden rounded-none border-y-0 border-l-0 p-0 shadow-float lg:hidden">
            <DialogTitle className="sr-only">Main navigation</DialogTitle>
            <DialogDescription className="sr-only">Choose a page to open.</DialogDescription>
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute right-3 top-3 z-10 inline-flex size-11 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-150 ease-out hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="Close menu"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
            <SidebarContent onNavigate={() => setMobileOpen(false)} />
          </DialogContent>
        </Dialog>

        <div className="flex min-w-0 flex-1 flex-col lg:pl-14">
          <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-2 border-b border-border bg-card px-3 sm:gap-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground shadow-neu transition-[transform,box-shadow,background-color,color] duration-150 ease-out active:scale-[0.98] active:shadow-neu-inset hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
                aria-label="Open menu"
                aria-expanded={mobileOpen}
              >
                <Menu className="h-4 w-4" strokeWidth={1.5} />
              </button>
              <div className="flex min-w-0 items-center gap-2 lg:hidden">
                <Wallet className="size-4 shrink-0 text-primary" strokeWidth={1.5} />
                <span className="max-w-36 truncate text-sm font-semibold text-foreground">{DEFAULT_BRAND_NAME}</span>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setCommandOpen(true)}
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 text-xs font-medium text-muted-foreground shadow-neu transition-[transform,box-shadow,background-color,color] duration-150 ease-out active:scale-[0.98] active:shadow-neu-inset hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card sm:text-sm"
                aria-label="Jump to a page or action (⌘K)"
              >
                <Search className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span className="hidden sm:inline">Jump to</span>
                <kbd className="hidden rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[11px] leading-none text-muted-foreground sm:inline">
                  ⌘K
                </kbd>
              </button>

              {canViewNotifications && (
                <DropdownMenu onOpenChange={(open) => { if (open) void loadNotifications(); }}>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="relative inline-flex size-9 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground shadow-neu transition-[transform,box-shadow,background-color,color] duration-150 ease-out active:scale-[0.98] active:shadow-neu-inset hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card"
                      aria-label={unreadNotifications ? `Notifications, ${unreadNotifications} unread` : "Notifications"}
                    >
                      <Bell className="h-4 w-4" strokeWidth={1.5} />
                      {unreadNotifications > 0 && (
                        <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold leading-none text-destructive-foreground tabular-nums ring-2 ring-card">
                          {unreadNotifications > 9 ? "9+" : unreadNotifications}
                        </span>
                      )}
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
                    <div className="flex items-center justify-between gap-2 px-2 py-1">
                      <DropdownMenuLabel className="px-0">Notifications{unreadNotifications ? ` · ${unreadNotifications} unread` : ""}</DropdownMenuLabel>
                      {unreadNotifications > 0 && (
                        <button type="button" onClick={() => void markAllNotificationsRead()} className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-primary hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                          <CheckCheck className="size-3.5" strokeWidth={1.5} />
                          Mark all read
                        </button>
                      )}
                    </div>
                    <DropdownMenuSeparator />
                    {notifications.length === 0 ? (
                      <p className="px-2 py-4 text-center text-xs text-muted-foreground">No open notifications</p>
                    ) : (
                      <div className="max-h-80 overflow-y-auto">
                        {notifications.map((notification) => (
                          <DropdownMenuItem
                            key={notification.id}
                            onSelect={() => openNotification(notification)}
                            className="h-auto items-start whitespace-normal py-3"
                          >
                            <span className={`mt-1.5 size-2 shrink-0 rounded-full ${notification.readAt ? "bg-muted" : "bg-destructive"}`} />
                            <span className="min-w-0 flex-1">
                              <span className="block text-xs font-medium text-foreground">{notification.title}</span>
                              <span className="mt-1 block text-xs font-normal leading-5 text-muted-foreground">{notification.message}</span>
                              <span className="mt-1 block text-xs font-normal text-muted-foreground tabular-nums">{notification.createdAt.slice(0, 10)}</span>
                            </span>
                          </DropdownMenuItem>
                        ))}
                      </div>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}

              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={toggleTheme}
                    className="inline-flex size-9 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground shadow-neu transition-[transform,box-shadow,background-color,color] duration-150 ease-out active:scale-[0.98] active:shadow-neu-inset hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card"
                    aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
                  >
                    {theme === "dark" ? (
                      <Sun className="h-4 w-4" strokeWidth={1.5} />
                    ) : (
                      <Moon className="h-4 w-4" strokeWidth={1.5} />
                    )}
                  </button>
                </TooltipTrigger>
                <TooltipContent>{theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}</TooltipContent>
              </Tooltip>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="inline-flex size-9 items-center justify-center rounded-lg bg-primary text-xs font-semibold text-primary-foreground shadow-neu transition-[transform,box-shadow,opacity] duration-150 ease-out hover:opacity-95 active:scale-[0.98] active:shadow-neu-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card"
                    aria-label={`Account menu for ${user.name}`}
                  >
                    {initials(user.name)}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuLabel className="font-normal">
                    <p className="truncate text-sm font-medium text-foreground">{user.name}</p>
                    <p className="truncate text-xs text-muted-foreground">{user.email}</p>
                    <Badge className="mt-2">{user.roleName}</Badge>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem asChild>
                    <Link href={ACCOUNT_NAV_ITEM.href} className="flex items-center gap-2">
                      <AccountIcon className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
                      {ACCOUNT_NAV_ITEM.label}
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={logout}
                    className="text-danger focus:bg-destructive/10 focus:text-danger"
                  >
                    <LogOut className="h-4 w-4" strokeWidth={1.5} />
                    Sign out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </header>

          <main className="mx-auto w-full max-w-none min-w-0 flex-1 px-4 pb-24 pt-6 sm:px-6 lg:px-8">
            <div key={pathname} className="ui-page-enter">
              {children}
            </div>
          </main>

        </div>
      </div>

      <HomeAssistant onOpenChange={setAssistantOpen} />
      <CommandMenu open={commandOpen} onOpenChange={setCommandOpen} />
      <ScrollToTopButton hidden={assistantOpen} />
    </TooltipProvider>
  );
}

interface NotificationItem {
  id: string;
  title: string;
  message: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export function AppShell({ user, children }: { user: AuthUser; children: React.ReactNode }) {
  return (
    <AppProviders user={user}>
      <Shell>{children}</Shell>
    </AppProviders>
  );
}
