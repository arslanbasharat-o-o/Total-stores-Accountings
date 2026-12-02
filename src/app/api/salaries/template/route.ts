import { NextResponse } from "next/server";
import { withApi, requireApiUser } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { buildSalaryTemplate } from "@/server/services/salary";

export const runtime = "nodejs";

export const GET = withApi(async () => {
  await requireApiUser(PERMISSIONS.SALARY_IMPORT);
  const buffer = await buildSalaryTemplate();
  return new NextResponse(buffer as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="salary-import-template.xlsx"',
    },
  });
});