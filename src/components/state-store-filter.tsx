"use client";

import { Select } from "@/components/ui";
import { stateCode, stateLabel } from "@/lib/us-states";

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
}: {
  stores: StoreFilterOption[];
  state: string;
  storeId: string;
  onStateChange: (state: string) => void;
  onStoreChange: (storeId: string) => void;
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

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        value={state}
        onChange={(event) => {
          onStateChange(event.target.value);
          onStoreChange("");
        }}
        className="h-10 min-w-36 text-sm"
        aria-label="Filter by state"
      >
        <option value="">All states</option>
        {[...stateNames.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([code, label]) => (
          <option key={code} value={code}>{label}</option>
        ))}
        {hasUnassigned && <option value={UNASSIGNED_STATE}>No state assigned</option>}
      </Select>
      <Select
        value={storeId}
        onChange={(event) => onStoreChange(event.target.value)}
        className="h-10 min-w-40 text-sm"
        aria-label="Filter by store"
      >
        <option value="">All stores</option>
        {visibleStores.map((store) => (
          <option key={store.id} value={store.id}>{store.name}</option>
        ))}
      </Select>
    </div>
  );
}
