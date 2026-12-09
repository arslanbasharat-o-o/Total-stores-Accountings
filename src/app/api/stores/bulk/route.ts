import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { createStore } from "@/server/services/masterData";

export const runtime = "nodejs";

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.STORE_MANAGE);
  const body = await readJson<{ companyId?: string; items?: Record<string, unknown>[] }>(req);
  const companyId = String(body?.companyId ?? "");
  const items = body?.items;
  if (!companyId || !Array.isArray(items) || items.length === 0 || items.length > 200) {
    throw new ApiError(400, "Provide a company and between 1 and 200 stores", "invalid");
  }

  const created = await prisma.$transaction(async (tx) => {
    const out: { id: string; name: string }[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const row = items[i];
      if (!row || typeof row !== "object") throw new ApiError(400, `Row ${i + 1}: Invalid store row`, "invalid");
      try {
        out.push(await createStore(user, { ...row, companyId }, { transaction: tx }));
      } catch (err) {
        if (err instanceof ApiError) {
          throw new ApiError(err.status, `Row ${i + 1}: ${err.message}`, err.code);
        }
        throw err;
      }
    }
    return out;
  });

  return NextResponse.json({ data: { created: created.length, items: created } }, { status: 201 });
});
