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
  LoadingBlock,
  Modal,
  PageHeader,
  RowActions,
  Select,
  StatCard,
  StatusBadge,
  Table,
  Td,
  Th,
  toast,
} from "@/components/ui";

interface SupplyItem {
  id: string;
  name: string;
  unit: string;
  active: boolean;
}

interface Order {
  id: string;
  storeId: string;
  store: { name: string };
  status: "SUBMITTED" | "FULFILLED" | "CANCELLED";
  createdAt: string;
  fulfilledAt: string | null;
  lines: { itemId: string; item: SupplyItem; quantity: number }[];
}

interface SupplyPageData {
  stores: (StoreFilterOption & { status: string })[];
  items: SupplyItem[];
  orders: Order[];
  report: {
    storeId: string;
    storeName: string;
    itemId: string;
    itemName: string;
    unit: string;
    dayRequested: number;
    monthRequested: number;
    monthFulfilled: number;
    historyDays: number;
    next30: number | null;
    next60: number | null;
  }[];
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
  const [day, setDay] = React.useState(() => toDateInput(new Date()));
  const [dialog, setDialog] = React.useState<"order" | "item" | null>(null);
  const [review, setReview] = React.useState<{ id: string; status: "FULFILLED" | "CANCELLED" } | null>(null);
  const [error, setError] = React.useState("");
  const [dialogError, setDialogError] = React.useState("");
  const [inlineError, setInlineError] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [orderStore, setOrderStore] = React.useState("");
  const [amounts, setAmounts] = React.useState<Record<string, string>>({});
  const [item, setItem] = React.useState({ name: "", unit: "" });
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
  const thisMonth = today.slice(0, 7);
  const states = new Map((data?.stores ?? []).map((store) => [store.id, stateCode(store.state)]));
  const visible = (id: string) => (!storeId || id === storeId) && (!state || states.get(id) === state);
  const searchValue = search.trim().toLowerCase();
  const matchesSearch = (text: string) => !searchValue || text.toLowerCase().includes(searchValue);
  const orders =
    data?.orders.filter(
      (order) =>
        visible(order.storeId) &&
        matchesSearch(`${order.store.name} ${order.lines.map((line) => line.item.name).join(" ")}`),
    ) ?? [];
  const report =
    data?.report.filter(
      (row) => visible(row.storeId) && matchesSearch(`${row.storeName} ${row.itemName}`),
    ) ?? [];
  const catalogItems =
    data?.items.filter((entry) => matchesSearch(`${entry.name} ${entry.unit}`)) ?? [];
  const activeItems = data?.items.filter((entry) => entry.active) ?? [];

  const openOrders = orders.filter((order) => order.status === "SUBMITTED");
  const fulfilledThisMonth = orders.filter(
    (order) => order.status === "FULFILLED" && order.fulfilledAt?.slice(0, 7) === thisMonth,
  );
  const hasFilters = Boolean(state || storeId || search || day !== today);
  const lines = Object.entries(amounts)
    .filter(([, quantity]) => Number(quantity) > 0)
    .map(([itemId, quantity]) => ({ itemId, quantity: Math.floor(Number(quantity)) }))
    .filter((line) => line.quantity > 0);
  const totalSelectedUnits = lines.reduce((sum, line) => sum + line.quantity, 0);

  // Aggregate per-item demand across visible orders so admins see catalog usage at a glance.
  const itemMetrics = new Map<string, { openQty: number; monthFulfilledQty: number; totalQty: number }>();
  for (const order of orders) {
    if (order.status === "CANCELLED") continue;
    const isFulfilledThisMonth = order.status === "FULFILLED" && order.fulfilledAt?.slice(0, 7) === thisMonth;
    for (const line of order.lines) {
      const prev = itemMetrics.get(line.itemId) ?? { openQty: 0, monthFulfilledQty: 0, totalQty: 0 };
      itemMetrics.set(line.itemId, {
        openQty: prev.openQty + (order.status === "SUBMITTED" ? line.quantity : 0),
        monthFulfilledQty: prev.monthFulfilledQty + (isFulfilledThisMonth ? line.quantity : 0),
        totalQty: prev.totalQty + line.quantity,
      });
    }
  }

  const clearFilters = () => {
    setState("");
    setStoreId("");
    setSearch("");
    setDay(today);
  };

