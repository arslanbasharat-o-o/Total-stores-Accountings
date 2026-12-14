import { NextResponse, type NextRequest } from "next/server";
import { ApiError, withApi, requireApiUser, readJson, searchParams } from "@/lib/api";
import { createSupplyItem, deleteSupplyItem, getSupplies, placeSupplyOrder, setSupplyItemActive, updateSupplyItem, updateSupplyOrder } from "@/server/services/supplies";

export const GET = withApi(async (req: NextRequest) => {
  const actor = await requireApiUser();
  const { companyId, storeId, day } = searchParams(req);
  if (!companyId) throw new ApiError(400, "Choose a workspace", "invalid");
  return NextResponse.json({ data: await getSupplies(actor, { companyId, storeId, day }) });
});

export const POST = withApi(async (req: NextRequest) => {
  const actor = await requireApiUser();
  const body = await readJson<Record<string, unknown>>(req);
  if (typeof body?.companyId !== "string" || !body.companyId) throw new ApiError(400, "Choose a workspace", "invalid");
  if (body.action === "item") return NextResponse.json({ data: await createSupplyItem(actor, body.companyId, body.name, body.description) }, { status: 201 });
  if (body.action === "updateItem") return NextResponse.json({ data: await updateSupplyItem(actor, body.companyId, body.id, body.name, body.description) });
  if (body.action === "setItemActive") return NextResponse.json({ data: await setSupplyItemActive(actor, body.companyId, body.id, body.active) });
  if (body.action === "deleteItem") return NextResponse.json({ data: await deleteSupplyItem(actor, body.companyId, body.id) });
  if (body.action === "order" && typeof body.storeId === "string" && typeof body.requestId === "string") {
    return NextResponse.json({ data: await placeSupplyOrder(actor, body.companyId, body.storeId, body.lines, body.requestId) }, { status: 201 });
  }
  if (body.action === "status" && typeof body.id === "string") {
    return NextResponse.json({ data: await updateSupplyOrder(actor, body.companyId, body.id, body.status) });
  }
  throw new ApiError(400, "Choose a supply action", "invalid");
});
