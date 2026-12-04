"use client";

import * as React from "react";
import { Package, Plus } from "lucide-react";
import { useApp } from "@/components/providers";
import { hasPermission } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { api, formatApiError, queryString } from "@/lib/client";
import { formatDate, toDateInput } from "@/lib/dates";
import { FilterPanel } from "@/components/filter-panel";
import { StateStoreFilter, type StoreFilterOption } from "@/components/state-store-filter";
import { stateCode } from "@/lib/us-states";
import { Alert, Button, Card, CardHeader, Field, Input, Modal, PageHeader, Select, Table, Td, Th, toast } from "@/components/ui";

interface SupplyItem { id: string; name: string; unit: string }
interface Order {
  id: string; storeId: string; store: { name: string }; status: "SUBMITTED" | "FULFILLED" | "CANCELLED";
  createdAt: string; lines: { itemId: string; item: SupplyItem; quantity: number }[];
}
interface SupplyPageData {
  stores: (StoreFilterOption & { status: string })[];
  items: SupplyItem[];
  orders: Order[];
  report: {
    storeId: string; storeName: string; itemId: string; itemName: string; unit: string;
    dayRequested: number; monthRequested: number; monthFulfilled: number;
    historyDays: number; next30: number | null; next60: number | null;
  }[];
}
const statusLabel = { SUBMITTED: "Requested", FULFILLED: "Fulfilled", CANCELLED: "Cancelled" };

