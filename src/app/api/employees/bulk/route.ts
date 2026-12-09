import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { createEmployee } from "@/server/services/masterData";

export const runtime = "nodejs";

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.EMPLOYEE_MANAGE);
  const body = await readJson<{ items?: Record<string, unknown>[] }>(req);
  const items = body?.items;
  if (!Array.isArray(items) || items.length === 0 || items.length > 200) {
    throw new ApiError(400, "Provide between 1 and 200 employees", "invalid");
  }

  const created = await prisma.$transaction(async (tx) => {
    const out: { id: string; name: string }[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const row = items[i];
      if (!row || typeof row !== "object") throw new ApiError(400, `Row ${i + 1}: Invalid employee row`, "invalid");
      try {
        out.push(await createEmployee(user, row, { transaction: tx }));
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
