import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, searchParams, ApiError } from "@/lib/api";
import { accessibleStoreFilter, hasCashPermission, hasPermission } from "@/lib/auth/access";
import { PERMISSIONS, ROLE_KEYS } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { assertCompanyAccess } from "@/server/access";
import { createEmployeeProfileLink } from "@/server/services/employee-profile-links";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser();
  if (!hasPermission(user, PERMISSIONS.EMPLOYEE_MANAGE) && !hasCashPermission(user, "create") && !hasCashPermission(user, "pickup")) {
    throw new ApiError(403, "You do not have permission to manage employee portal links", "forbidden");
  }
  if (user.roleKey === ROLE_KEYS.EMPLOYEE) {
    throw new ApiError(403, "Only managers or administrators can issue employee portal links", "forbidden");
  }
  const { companyId } = searchParams(req);
  if (!companyId) throw new ApiError(400, "companyId is required", "invalid");
  assertCompanyAccess(user, companyId);

  const storeScope = accessibleStoreFilter(user);
  const employees = await prisma.employee.findMany({
    where: {
      companyId,
      status: "ACTIVE",
      ...(storeScope.id
        ? { OR: [{ storeId: storeScope.id }, { storeAssignments: { some: { effectiveTo: null, storeId: storeScope.id } } }] }
        : {}),
    },
    select: {
      id: true,
      employeeNumber: true,
      name: true,
      email: true,
      store: { select: { name: true } },
      storeAssignments: {
        where: { effectiveTo: null },
        include: { store: { select: { name: true } } },
      },
      profileLinks: {
        where: { usedAt: null },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { id: true, expiresAt: true, persistent: true, createdAt: true },
      },
    },
    orderBy: { name: "asc" },
  });

  return NextResponse.json({
    data: employees.map((emp) => {
      const storeNames = [...new Set([emp.store?.name, ...emp.storeAssignments.map((a) => a.store.name)].filter(Boolean))];
      const activeLink = emp.profileLinks[0] ?? null;
      return {
        id: emp.id,
        employeeNumber: emp.employeeNumber,
        name: emp.name,
        email: emp.email,
        storeNames,
        activeLink,
      };
    }),
  });
});

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser();
  if (user.roleKey === ROLE_KEYS.EMPLOYEE) {
    throw new ApiError(403, "Only managers or administrators can issue employee portal links", "forbidden");
  }
  const body = await readJson<{ employeeId?: string }>(req);
  const employeeId = typeof body.employeeId === "string" ? body.employeeId.trim() : "";
  if (!employeeId) throw new ApiError(400, "employeeId is required", "invalid");
  const link = await createEmployeeProfileLink(user, employeeId);
  const base = process.env.APP_URL ?? req.nextUrl.origin;
  return NextResponse.json({
    data: { ...link, url: new URL(`/employee-onboarding/${link.token}`, base).toString() },
  });
});
