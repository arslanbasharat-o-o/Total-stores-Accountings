"use client";

import * as React from "react";
import type { AuthUser } from "@/lib/auth/access";

interface AppState {
  user: AuthUser;
  companyId: string | null;
}

const AppContext = React.createContext<AppState | null>(null);

export function AppProviders({ user, children }: { user: AuthUser; children: React.ReactNode }) {
  const companyId = user.companyIds[0] ?? null;

  return (
    <AppContext.Provider value={{ user, companyId }}>
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppState {
  const context = React.useContext(AppContext);
  if (!context) throw new Error("useApp must be used inside AppProviders");
  return context;
}
