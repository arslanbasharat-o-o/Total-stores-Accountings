import { NextResponse } from "next/server";
import { withApi, requireApiUser, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { getStatementDetail } from "@/server/services/statementsQuery";
import { readUpload } from "@/server/storage";
export const GET = withApi<{ params: Promise<{ id: string }> }>(async (_req, ctx) => {
  const user = await requireApiUser(PERMISSIONS.STATEMENT_VIEW);
  const statement = await getStatementDetail(user, (await ctx.params).id);
  if (!statement.storedPath) throw new ApiError(404, "Original file is unavailable", "not_found");
  return new NextResponse(new Uint8Array(await readUpload(statement.storedPath)), { headers: { "Cache-Control": "no-store, private", "Content-Type": "application/octet-stream", "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(statement.fileName), "X-Content-Type-Options": "nosniff" } });
});
