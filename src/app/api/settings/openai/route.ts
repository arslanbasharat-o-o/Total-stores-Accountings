import { NextResponse, type NextRequest } from "next/server";
import { ApiError, requireApiUser, readJson, searchParams, withApi } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import {
  getOpenAIConfigStatus,
  removeOpenAIApiKey,
  saveOpenAIApiKey,
} from "@/server/ai/openai-config";

export const runtime = "nodejs";

type ApiUser = Awaited<ReturnType<typeof requireApiUser>>;

async function assertCompanyAccess(user: ApiUser, companyId: string) {
  if (!user.companyIds.includes(companyId) && user.roleKey !== "SUPER_ADMIN") {
    throw new ApiError(403, "You cannot manage this workspace", "forbidden");
  }
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
  if (!company) throw new ApiError(404, "Workspace not found", "not_found");
}

function settingResponse(data: Awaited<ReturnType<typeof getOpenAIConfigStatus>>) {
  return NextResponse.json({ data }, { headers: { "Cache-Control": "no-store" } });
}

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.SETTINGS_VIEW);
  const params = searchParams(req);
  if (!params.companyId) throw new ApiError(400, "companyId is required", "invalid");
  await assertCompanyAccess(user, params.companyId);
  return settingResponse(await getOpenAIConfigStatus());
});

export const PATCH = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.SETTINGS_MANAGE);
  const body = await readJson<{ companyId?: string; apiKey?: unknown }>(req);
  if (typeof body.companyId !== "string" || !body.companyId.trim()) {
    throw new ApiError(400, "companyId is required", "invalid");
  }
  const companyId = body.companyId.trim();
  await assertCompanyAccess(user, companyId);
  if (process.env.OPENAI_API_KEY?.trim()) {
    throw new ApiError(409, "OpenAI is managed by the server environment", "environment_managed");
  }
  if (
    typeof body.apiKey !== "string" ||
    body.apiKey.trim().length < 20 ||
    body.apiKey.trim().length > 512 ||
    /[\u0000-\u0020\u007f]/.test(body.apiKey.trim())
  ) {
    throw new ApiError(400, "Enter a valid OpenAI API key", "invalid_api_key");
  }

  const apiKey = body.apiKey.trim();
  const before = await getOpenAIConfigStatus();
  await prisma.$transaction(async (tx) => {
    await saveOpenAIApiKey(apiKey, user.id, tx);
    await writeAudit({
      userId: user.id,
      userEmail: user.email,
      action: "SETTINGS_UPDATED",
      entityType: "SystemSetting",
      entityId: companyId,
      before: { openAIKeyConfigured: before.configured },
      after: { openAIKeyConfigured: true, source: "settings" },
    }, tx);
  });

  return settingResponse(await getOpenAIConfigStatus());
});

export const DELETE = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.SETTINGS_MANAGE);
  const params = searchParams(req);
  if (!params.companyId) throw new ApiError(400, "companyId is required", "invalid");
  await assertCompanyAccess(user, params.companyId);
  if (process.env.OPENAI_API_KEY?.trim()) {
    throw new ApiError(409, "OpenAI is managed by the server environment", "environment_managed");
  }

  const before = await getOpenAIConfigStatus();
  await prisma.$transaction(async (tx) => {
    await removeOpenAIApiKey(tx);
    if (before.source === "settings") {
      await writeAudit({
        userId: user.id,
        userEmail: user.email,
        action: "SETTINGS_UPDATED",
        entityType: "SystemSetting",
        entityId: params.companyId!,
        before: { openAIKeyConfigured: before.configured },
        after: { openAIKeyConfigured: false, source: "none" },
      }, tx);
    }
  });

  return settingResponse(await getOpenAIConfigStatus());
});
