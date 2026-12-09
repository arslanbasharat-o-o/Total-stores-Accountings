import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, ApiError } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { parseDateInput } from "@/lib/dates";
import { prisma } from "@/lib/db";
import { classifyBillCategoryWithAI } from "@/server/ai/address";
import { createPayable } from "@/server/services/payables";

export const runtime = "nodejs";

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.PAYABLE_CREATE);
  const body = await readJson<{ companyId?: string; items?: Record<string, unknown>[] }>(req);
  const companyId = String(body?.companyId ?? "");
  const items = body?.items;
  if (!companyId || !Array.isArray(items) || items.length === 0 || items.length > 200) {
    throw new ApiError(400, "Provide a company and between 1 and 200 bills", "invalid");
  }

  const needsAuto = items.some((row) => !row?.categoryId || row.categoryId === "AUTO");
  const categories = needsAuto
    ? await prisma.expenseCategory.findMany({ where: { active: true }, select: { id: true, code: true, name: true } })
    : [];

  const resolvedCategories: string[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const row = items[i];
    if (!row || typeof row !== "object") throw new ApiError(400, `Row ${i + 1}: Invalid bill row`, "invalid");
    let categoryId = String(row.categoryId ?? "");
    if ((!categoryId || categoryId === "AUTO") && String(row.description ?? "").trim()) {
      const matched = await classifyBillCategoryWithAI({
        description: String(row.description),
        vendorName: null,
        categories,
      });
      if (matched) categoryId = matched.id;
    }
    resolvedCategories.push(categoryId);
  }

  const created = await prisma.$transaction(async (tx) => {
    const out: { id: string; invoiceNumber: string | null }[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const row = items[i];
      try {
        const payable = await createPayable(
          user,
          {
            companyId,
            storeId: String(row.storeId ?? ""),
            categoryId: resolvedCategories[i],
            vendorId: (row.vendorId as string | null) ?? null,
            employeeId: (row.employeeId as string | null) ?? null,
            billingYear: Number(row.billingYear),
            billingMonth: Number(row.billingMonth),
            invoiceNumber: (row.invoiceNumber as string | null) ?? null,
            invoiceDate: row.invoiceDate ? parseDateInput(String(row.invoiceDate)) : null,
            dueDate: parseDateInput(String(row.dueDate ?? "")),
            description: String(row.description ?? ""),
            amountCents: row.amountCents === undefined || row.amountCents === null || row.amountCents === "" ? null : Number(row.amountCents),
            source: "MANUAL",
            notes: (row.notes as string | null) ?? null,
          },
          tx,
        );
        out.push({ id: payable.id, invoiceNumber: payable.invoiceNumber });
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
