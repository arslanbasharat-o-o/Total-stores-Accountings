import { NextResponse, type NextRequest } from "next/server";
import { ApiError, requireApiUser, readJson, searchParams, withApi } from "@/lib/api";
import { PERMISSIONS } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import {
  getConfiguredOpenAIApiKey,
  getConfiguredOpenAIModel,
  getOpenAIConfigStatus,
  removeOpenAIModel,
  removeOpenAIApiKey,
  saveOpenAIModel,
  saveOpenAIApiKey,
} from "@/server/ai/openai-config";
import { listOpenAIStatementModels, recommendedOpenAIModel, testOpenAIStatementModel } from "@/server/ai/openai-models";

export const runtime = "nodejs";

type ApiUser = Awaited<ReturnType<typeof requireApiUser>>;

async function assertCompanyAccess(user: ApiUser, companyId: string) {
  if (!user.companyIds.includes(companyId) && user.roleKey !== "SUPER_ADMIN") {
    throw new ApiError(403, "You cannot manage this workspace", "forbidden");
  }
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
  if (!company) throw new ApiError(404, "Workspace not found", "not_found");
}

function settingResponse(data: unknown) {
  return NextResponse.json({ data }, { headers: { "Cache-Control": "no-store" } });
}

async function readSettings() {
  const [status, model] = await Promise.all([getOpenAIConfigStatus(), getConfiguredOpenAIModel()]);
  return { ...status, model };
}

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.SETTINGS_VIEW);
  const params = searchParams(req);
  if (!params.companyId) throw new ApiError(400, "companyId is required", "invalid");
  await assertCompanyAccess(user, params.companyId);
  return settingResponse(await readSettings());
});

export const POST = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.SETTINGS_VIEW);
  const body = await readJson<{ companyId?: string }>(req);
  if (typeof body.companyId !== "string" || !body.companyId.trim()) {
    throw new ApiError(400, "companyId is required", "invalid");
  }
  await assertCompanyAccess(user, body.companyId.trim());
  const apiKey = await getConfiguredOpenAIApiKey();
  if (!apiKey) throw new ApiError(409, "Save a processing API key before testing the connection.", "openai_not_configured");
  const models = await listOpenAIStatementModels(apiKey);
  const settings = await readSettings();
  return settingResponse({ ...settings, models, recommendedModel: recommendedOpenAIModel(models) });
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
    throw new ApiError(409, "Document processing is managed by the server", "environment_managed");
  }
  if (
    typeof body.apiKey !== "string" ||
    body.apiKey.trim().length < 20 ||
    body.apiKey.trim().length > 512 ||
    /[\u0000-\u0020\u007f]/.test(body.apiKey.trim())
  ) {
    throw new ApiError(400, "Enter a valid processing API key", "invalid_api_key");
  }

  if (!(await getOpenAIConfigStatus()).encryptionAvailable) {
    throw new ApiError(503, "Secure settings storage is not configured on this server.", "secret_storage_unavailable");
  }

  const apiKey = body.apiKey.trim();
  const models = await listOpenAIStatementModels(apiKey);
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

  const settings = await readSettings();
  return settingResponse({ ...settings, models, recommendedModel: recommendedOpenAIModel(models) });
});

export const PUT = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.SETTINGS_MANAGE);
  const body = await readJson<{ companyId?: string; model?: unknown }>(req);
  if (typeof body.companyId !== "string" || !body.companyId.trim()) {
    throw new ApiError(400, "companyId is required", "invalid");
  }
  const companyId = body.companyId.trim();
  await assertCompanyAccess(user, companyId);
  if (typeof body.model !== "string" || !/^[a-zA-Z0-9._:-]{1,120}$/.test(body.model)) {
    throw new ApiError(400, "Choose a valid processing model.", "invalid_model");
  }
  const apiKey = await getConfiguredOpenAIApiKey();
  if (!apiKey) throw new ApiError(409, "Save a processing API key before choosing a model.", "openai_not_configured");
  const models = await listOpenAIStatementModels(apiKey);
  if (!models.includes(body.model)) {
    throw new ApiError(400, "That model is unavailable for this key.", "openai_model_unavailable");
  }

  await testOpenAIStatementModel(apiKey, body.model);
  const before = await getConfiguredOpenAIModel();
  await prisma.$transaction(async (tx) => {
    await saveOpenAIModel(body.model as string, user.id, tx);
    await writeAudit({
      userId: user.id,
      userEmail: user.email,
      action: "SETTINGS_UPDATED",
      entityType: "SystemSetting",
      entityId: companyId,
      before: { openAIModel: before },
      after: { openAIModel: body.model },
    }, tx);
  });

  return settingResponse(await readSettings());
});

export const DELETE = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.SETTINGS_MANAGE);
  const params = searchParams(req);
  if (!params.companyId) throw new ApiError(400, "companyId is required", "invalid");
  await assertCompanyAccess(user, params.companyId);
  if (process.env.OPENAI_API_KEY?.trim()) {
    throw new ApiError(409, "Document processing is managed by the server", "environment_managed");
  }

  const before = await getOpenAIConfigStatus();
  await prisma.$transaction(async (tx) => {
    await removeOpenAIApiKey(tx);
    await removeOpenAIModel(tx);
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

  return settingResponse(await readSettings());
});
