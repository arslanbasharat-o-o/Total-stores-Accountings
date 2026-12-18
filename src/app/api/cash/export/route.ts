import { type NextRequest } from "next/server";
import { requireApiUser, withApi } from "@/lib/api";
import { exportCash } from "@/server/services/cash-export";
export const GET = withApi(async (req: NextRequest) => exportCash({ user: await requireApiUser() },req.nextUrl.searchParams));
