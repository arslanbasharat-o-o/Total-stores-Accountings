"use client";

import { Select } from "@/components/ui";
import { FILTER_PILL_CONTROL_CLASS, FilterDivider } from "@/components/filter-panel";
import { stateCode, stateLabel } from "@/lib/us-states";
import { cn } from "@/lib/utils";

export interface StoreFilterOption {
  id: string;
  name: string;
  state?: string | null;
}

const UNASSIGNED_STATE = "__unassigned__";

export function StateStoreFilter({
  stores,
  state,
  storeId,
  onStateChange,
  onStoreChange,
  variant = "pill",
  showStore = true,
}: {
  stores: StoreFilterOption[];
  state: string;
  storeId: string;
  onStateChange: (state: string) => void;
  onStoreChange: (storeId: string) => void;
  variant?: "default" | "pill";
  showStore?: boolean;
}) {
  const stateNames = new Map<string, string>();
  for (const store of stores) {
    const code = stateCode(store.state);
    if (code !== UNASSIGNED_STATE && !stateNames.has(code)) stateNames.set(code, stateLabel(code));
  }
  const hasUnassigned = stores.some((store) => stateCode(store.state) === UNASSIGNED_STATE);
  const visibleStores = state
    ? stores.filter((store) => stateCode(store.state) === state)
    : stores;

  const isPill = variant === "pill";

  return (
    <>
      <Select
        value={state}
        onChange={(event) => {
          onStateChange(event.target.value);
          onStoreChange("");
        }}
        className={cn(isPill ? `${FILTER_PILL_CONTROL_CLASS} w-auto max-w-44` : "h-10 w-auto text-sm")}
        aria-label="Filter by state"
      >
        <option value="">All states</option>
        {[...stateNames.entries()]
          .sort((a, b) => a[1].localeCompare(b[1]))
          .map(([code, label]) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        {hasUnassigned && <option value={UNASSIGNED_STATE}>No state assigned</option>}
      </Select>
      {showStore && (
        <>
          {isPill && <FilterDivider />}
          <Select
            value={storeId}
            onChange={(event) => onStoreChange(event.target.value)}
            className={cn(isPill ? `${FILTER_PILL_CONTROL_CLASS} w-auto max-w-56` : "h-10 w-auto max-w-64 text-sm")}
            aria-label="Filter by store"
          >
            <option value="">All stores</option>
            {visibleStores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
          </Select>
        </>
      )}
    </>
  );
}
