"use client";

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Package, Plus } from "lucide-react";
import { useApp } from "@/components/providers";
import { hasPermission } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { api, formatApiError } from "@/lib/client";
import { formatDate, toDateInput } from "@/lib/dates";
import { FilterBar, FilterDivider, FilterPanel, FilterSearch } from "@/components/filter-panel";
import { StateStoreFilter, type StoreFilterOption } from "@/components/state-store-filter";
import { stateCode } from "@/lib/us-states";
import {
  Alert,
  Button,
  Card,
  CardHeader,
  DataTable,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  EmptyState,
  Field,
  Input,
  KpiSkeletonStrip,
  LoadingBar,
  LoadingBlock,
  Modal,
  PageHeader,
  RowActions,
  Select,
  StatCard,
  StatusBadge,
  Table,
  TableSkeleton,
  Textarea,
  Td,
  Th,
  toast,
} from "@/components/ui";

interface SupplyItem {
  id: string;
  name: string;
  description: string;
  active: boolean;
}

interface Order {
  id: string;
  storeId: string;
  store: { name: string };
  status: "SUBMITTED" | "FULFILLED" | "CANCELLED";
  createdAt: string;
  fulfilledAt: string | null;
  lines: { itemId: string; item: SupplyItem }[];
}

interface SupplyPageData {
  stores: (StoreFilterOption & { status: string })[];
  items: SupplyItem[];
  orders: Order[];
  fulfilledThisMonthCount: number;
  itemMetrics: { itemId: string; openOrders: number; monthFulfilledOrders: number; totalOrders: number; hasHistory: boolean }[];
  report: {
    storeId: string;
    storeName: string;
    itemId: string;
    itemName: string;
    itemDescription: string;
    dayRequested: number;
    monthRequested: number;
    monthFulfilled: number;
    historyDays: number;
    next30: number | null;
    next60: number | null;
  }[];
}

