"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bell,
  LogOut,
  Menu,
  Moon,
  Search,
  Sun,
  Wallet,
  X,
} from "lucide-react";
import { cn, initials } from "@/lib/utils";
import { hasPermission } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { ACCOUNT_NAV_ITEM, APP_NAVIGATION_SECTIONS } from "@/lib/navigation";
import { api } from "@/lib/client";
import { AppProviders, useApp } from "@/components/providers";
import { useTheme } from "@/components/theme-provider";
import { DEFAULT_BRAND_NAME } from "@/lib/branding";
import { CommandMenu } from "@/components/command-menu";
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

function SidebarContent({
  collapsed = false,
  onNavigate,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const { user } = useApp();

  return (
    <div className="flex h-full flex-col overflow-x-hidden">
      <div className={cn("flex h-14 shrink-0 items-center border-b border-sidebar-border", collapsed ? "justify-center px-2" : "px-3")}>
        <div className={cn("flex min-w-0 items-center", collapsed ? "justify-center" : "gap-2")}>
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Wallet className="h-4 w-4" strokeWidth={1.5} />
          </span>
          {!collapsed && <span className="truncate text-sm font-medium text-foreground">{DEFAULT_BRAND_NAME}</span>}
        </div>
      </div>

      <nav
        className="flex-1 overflow-y-auto overflow-x-hidden px-2 py-4"
        aria-label="Application pages"
      >
        {APP_NAVIGATION_SECTIONS.map((section) => {
          const items = section.items.filter((item) => !item.permission || hasPermission(user, item.permission));
          if (!items.length) return null;
          return (
            <div key={section.title} className={cn("mt-6 first:mt-0", collapsed && "mt-3 first:mt-0")}>
              {!collapsed && (
                <p className="mb-2 whitespace-nowrap px-3 text-xs font-medium text-muted-foreground">
                  {section.title}
                </p>
              )}
              <ul className="space-y-1">
                {items.map((item) => {
                  const active =
                    pathname === item.href || (item.href !== "/dashboard" && pathname.startsWith(`${item.href}/`));
                  const Icon = item.icon;
                  const link = (
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      className={cn(
                        "relative flex h-11 items-center rounded-lg border text-sm font-medium transition-[transform,box-shadow,background-color,color] duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-inset before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:transition-opacity",
                        collapsed ? "justify-center px-0" : "gap-2 px-3",
                        active
                          ? "border-sidebar-border bg-sidebar-accent text-sidebar-accent-foreground shadow-neu-inset before:bg-sidebar-primary before:opacity-100"
                          : "border-transparent text-muted-foreground before:opacity-0 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                      )}
                      aria-current={active ? "page" : undefined}
                      aria-label={collapsed ? item.label : undefined}
                    >
                      <Icon
                        className={cn("h-4 w-4 shrink-0", active ? "text-sidebar-accent-foreground" : "text-muted-foreground")}
                        strokeWidth={1.5}
                      />
                      {!collapsed && <span className="truncate whitespace-nowrap">{item.label}</span>}
                    </Link>
                  );
                  return (
                    <li key={item.href}>
                      {collapsed ? (
                        <Tooltip>
                          <TooltipTrigger asChild>{link}</TooltipTrigger>
                          <TooltipContent side="right" sideOffset={12}>{item.label}</TooltipContent>
                        </Tooltip>
                      ) : link}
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

function Shell({ children }: { children: React.ReactNode }) {
  const { user } = useApp();
  const { theme, toggleTheme } = useTheme();
  const AccountIcon = ACCOUNT_NAV_ITEM.icon;
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [sidebarHovered, setSidebarHovered] = React.useState(false);
  const [sidebarFocused, setSidebarFocused] = React.useState(false);
  const [commandOpen, setCommandOpen] = React.useState(false);
  const [notifications, setNotifications] = React.useState<NotificationItem[]>([]);
  const [unreadNotifications, setUnreadNotifications] = React.useState(0);
  const router = useRouter();
  const sidebarExpanded = sidebarHovered || sidebarFocused;
  const canViewNotifications = hasPermission(user, PERMISSIONS.NOTIFICATION_VIEW);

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
            "fixed inset-y-0 left-0 z-30 hidden border-r border-sidebar-border bg-sidebar transition-[width,box-shadow] duration-200 ease-out lg:block",
            sidebarExpanded ? "w-64 shadow-float" : "w-16",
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

        <div className="flex min-w-0 flex-1 flex-col lg:pl-16">
          <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-border bg-card px-4 sm:px-6">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
              className="inline-flex size-11 items-center justify-center rounded-lg text-muted-foreground shadow-neu transition-[transform,box-shadow,background-color,color] duration-150 ease-out active:scale-[0.98] active:shadow-neu-inset hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
                aria-label="Open menu"
                aria-expanded={mobileOpen}
              >
                <Menu className="h-4 w-4" strokeWidth={1.5} />
              </button>
              <div className="flex items-center gap-2 lg:hidden">
                <Wallet className="h-4 w-4 text-primary" strokeWidth={1.5} />
                <span className="max-w-36 truncate text-sm font-semibold text-foreground">{DEFAULT_BRAND_NAME}</span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCommandOpen(true)}
                className="inline-flex h-11 items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 text-sm text-muted-foreground shadow-neu transition-[transform,box-shadow,background-color,color] duration-150 ease-out active:scale-[0.98] active:shadow-neu-inset hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label="Jump to a page or action (⌘K)"
              >
                <Search className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span className="hidden sm:inline">Jump to</span>
                <kbd className="hidden rounded border border-border bg-card px-1.5 py-0.5 font-mono text-xs text-muted-foreground sm:inline">
                  ⌘K
                </kbd>
              </button>

              {canViewNotifications && (
                <DropdownMenu onOpenChange={(open) => { if (open) void loadNotifications(); }}>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="relative inline-flex size-11 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground shadow-neu transition-[transform,box-shadow,background-color,color] duration-150 ease-out active:scale-[0.98] active:shadow-neu-inset hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label={unreadNotifications ? `Notifications, ${unreadNotifications} unread` : "Notifications"}
                    >
                      <Bell className="h-4 w-4" strokeWidth={1.5} />
                      {unreadNotifications > 0 && (
                        <span className="absolute right-1 top-1 flex min-h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[9px] font-semibold leading-4 text-destructive-foreground">
                          {unreadNotifications > 9 ? "9+" : unreadNotifications}
                        </span>
                      )}
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
                    <DropdownMenuLabel>Notifications{unreadNotifications ? ` · ${unreadNotifications} unread` : ""}</DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    {notifications.length === 0 ? (
                      <p className="px-2 py-4 text-center text-xs text-muted-foreground">No open notifications.</p>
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
                              <span className="block text-xs font-semibold text-foreground">{notification.title}</span>
                              <span className="mt-1 block text-xs font-normal leading-5 text-muted-foreground">{notification.message}</span>
                              <span className="mt-1 block text-[10px] font-normal text-muted-foreground">{notification.createdAt.slice(0, 10)}</span>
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
                    className="inline-flex size-11 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground shadow-neu transition-[transform,box-shadow,background-color,color] duration-150 ease-out active:scale-[0.98] active:shadow-neu-inset hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                    className="inline-flex size-11 items-center justify-center rounded-full shadow-neu transition-[transform,box-shadow,background-color,color] duration-150 ease-out active:scale-[0.98] active:shadow-neu-inset hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label={`Account menu for ${user.name}`}
                  >
                    <span className="flex size-8 items-center justify-center rounded-full bg-primary text-xs font-medium text-primary-foreground shadow-neu-inset">
                      {initials(user.name)}
                    </span>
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

          <main className="mx-auto w-full max-w-[1440px] min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8">
            {children}
          </main>

        </div>
      </div>

      <CommandMenu open={commandOpen} onOpenChange={setCommandOpen} />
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
