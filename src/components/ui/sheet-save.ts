"use client";

import * as React from "react";

export interface SheetSaves {
  pending: Set<Promise<void>>;
  failed: Set<string>;
}
export const SheetSaveContext = React.createContext<SheetSaves | null>(null);

export function useSheetSave() {
  const saves = React.useContext(SheetSaveContext);
  const id = React.useId();
  return {
    async save(action: () => Promise<void>) {
      if (!saves) return action();
      saves.failed.delete(id);
      const promise = Promise.resolve().then(action);
      saves.pending.add(promise);
      try {
        await promise;
      } catch (error) {
        saves.failed.add(id);
        throw error;
      } finally {
        saves.pending.delete(promise);
      }
    },
    cancel() { saves?.failed.delete(id); },
  };
}