  const openDialog = (next: "order" | "item", existingItem?: SupplyItem) => {
    setDialogError("");
    if (next === "item") {
      setEditingItemId(existingItem?.id ?? null);
      setItem({ name: existingItem?.name ?? "", unit: existingItem?.unit ?? "" });
    }
    if (next === "order") {
      setEditingItemId(null);
      setOrderStore(
        activeStores.find((store) => store.id === storeId)?.id ??
          (activeStores.length === 1 ? activeStores[0].id : ""),
      );
      requestId.current = crypto.randomUUID();
      setAmounts({});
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
        setAmounts({});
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

  const emptyState = !activeItems.length
    ? {
        title: "No active supplies in the catalog",
        description: manage
          ? "Add supplies before stores can place orders."
          : "Your workspace has no supplies to order yet.",
        action: manage ? <Button onClick={() => openDialog("item")}>Add supply</Button> : undefined,
      }
    : hasFilters
      ? {
          title: "No orders match these filters",
          description: "Clear the filters to see every store order.",
          action: (
            <Button variant="secondary" onClick={clearFilters}>
              Clear filters
            </Button>
          ),
        }
      : {
          title: "No orders yet",
          description: "Orders from stores will appear here.",
          action:
            manage && canOrder && activeStores.length > 0 ? (
              <Button onClick={() => openDialog("order")}>Place order</Button>
            ) : undefined,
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
        <span className="block max-w-[320px] whitespace-normal break-words hyphens-auto text-pretty text-xs">
          {row.original.lines
            .map(({ item: lineItem, quantity }) => `${lineItem.name} × ${quantity} ${lineItem.unit}`)
            .join(", ")}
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
                <span className="text-xs text-muted-foreground">-</span>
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
                  totalSelectedUnits > 0 ? (
                    <span className="text-xs font-medium text-muted-foreground tabular-nums">
                      {lines.length} {lines.length === 1 ? "item" : "items"} · {totalSelectedUnits} total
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

                    <div className="overflow-hidden rounded-lg border border-border">
                      <Table>
                        <thead>
                          <tr>
                            <Th>Supply</Th>
                            <Th>Unit</Th>
                            <Th align="right" className="w-36">
                              Quantity
                            </Th>
                          </tr>
                        </thead>
                        <tbody>
                          {activeItems.map((entry) => (
                            <tr key={entry.id} className="hover:bg-muted/30">
                              <Td className="font-medium text-foreground">{entry.name}</Td>
                              <Td className="text-xs text-muted-foreground">{entry.unit}</Td>
                              <Td align="right">
                                <Input
                                  type="number"
                                  min={0}
                                  max={10000}
                                  step={1}
                                  placeholder="0"
                                  aria-label={`Quantity for ${entry.name} (${entry.unit})`}
                                  value={amounts[entry.id] ?? ""}
                                  onChange={(event) =>
                                    setAmounts({ ...amounts, [entry.id]: event.target.value })
                                  }
                                  className="ml-auto h-9 w-28 text-right tabular-nums"
                                />
                              </Td>
                            </tr>
                          ))}
                        </tbody>
                      </Table>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <span className="text-xs text-muted-foreground">
                        Enter quantities for the items you need, then send the order.
                      </span>
                      <div className="flex items-center gap-2">
                        {totalSelectedUnits > 0 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={saving}
                            onClick={() => setAmounts({})}
                          >
                            Clear quantities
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

  // Admin / Manager view: full catalog, store orders, and usage estimates.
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
        <LoadingBlock label="Loading store supplies…" />
      ) : data ? (
        <>
          <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-3">
            <StatCard
              label="Open orders"
              value={openOrders.length}
            />
            <StatCard
              label="Fulfilled this month"
              value={fulfilledThisMonth.length}
              tone={fulfilledThisMonth.length ? "success" : "default"}
            />
            <StatCard label="Active catalog items" value={activeItems.length} />
          </div>

          <Card className="mb-6 overflow-hidden">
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
                action={
                  data.items.length ? (
                    <Button variant="secondary" onClick={clearFilters}>
                      Clear filters
                    </Button>
                  ) : manage ? (
                    <Button onClick={() => openDialog("item")}>Add supply</Button>
                  ) : undefined
                }
              />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Supply</Th>
                    <Th>Unit</Th>
                    <Th>Status</Th>
                    <Th align="right">Open requested</Th>
                    <Th align="right">Fulfilled this month</Th>
                    <Th align="right">Total ordered</Th>
                    {manage && <Th align="right" className="w-16">Actions</Th>}
                  </tr>
                </thead>
                <tbody>
                  {catalogItems.map((entry) => {
                    const metrics = itemMetrics.get(entry.id) ?? {
                      openQty: 0,
                      monthFulfilledQty: 0,
                      totalQty: 0,
                    };
                    return (
                      <tr key={entry.id} className="hover:bg-muted/30">
                        <Td className="font-medium text-foreground">{entry.name}</Td>
                        <Td className="text-xs text-muted-foreground">{entry.unit}</Td>
                        <Td>
                          <span className={entry.active ? "text-xs text-success" : "text-xs text-muted-foreground"}>
                            {entry.active ? "Active" : "Archived"}
                          </span>
                        </Td>
                        <Td align="right" className="tabular-nums">
                          {metrics.openQty}
                        </Td>
                        <Td align="right" className="tabular-nums">
                          {metrics.monthFulfilledQty}
                        </Td>
                        <Td align="right" className="tabular-nums">
                          {metrics.totalQty}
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

          <Card className="mb-6 overflow-hidden">
            <DataTable
              ariaLabel="Store orders"
              data={orders}
              columns={columns}
              stickyFirstColumn
              emptyTitle={emptyState.title}
              emptyDescription={emptyState.description}
              emptyAction={emptyState.action}
              toolbar={
                <FilterBar active={hasFilters} onClear={clearFilters}>
                  <FilterSearch
                    value={search}
                    onChange={setSearch}
                    placeholder="Search store or supply"
                    ariaLabel="Search store orders and forecast"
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
                    <Th>Supply</Th>
                    <Th align="right" className="whitespace-normal">
                      Requested on {formatDate(day)}
                    </Th>
                    <Th align="right" className="whitespace-normal">
                      Requested this month
                    </Th>
                    <Th align="right" className="whitespace-normal">
                      Fulfilled this month
                    </Th>
                    <Th align="right" className="whitespace-normal">
                      Next 30 days
                    </Th>
                    <Th align="right" className="whitespace-normal">
                      Next 60 days
                    </Th>
                  </tr>
                </thead>
                <tbody>
                  {report.map((row) => (
                    <tr key={`${row.storeId}:${row.itemId}`}>
                      <Td className="whitespace-nowrap text-xs font-medium">{row.storeName}</Td>
                      <Td className="whitespace-nowrap text-xs">
                        {row.itemName} · {row.unit}
                      </Td>
                      <Td align="right">{row.dayRequested}</Td>
                      <Td align="right">{row.monthRequested}</Td>
                      <Td align="right">{row.monthFulfilled}</Td>
                      <Td align="right">
                        {row.next30 ?? (
                          <span className="text-xs text-muted-foreground">
                            {row.historyDays} of 30 days
                          </span>
                        )}
                      </Td>
                      <Td align="right">{row.next60 ?? "—"}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            ) : (
              <EmptyState
                title={hasFilters ? "No usage matches these filters" : "No usage yet"}
                description={
                  hasFilters
                    ? "Clear the filters to see every store."
                    : "Usage appears after stores place orders."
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
            disabled={!item.name.trim() || !item.unit.trim()}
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
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Supply name">
              <Input
                value={item.name}
                onChange={(event) => setItem({ ...item, name: event.target.value })}
                maxLength={120}
              />
            </Field>
            <Field label="Unit" hint="For example, bottle, case, or roll">
              <Input
                value={item.unit}
                onChange={(event) => setItem({ ...item, unit: event.target.value })}
                maxLength={40}
              />
            </Field>
          </div>
        </div>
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
          {activeItems.map((entry) => (
            <Field key={entry.id} label={`${entry.name} (${entry.unit})`}>
              <Input
                min={0}
                max={10000}
                step={1}
                type="number"
                value={amounts[entry.id] ?? ""}
                onChange={(event) => setAmounts({ ...amounts, [entry.id]: event.target.value })}
              />
            </Field>
          ))}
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
