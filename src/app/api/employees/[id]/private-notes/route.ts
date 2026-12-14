import { NextResponse, type NextRequest } from "next/server";
import { ApiError, readJson, requireApiUser, withApi } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { createEmployeePrivateNote, listEmployeePrivateNotes } from "@/server/services/employee-verification";

export const runtime = "nodejs";

export const GET = withApi<{ params: Promise<{ id: string }> }>(async (_req, context) => {
  const user = await requireApiUser(PERMISSIONS.EMPLOYEE_SENSITIVE_MANAGE);
  const { id } = await context.params;
  return NextResponse.json({ data: await listEmployeePrivateNotes(user, id) }, { headers: { "Cache-Control": "private, no-store" } });
});

export const POST = withApi<{ params: Promise<{ id: string }> }>(async (req: NextRequest, context) => {
  const user = await requireApiUser(PERMISSIONS.EMPLOYEE_SENSITIVE_MANAGE);
  const { id } = await context.params;
  const body = await readJson<Record<string, unknown>>(req);
  if (typeof body.content !== "string") throw new ApiError(400, "Enter a transcript or note", "invalid_note");
  return NextResponse.json({ data: await createEmployeePrivateNote(user, id, body.content, body.type) }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
});
