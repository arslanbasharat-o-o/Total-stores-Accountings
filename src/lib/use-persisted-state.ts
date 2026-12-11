"use client";

import * as React from "react";

/**
 * Persist small, non-sensitive page preferences such as tabs and filters.
 * The initial value is rendered during SSR and replaced after hydration when
 * a saved browser value exists.
 */
export function usePersistedState<T>(key: string, initialValue: T) {
  const [value, setValue] = React.useState<T>(initialValue);
  const [hydrated, setHydrated] = React.useState(false);

  React.useEffect(() => {
    try {
      const saved = window.localStorage.getItem(`tsm.ui.${key}`);
      if (saved !== null) setValue(JSON.parse(saved) as T);
    } catch {
      // A blocked or malformed browser preference must not break the page.
    } finally {
      setHydrated(true);
    }
  }, [key]);

  React.useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(`tsm.ui.${key}`, JSON.stringify(value));
    } catch {
      // Persistence is best-effort and never blocks the workflow.
    }
  }, [hydrated, key, value]);

  return [value, setValue] as const;
}