function SupplyItemPicker({
  items,
  value,
  onChange,
}: {
  items: SupplyItem[];
  value: string[];
  onChange: (next: string[]) => void;
}) {
  const [candidateId, setCandidateId] = React.useState("");
  const selected = items.filter((entry) => value.includes(entry.id));
  const candidate = items.find((entry) => entry.id === candidateId && !value.includes(entry.id));

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <Field label="Choose an item" className="min-w-0 flex-1">
          <Select value={candidateId} onChange={(event) => setCandidateId(event.target.value)}>
            <option value="">Select from the catalog</option>
            {items.filter((entry) => !value.includes(entry.id)).map((entry) => (
              <option key={entry.id} value={entry.id}>{entry.name}</option>
            ))}
          </Select>
        </Field>
        <Button
          type="button"
          variant="secondary"
          disabled={!candidate}
          onClick={() => {
            if (!candidate) return;
            onChange([...value, candidate.id]);
            setCandidateId("");
          }}
        >
          <Plus className="size-4" /> Add item
        </Button>
      </div>
      {candidate && <p className="text-xs leading-5 text-muted-foreground">{candidate.description}</p>}
      {selected.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {selected.map((entry) => (
            <li key={entry.id} className="flex items-start justify-between gap-3 px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">{entry.name}</p>
                <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{entry.description}</p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onChange(value.filter((id) => id !== entry.id))}
                aria-label={`Remove ${entry.name}`}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function SuppliesPage() {
  const { companyId, user, refreshKey } = useApp();
  const canView = hasPermission(user, PERMISSIONS.SUPPLY_VIEW);
  const canOrder = hasPermission(user, PERMISSIONS.SUPPLY_ORDER);
  const manage = hasPermission(user, PERMISSIONS.SUPPLY_MANAGE);

  const [data, setData] = React.useState<SupplyPageData | null>(null);
  const [state, setState] = React.useState("");
  const [storeId, setStoreId] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [orderStatusFilter, setOrderStatusFilter] = React.useState<"" | "SUBMITTED" | "FULFILLED">("");
  const [day, setDay] = React.useState(() => toDateInput(new Date()));
  const [dialog, setDialog] = React.useState<"order" | "item" | null>(null);
  const [review, setReview] = React.useState<{ id: string; status: "FULFILLED" | "CANCELLED" } | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<SupplyItem | null>(null);
  const [error, setError] = React.useState("");
  const [dialogError, setDialogError] = React.useState("");
  const [inlineError, setInlineError] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [orderStore, setOrderStore] = React.useState("");
  const [selectedItemIds, setSelectedItemIds] = React.useState<string[]>([]);
  const [item, setItem] = React.useState({ name: "", description: "" });
  const [editingItemId, setEditingItemId] = React.useState<string | null>(null);
  const [itemActionId, setItemActionId] = React.useState<string | null>(null);
  const requestId = React.useRef(crypto.randomUUID());

  const load = React.useCallback(async () => {
    if (!companyId || !canView) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const next = await api.get<SupplyPageData>(`/api/supplies?companyId=${companyId}&day=${day}`);
      setData(next);
      setError("");
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [companyId, canView, day]);

  React.useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const activeStores = React.useMemo(
    () => data?.stores.filter((store) => store.status === "ACTIVE") ?? [],
    [data?.stores],
  );

  React.useEffect(() => {
    if (!manage && canOrder && !orderStore && activeStores.length === 1) {
      setOrderStore(activeStores[0].id);
    }
  }, [manage, canOrder, orderStore, activeStores]);

  if (!canView) return <Alert tone="warning">You do not have access to store supplies.</Alert>;

  const today = toDateInput(new Date());
  const states = new Map((data?.stores ?? []).map((store) => [store.id, stateCode(store.state)]));
  const visible = (id: string) => (!storeId || id === storeId) && (!state || states.get(id) === state);
  const searchValue = search.trim().toLowerCase();
  const matchesSearch = (text: string) => !searchValue || text.toLowerCase().includes(searchValue);
  const allVisibleOrders =
    data?.orders.filter(
      (order) =>
        visible(order.storeId) &&
        matchesSearch(`${order.store.name} ${order.lines.map((line) => `${line.item.name} ${line.item.description}`).join(" ")}`),
    ) ?? [];
  const orders = orderStatusFilter ? allVisibleOrders.filter((order) => order.status === orderStatusFilter) : allVisibleOrders;
  const report =
    data?.report.filter(
      (row) => visible(row.storeId) && matchesSearch(`${row.storeName} ${row.itemName}`),
    ) ?? [];
  const catalogItems =
    data?.items.filter((entry) => matchesSearch(`${entry.name} ${entry.description}`)) ?? [];
  const activeItems = data?.items.filter((entry) => entry.active) ?? [];

  const openOrders = allVisibleOrders.filter((order) => order.status === "SUBMITTED");
  const fulfilledThisMonthCount = data?.fulfilledThisMonthCount ?? 0;
  const hasFilters = Boolean(state || storeId || search || orderStatusFilter || day !== today);
  const lines = selectedItemIds.map((itemId) => ({ itemId }));

  const itemMetrics = new Map((data?.itemMetrics ?? []).map((metric) => [metric.itemId, metric]));

  const clearFilters = () => {
    setState("");
    setStoreId("");
    setSearch("");
    setOrderStatusFilter("");
    setDay(today);
  };

  const openDialog = (next: "order" | "item", existingItem?: SupplyItem) => {
    setDialogError("");
    if (next === "item") {
      setEditingItemId(existingItem?.id ?? null);
      setItem({ name: existingItem?.name ?? "", description: existingItem?.description ?? "" });
    }
    if (next === "order") {
      setEditingItemId(null);
      setOrderStore(
        activeStores.find((store) => store.id === storeId)?.id ??
          (activeStores.length === 1 ? activeStores[0].id : ""),
      );
      requestId.current = crypto.randomUUID();
      setSelectedItemIds([]);
    }
    setDialog(next);
  };

  const closeDialog = () => {
    if (saving) return;
    setDialogError("");
    setEditingItemId(null);
    setDialog(null);
    setReview(null);
  };

  const post = async (
    input: Record<string, unknown>,
    message: string,
    mode: "dialog" | "inline" = "dialog",
  ) => {
    if (!companyId || saving) return;
    setSaving(true);
    setDialogError("");
    setInlineError("");
    try {
      await api.post("/api/supplies", { companyId, ...input });
      toast.success(message);
      setDialog(null);
      setReview(null);
      if (input.action === "order") {
        requestId.current = crypto.randomUUID();
        setSelectedItemIds([]);
      }
      await load();
    } catch (err) {
      const msg = formatApiError(err);
      if (mode === "inline") setInlineError(msg);
      else setDialogError(msg);
    } finally {
      setSaving(false);
    }
  };

  const setCatalogItemActive = async (entry: SupplyItem, active: boolean) => {
    if (!companyId || itemActionId) return;
    setItemActionId(entry.id);
    setError("");
    try {
      await api.post("/api/supplies", { companyId, action: "setItemActive", id: entry.id, active });
      toast.success(active ? "Supply restored" : "Supply archived");
      await load();
    } catch (err) {
      const message = formatApiError(err);
      setError(message);
      toast.error(message);
    } finally {
      setItemActionId(null);
    }
  };

  const deleteCatalogItem = async () => {
    if (!companyId || !deleteTarget || itemActionId) return;
    setItemActionId(deleteTarget.id);
    setError("");
    try {
      await api.post("/api/supplies", { companyId, action: "deleteItem", id: deleteTarget.id });
      toast.success("Supply deleted");
      setDeleteTarget(null);
      await load();
    } catch (err) {
      const message = formatApiError(err);
      setError(message);
      toast.error(message);
    } finally {
      setItemActionId(null);
    }
  };

  const emptyState = !activeItems.length
    ? {
        title: "No active supplies in the catalog",
        description: manage
          ? "Add supplies before stores can place orders."
          : "Your workspace has no supplies to order yet.",
      }
    : hasFilters
      ? {
          title: "No orders match these filters",
          description: "Clear the filters to see every store order.",
        }
      : {
          title: "No orders yet",
          description: "Orders from stores will appear here.",
        };

  const columns: ColumnDef<Order, unknown>[] = [
    {
      id: "store",
      accessorFn: (order) => order.store.name,
      header: "Store",
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-xs font-medium text-foreground">{row.original.store.name}</span>
      ),
    },
    {
      accessorKey: "createdAt",
      header: "Requested on",
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-xs text-muted-foreground">
          {formatDate(row.original.createdAt)}
        </span>
      ),
    },
    {
      id: "items",
      header: "Items",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="block max-w-[420px] whitespace-normal break-words hyphens-auto text-pretty text-xs">
          {row.original.lines
            .map(({ item: lineItem }) => `${lineItem.name}${lineItem.description ? `: ${lineItem.description}` : ""}`)
            .join(" · ")}
        </span>
      ),
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => <StatusBadge status={row.original.status} />,
    },
    ...(manage
      ? [
          {
            id: "actions",
            header: "Actions",
            enableSorting: false,
            enableHiding: false,
            meta: { align: "right" as const, width: "4rem" },
            cell: ({ row }: { row: { original: Order } }) =>
              row.original.status === "SUBMITTED" ? (
                <RowActions label={`Open actions for ${row.original.store.name} order`}>
                  <DropdownMenuLabel>Order actions</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => {
                    setDialogError("");
                    setReview({ id: row.original.id, status: "FULFILLED" });
                  }}>
                    Fulfill order
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => {
                    setDialogError("");
                    setReview({ id: row.original.id, status: "CANCELLED" });
                  }} className="text-danger focus:bg-destructive/10 focus:text-danger">
                    Cancel order
                  </DropdownMenuItem>
                </RowActions>
              ) : (
                <span className="text-xs text-muted-foreground">—</span>
              ),
          },
        ]
      : []),
  ];

  // Store-user view: direct ordering form + their store order history.
  if (!manage && canOrder) {
    return (
      <div>
        <PageHeader title="Store supplies" />
        {error && <Alert tone="error" className="mb-4">{error}</Alert>}
        {loading && !data ? (
          <LoadingBlock label="Loading store supplies…" />
        ) : data ? (
          <div className="space-y-6">
            <Card className="overflow-hidden">
              <CardHeader
                title="Place an order"
                action={
                  lines.length > 0 ? (
                    <span className="text-xs font-medium text-muted-foreground tabular-nums">
                      {lines.length} {lines.length === 1 ? "item selected" : "items selected"}
                    </span>
                  ) : undefined
                }
              />
              {activeItems.length === 0 ? (
                <EmptyState
                  title="No supplies available to order"
                  description="Ask your administrator to add supply items to the catalog."
                />
              ) : activeStores.length === 0 ? (
                <EmptyState
                  title="No active store assigned"
                  description="Ask your administrator to assign an active store to your account."
                />
              ) : (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void post(
                      { action: "order", storeId: orderStore, requestId: requestId.current, lines },
                      "Supply order sent",
                      "inline",
                    );
                  }}
                >
                  <div className="space-y-4 p-5">
                    {inlineError && <Alert tone="error">{inlineError}</Alert>}
                    <div className="max-w-sm">
                      <Field label="Store">
                        <Select
                          value={orderStore}
                          onChange={(event) => setOrderStore(event.target.value)}
                          required
                        >
                          <option value="">Choose a store</option>
                          {activeStores.map((store) => (
                            <option key={store.id} value={store.id}>
                              {store.name}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    </div>

                    <SupplyItemPicker items={activeItems} value={selectedItemIds} onChange={setSelectedItemIds} />

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                      {lines.length > 0 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={saving}
                          onClick={() => setSelectedItemIds([])}
                        >
                          Clear items
                        </Button>
                      )}
                      <Button
                        type="submit"
                        loading={saving}
                        loadingLabel="Sending…"
                        disabled={!orderStore || !lines.length}
                      >
                        <Package className="size-4" /> Send order
                      </Button>
                    </div>
                  </div>
                </form>
              )}
            </Card>

            <Card className="overflow-hidden">
              <DataTable
                ariaLabel="Store orders"
                data={orders}
                columns={columns}
                stickyFirstColumn
                emptyTitle={emptyState.title}
                emptyDescription={emptyState.description}
                toolbar={
                  <FilterBar active={hasFilters} onClear={clearFilters}>
                    <FilterSearch
                      value={search}
                      onChange={setSearch}
                      placeholder="Search store or supply"
                      ariaLabel="Search store orders"
                    />
                    {data.stores.length > 1 && (
                      <>
                        <FilterDivider />
                        <StateStoreFilter
                          stores={data.stores}
                          state={state}
                          storeId={storeId}
                          onStateChange={setState}
                          onStoreChange={setStoreId}
                        />
                      </>
                    )}
                  </FilterBar>
                }
              />
            </Card>
          </div>
        ) : null}
      </div>
    );
  }

  // Admin / Manager view: catalog, store orders, and request activity.
  return (
    <div>
      <PageHeader
        title="Store supplies"
        actions={
          <>
            {manage && (
              <Button variant="secondary" onClick={() => openDialog("item")}>
                <Plus className="size-4" /> Add supply
              </Button>
            )}
            {canOrder && (
              <Button
                disabled={!activeStores.length || !activeItems.length}
                onClick={() => openDialog("order")}
              >
                <Package className="size-4" /> Place order
              </Button>
            )}
          </>
        }
      />
      {error && <Alert tone="error" className="mb-4">{error}</Alert>}
      {loading && !data ? (
        <div className="space-y-6">
          <KpiSkeletonStrip count={3} className="mb-0" />
          <Card className="overflow-hidden">
            <TableSkeleton rows={5} columns={6} showToolbar={false} />
          </Card>
          <Card className="overflow-hidden">
            <TableSkeleton rows={5} columns={5} />
          </Card>
        </div>
      ) : data ? (
        <>
          <LoadingBar active={loading} />
          <div className="ui-kpi-grid mb-6 grid grid-cols-2 gap-4 sm:grid-cols-3 [&>*:last-child]:col-span-2 sm:[&>*:last-child]:col-span-1">
            <StatCard
              label="Open orders"
              value={openOrders.length}
              active={orderStatusFilter === "SUBMITTED"}
              onClick={() => {
                setOrderStatusFilter((c) => (c === "SUBMITTED" ? "" : "SUBMITTED"));
                document.getElementById("supply-orders-card")?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
            />
            <StatCard
              label="Fulfilled this month"
              value={fulfilledThisMonthCount}
              tone={fulfilledThisMonthCount ? "success" : "default"}
              active={orderStatusFilter === "FULFILLED"}
              onClick={() => {
                setOrderStatusFilter((c) => (c === "FULFILLED" ? "" : "FULFILLED"));
                document.getElementById("supply-orders-card")?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
            />
            <StatCard
              label="Active catalog items"
              value={activeItems.length}
              onClick={() => {
                document.getElementById("supply-catalog-card")?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
            />
          </div>

          <Card id="supply-catalog-card" className="mb-6 overflow-hidden">
            <CardHeader title="Supply catalog" />
            {catalogItems.length === 0 ? (
              <EmptyState
                title={data.items.length ? "No supplies match your search" : "No supplies in the catalog"}
                description={
                  data.items.length
                    ? "Clear the search filter to see every supply item."
                    : manage
                      ? "Add items so stores can request supplies."
                      : "No supply items have been added yet."
                }
              />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Supply</Th>
                    <Th>Description</Th>
                    <Th>Status</Th>
                    <Th align="right">Open orders</Th>
                    <Th align="right">Fulfilled this month</Th>
                    <Th align="right">Total orders</Th>
                    {manage && <Th align="right" className="w-16">Actions</Th>}
                  </tr>
                </thead>
                <tbody>
                  {catalogItems.map((entry) => {
                    const metrics = itemMetrics.get(entry.id) ?? {
                      openOrders: 0,
                      monthFulfilledOrders: 0,
                      totalOrders: 0,
                      hasHistory: false,
                    };
                    return (
                      <tr key={entry.id} className="hover:bg-muted/30">
                        <Td className="font-medium text-foreground">{entry.name}</Td>
                        <Td className="max-w-md whitespace-normal text-xs text-muted-foreground">{entry.description || "—"}</Td>
                        <Td>
                          <StatusBadge status={entry.active ? "ACTIVE" : "INACTIVE"} label={entry.active ? "Active" : "Archived"} />
                        </Td>
                        <Td align="right" className="tabular-nums">
                          {metrics.openOrders}
                        </Td>
                        <Td align="right" className="tabular-nums">
                          {metrics.monthFulfilledOrders}
                        </Td>
                        <Td align="right" className="tabular-nums">
                          {metrics.totalOrders}
                        </Td>
                        {manage && (
                          <Td align="right">
                            <RowActions label={`Open actions for ${entry.name}`}>
                              <DropdownMenuLabel>Catalog actions</DropdownMenuLabel>
                              <DropdownMenuSeparator />
                              {entry.active && (
                                <DropdownMenuItem onSelect={() => openDialog("item", entry)}>Edit supply</DropdownMenuItem>
                              )}
                              <DropdownMenuItem
                                disabled={itemActionId === entry.id}
                                onSelect={() => void setCatalogItemActive(entry, !entry.active)}
                                className={entry.active ? "text-danger focus:bg-destructive/10 focus:text-danger" : undefined}
                              >
                                {entry.active ? "Archive supply" : "Restore supply"}
                              </DropdownMenuItem>
                              {!metrics.hasHistory && (
                                <DropdownMenuItem
                                  disabled={itemActionId === entry.id}
                                  onSelect={() => setDeleteTarget(entry)}
                                  className="text-danger focus:bg-destructive/10 focus:text-danger"
                                >
                                  Delete permanently
                                </DropdownMenuItem>
                              )}
                            </RowActions>
                          </Td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            )}
          </Card>

          <Card id="supply-orders-card" className="mb-6 overflow-hidden">
            <DataTable
              ariaLabel="Store orders"
              data={orders}
              columns={columns}
              stickyFirstColumn
              emptyTitle={emptyState.title}
              emptyDescription={emptyState.description}
              toolbar={
                <FilterBar active={hasFilters} onClear={clearFilters}>
                  <FilterSearch
                    value={search}
                    onChange={setSearch}
                    placeholder="Search store or supply"
                    ariaLabel="Search store orders and requests"
                  />
                  <FilterDivider />
                  <StateStoreFilter
                    stores={data.stores}
                    state={state}
                    storeId={storeId}
                    onStateChange={setState}
                    onStoreChange={setStoreId}
                  />
                  <FilterDivider />
                  <FilterPanel active={day !== today} onClear={() => setDay(today)}>
                    <Field label="Report date">
                      <Input
                        type="date"
                        value={day}
                        onChange={(event) => {
                          if (event.target.value) setDay(event.target.value);
                        }}
                      />
                    </Field>
                  </FilterPanel>
                </FilterBar>
              }
            />
          </Card>

          <Card className="overflow-hidden">
            <CardHeader title="Estimated usage and forecast" />
            {report.length ? (
              <Table>
                <thead>
                  <tr>
                    <Th>Store</Th>
                    <Th>Item</Th>
                    <Th align="right">Requested on {formatDate(day)}</Th>
                    <Th align="right">Requested this month</Th>
                    <Th align="right">Fulfilled this month</Th>
                    <Th align="right">Next 30 days</Th>
                    <Th align="right">Next 60 days</Th>
                  </tr>
                </thead>
                <tbody>
                  {report.map((row) => (
                    <tr key={`${row.storeId}:${row.itemId}`}>
                      <Td className="whitespace-nowrap text-xs font-medium">{row.storeName}</Td>
                      <Td className="min-w-52 whitespace-normal text-xs">
                        <span className="font-medium text-foreground">{row.itemName}</span>
                        {row.itemDescription && <span className="mt-0.5 block text-muted-foreground">{row.itemDescription}</span>}
                      </Td>
                      <Td align="right">{row.dayRequested}</Td>
                      <Td align="right">{row.monthRequested}</Td>
                      <Td align="right">{row.monthFulfilled}</Td>
                      <Td align="right">
                        {row.next30 ?? <span className="text-xs text-muted-foreground">{row.historyDays} of 30 days</span>}
                      </Td>
                      <Td align="right">{row.next60 ?? "—"}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            ) : (
              <EmptyState
                title={hasFilters ? "No requests match these filters" : "No requests yet"}
                description={
                  hasFilters
                    ? "Clear the filters to see every store."
                    : "Usage estimates appear after stores place orders."
                }
                action={
                  hasFilters ? (
                    <Button variant="secondary" onClick={clearFilters}>
                      Clear filters
                    </Button>
                  ) : undefined
                }
              />
            )}
          </Card>
        </>
      ) : null}

      <Modal
        open={dialog === "item"}
        onClose={closeDialog}
        title={editingItemId ? "Edit supply" : "Add a supply"}
        footer={
          <Button
            loading={saving}
            loadingLabel={editingItemId ? "Saving…" : "Adding…"}
            disabled={!item.name.trim() || !item.description.trim()}
            onClick={() =>
              editingItemId
                ? post({ action: "updateItem", id: editingItemId, ...item }, "Supply updated")
                : post({ action: "item", ...item }, "Supply added")
            }
          >
            {editingItemId ? "Save changes" : "Add supply"}
          </Button>
        }
      >
        <div className="space-y-3">
          {dialogError && <Alert tone="error">{dialogError}</Alert>}
          <Field label="Item name">
            <Input
              value={item.name}
              onChange={(event) => setItem({ ...item, name: event.target.value })}
              maxLength={120}
              autoFocus
            />
          </Field>
          <Field label="Description">
            <Textarea
              value={item.description}
              onChange={(event) => setItem({ ...item, description: event.target.value })}
              maxLength={500}
              rows={3}
              placeholder="e.g. Thermal receipt paper rolls"
            />
          </Field>
        </div>
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => !itemActionId && setDeleteTarget(null)}
        title={`Delete ${deleteTarget?.name ?? "supply"}?`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteTarget(null)} disabled={Boolean(itemActionId)}>
              Keep supply
            </Button>
            <Button
              variant="danger"
              onClick={() => void deleteCatalogItem()}
              loading={Boolean(itemActionId)}
              loadingLabel="Deleting…"
            >
              Delete supply
            </Button>
          </>
        }
      >
        <p className="text-sm leading-6 text-muted-foreground">
          This permanently removes a catalog item with no order history. Items with orders must be archived so past records remain intact.
        </p>
      </Modal>

      <Modal
        open={dialog === "order"}
        onClose={closeDialog}
        title="Place a supply order"
        footer={
          <Button
            loading={saving}
            loadingLabel="Sending…"
            disabled={!orderStore || !lines.length}
            onClick={() =>
              post(
                { action: "order", storeId: orderStore, requestId: requestId.current, lines },
                "Supply order sent",
              )
            }
          >
            Send order
          </Button>
        }
      >
        <div className="space-y-3">
          {dialogError && <Alert tone="error">{dialogError}</Alert>}
          <Field label="Store">
            <Select value={orderStore} onChange={(event) => setOrderStore(event.target.value)}>
              <option value="">Choose a store</option>
              {activeStores.map((store) => (
                <option key={store.id} value={store.id}>
                  {store.name}
                </option>
              ))}
            </Select>
          </Field>
          <SupplyItemPicker items={activeItems} value={selectedItemIds} onChange={setSelectedItemIds} />
        </div>
      </Modal>

      <Modal
        open={Boolean(review)}
        onClose={closeDialog}
        title={review?.status === "FULFILLED" ? "Mark order fulfilled" : "Cancel this order"}
        footer={
          <Button
            loading={saving}
            loadingLabel={review?.status === "FULFILLED" ? "Fulfilling…" : "Cancelling…"}
            onClick={() =>
              review &&
              post(
                { action: "status", ...review },
                review.status === "FULFILLED" ? "Order fulfilled" : "Order cancelled",
              )
            }
          >
            Confirm
          </Button>
        }
      >
        <div className="space-y-3">
          {dialogError && <Alert tone="error">{dialogError}</Alert>}
          <p className="text-sm text-muted-foreground">
            {review?.status === "FULFILLED"
              ? "Confirm the store received all items in this order."
              : "This request will be removed from the usage estimate."}
          </p>
        </div>
      </Modal>
    </div>
  );
}