export default function SuppliesPage() {
  const { companyId, user } = useApp();
  const manage = hasPermission(user, PERMISSIONS.SUPPLY_MANAGE);
  const canOrder = hasPermission(user, PERMISSIONS.SUPPLY_ORDER);
  const canView = hasPermission(user, PERMISSIONS.SUPPLY_VIEW);
  const [data, setData] = React.useState<SupplyPageData | null>(null);
  const [state, setState] = React.useState("");
  const [storeId, setStoreId] = React.useState("");
  const [day, setDay] = React.useState(() => toDateInput(new Date()));
  const [dialog, setDialog] = React.useState<"order" | "item" | null>(null);
  const [review, setReview] = React.useState<{ id: string; status: "FULFILLED" | "CANCELLED" } | null>(null);
  const [error, setError] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [orderStore, setOrderStore] = React.useState("");
  const [amounts, setAmounts] = React.useState<Record<string, string>>({});
  const [item, setItem] = React.useState({ name: "", unit: "" });
  const requestId = React.useRef("");
  const loadGeneration = React.useRef(0);
  const load = React.useCallback(async () => {
    if (!companyId || !canView) return;
    const generation = ++loadGeneration.current;
    setLoading(true);
    try {
      const result = await api.get<SupplyPageData>(`/api/supplies${queryString({ companyId, day })}`);
      if (generation === loadGeneration.current) { setData(result); setError(""); }
    } catch (err) {
      if (generation === loadGeneration.current) setError(formatApiError(err));
    } finally {
      if (generation === loadGeneration.current) setLoading(false);
    }
  }, [companyId, day, canView]);

  React.useEffect(() => { void load(); }, [load]);

  if (!canView) return <Alert tone="warning">You do not have access to store supplies.</Alert>;
  const states = new Map((data?.stores ?? []).map((store) => [store.id, stateCode(store.state)]));
  const visible = (id: string) => (!storeId || id === storeId) && (!state || states.get(id) === state);
  const orders = data?.orders.filter((order) => visible(order.storeId)) ?? [];
  const report = data?.report.filter((row) => visible(row.storeId)) ?? [];
  const activeStores = data?.stores.filter((store) => store.status === "ACTIVE") ?? [];
  const lines = Object.entries(amounts).filter(([, quantity]) => Number(quantity) > 0).map(([itemId, quantity]) => ({ itemId, quantity: Number(quantity) }));
  const post = async (input: Record<string, unknown>, message: string) => {
    if (!companyId || saving) return;
    setSaving(true);
    try {
      await api.post("/api/supplies", { companyId, ...input });
      toast.success(message);
      setDialog(null);
      setReview(null);
      void load();
    } catch (err) {
      toast.error(formatApiError(err));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="space-y-4">
      <PageHeader title="Store supplies" actions={<>
        {manage && <Button variant="secondary" onClick={() => { setItem({ name: "", unit: "" }); setDialog("item"); }}><Plus className="size-4" /> Add supply</Button>}
        {canOrder && <Button disabled={!activeStores.length || !data?.items.length} onClick={() => {
          setOrderStore(activeStores.find((store) => store.id === storeId)?.id ?? (activeStores.length === 1 ? activeStores[0].id : ""));
          requestId.current = crypto.randomUUID();
          setAmounts({});
          setDialog("order");
        }}><Package className="size-4" /> Place order</Button>}
      </>} />
      {error && <Alert tone="error">{error}</Alert>}
      <div className="flex flex-wrap items-center gap-2">
        <StateStoreFilter stores={data?.stores ?? []} state={state} storeId={storeId} onStateChange={setState} onStoreChange={setStoreId} />
        <FilterPanel active={day !== toDateInput(new Date())}>
          <Field label="Report date"><Input type="date" value={day} onChange={(event) => { if (event.target.value) setDay(event.target.value); }} /></Field>
        </FilterPanel>
      </div>
      {loading && !data && <p role="status" className="text-sm text-muted-foreground">Loading supplies…</p>}
      <Card>
        <CardHeader title="Orders" />
        {!data?.items.length && !loading && <p className="p-4 text-sm text-muted-foreground">{manage ? "Add catalog items before stores can place orders." : "Your supply catalog is empty."}</p>}
        {orders.length > 0 ? <Table>
          <thead><tr><Th>Store</Th><Th>Requested</Th><Th>Items</Th><Th>Status</Th>{manage && <Th>Actions</Th>}</tr></thead>
          <tbody>{orders.map((order) => <tr key={order.id}>
            <Td>{order.store.name}</Td><Td>{formatDate(order.createdAt)}</Td>
            <Td className="whitespace-normal">{order.lines.map(({ item: lineItem, quantity }) => `${lineItem.name} · ${quantity} ${lineItem.unit}`).join(", ")}</Td>
            <Td>{statusLabel[order.status]}</Td>
            {manage && <Td>{order.status === "SUBMITTED" && <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => setReview({ id: order.id, status: "FULFILLED" })}>Fulfill</Button>
              <Button variant="ghost" size="sm" onClick={() => setReview({ id: order.id, status: "CANCELLED" })}>Cancel order</Button>
            </div>}</Td>}
          </tr>)}</tbody>
        </Table> : !loading && <p className="p-4 text-sm text-muted-foreground">No orders in this view.</p>}
      </Card>
      <Card>
        <CardHeader title="Estimated usage and forecast" />
        <p className="px-4 pb-3 text-sm text-muted-foreground">Usage is estimated from orders. Cancelled orders are excluded. Forecasts use up to 60 days of order history and appear after 30 calendar days of history.</p>
        {report.length ? <Table>
          <thead><tr><Th>Store</Th><Th>Supply</Th><Th>Requested on {day}</Th><Th>Requested this month</Th><Th>Fulfilled from this month</Th><Th>Next 30 days</Th><Th>Next 60 days</Th></tr></thead>
          <tbody>{report.map((row) => <tr key={`${row.storeId}:${row.itemId}`}>
            <Td>{row.storeName}</Td><Td>{row.itemName} · {row.unit}</Td><Td>{row.dayRequested}</Td><Td>{row.monthRequested}</Td><Td>{row.monthFulfilled}</Td>
            <Td>{row.next30 ?? `${row.historyDays}/30 history days`}</Td><Td>{row.next60 ?? "—"}</Td>
          </tr>)}</tbody>
        </Table> : !loading && <p className="p-4 text-sm text-muted-foreground">Supply history will appear after orders are placed.</p>}
      </Card>
      <Modal open={dialog === "item"} onClose={() => !saving && setDialog(null)} title="Add a supply" footer={
        <Button loading={saving} loadingLabel="Saving…" disabled={!item.name.trim() || !item.unit.trim()} onClick={() => post({ action: "item", ...item }, "Supply added")}>Add supply</Button>
      }>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Supply name"><Input value={item.name} onChange={(event) => setItem({ ...item, name: event.target.value })} maxLength={120} /></Field>
          <Field label="Unit" hint="For example, bottle, case, or roll"><Input value={item.unit} onChange={(event) => setItem({ ...item, unit: event.target.value })} maxLength={40} /></Field>
        </div>
      </Modal>
      <Modal open={dialog === "order"} onClose={() => !saving && setDialog(null)} title="Place a supply order" footer={
        <Button loading={saving} loadingLabel="Sending…" disabled={!orderStore || !lines.length} onClick={() => post({ action: "order", storeId: orderStore, requestId: requestId.current, lines }, "Supply order sent")}>Send order</Button>
      }>
        <div className="space-y-3">
          <Field label="Store"><Select value={orderStore} onChange={(event) => setOrderStore(event.target.value)}>
            <option value="">Choose a store</option>{activeStores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
          </Select></Field>
          {(data?.items ?? []).map((entry) => <Field key={entry.id} label={`${entry.name} (${entry.unit})`}>
            <Input min={0} max={10000} step={1} type="number" value={amounts[entry.id] ?? ""} onChange={(event) => setAmounts({ ...amounts, [entry.id]: event.target.value })} />
          </Field>)}
        </div>
      </Modal>
      <Modal open={Boolean(review)} onClose={() => !saving && setReview(null)} title={review?.status === "FULFILLED" ? "Mark order fulfilled" : "Cancel this order"} footer={
        <Button loading={saving} loadingLabel="Saving…" onClick={() => review && post({ action: "status", ...review }, "Order updated")}>Confirm</Button>
      }>
        <p className="text-sm text-muted-foreground">{review?.status === "FULFILLED" ? "Confirm the store received all items in this order." : "This request will be removed from the usage estimate."}</p>
      </Modal>
    </div>
  );
}
