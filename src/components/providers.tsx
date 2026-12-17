"use client";

import * as React from "react";
import type { AuthUser } from "@/lib/auth/access";

interface AppState {
  user: AuthUser;
  companyId: string | null;
  refreshKey: number;
  notifyDataChanged: () => void;
}

const AppContext = React.createContext<AppState | null>(null);

export function AppProviders({ user, children }: { user: AuthUser; children: React.ReactNode }) {
  const companyId = user.companyIds[0] ?? null;
  const [refreshKey, setRefreshKey] = React.useState(0);
  const notifyDataChanged = React.useCallback(() => {
    setRefreshKey((current) => current + 1);
  }, []);

  return (
    <AppContext.Provider value={{ user, companyId, refreshKey, notifyDataChanged }}>
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppState {
  const context = React.useContext(AppContext);
  if (!context) throw new Error("useApp must be used inside AppProviders");
  return context;
}

export function useOptionalApp(): AppState | null {
  return React.useContext(AppContext);
}

export function usePreferenceOwner() { return React.useContext(AppContext)?.user.id ?? "guest"; }
