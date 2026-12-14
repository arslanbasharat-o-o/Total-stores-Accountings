import type { StoreStatus } from "@prisma/client";

export interface StoreBillingPeriod {
  start: Date;
  end: Date;
}

export interface StoreLifecycleDates {
  status: StoreStatus;
  openingDate: Date | null;
  closingDate: Date | null;
  createdAt: Date;
}

/** Keep monthly draft rows inside the store's actual operating lifetime. */
export function storeIsAvailableForPeriod(store: StoreLifecycleDates, period: StoreBillingPeriod) {
  if (store.status === "INACTIVE") return false;
  if (store.status === "CLOSED" && !store.closingDate) return false;

  const effectiveOpeningDate = store.openingDate ?? store.createdAt;
  if (effectiveOpeningDate > period.end) return false;
  if (store.closingDate && store.closingDate < period.start) return false;
  return true;
}
