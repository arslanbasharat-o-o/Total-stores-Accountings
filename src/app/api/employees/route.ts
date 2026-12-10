import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, searchParams, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { createEmployee, listEmployees } from "@/server/services/masterData";

export const runtime = "nodejs";

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.EMPLOYEE_VIEW);
  const params = searchParams(req);
  if (!params.companyId) throw new ApiError(400, "companyId is required", "invalid");
  return NextResponse.json(
    {
      data: await listEmployees(user, {
        companyId: params.companyId,
        storeId: params.storeId,
        state: params.state,
        search: params.search,
        status: params.status,
      }),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
});

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.EMPLOYEE_MANAGE);
  const body = await readJson<Record<string, unknown>>(req);
  return NextResponse.json({ data: await createEmployee(user, body) }, { status: 201 });
});
