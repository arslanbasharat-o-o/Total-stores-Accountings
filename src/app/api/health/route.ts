import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const headers = { "Cache-Control": "no-store" };

  try {
    await prisma.$queryRaw`SELECT 1`;
    return Response.json(
      {
        status: "ok",
        version: process.env.APP_VERSION ?? "development",
        revision: process.env.GIT_SHA ?? "local",
        checks: { database: "ok" },
      },
      { headers },
    );
  } catch {
    return Response.json(
      { status: "unavailable", checks: { database: "unavailable" } },
      { status: 503, headers },
    );
  }
}
