import manifest from "../../../../package.json";
import { NextResponse, type NextRequest } from "next/server";
import { withApi, requireApiUser, readJson, searchParams, ApiError } from "@/lib/api";
import { PERMISSIONS, SETTING_DEFAULTS, type SettingKey } from "@/lib/constants";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { getCleanupSummary } from "@/server/services/admin";
import { OPENAI_API_KEY_SETTING } from "@/server/ai/openai-config";

const EDITABLE_KEYS: SettingKey[] = [
  "payable.defaultDueDays",
  "approvals.paymentsRequired",
  "reconciliation.paymentToPostingToleranceDays",
  "reconciliation.highConfidence",
  "reconciliation.mediumConfidence",
  "reconciliation.requireUniqueEvidence",
  "reconciliation.autoConfirmHigh",
  "statements.maxUploadMb",
  "security.separationOfDuties",
  "security.maxLoginAttempts",
  "security.lockoutMinutes",
  "security.sessionTtlHours",
];

export const runtime = "nodejs";

function assertCompanyAccess(user: Awaited<ReturnType<typeof requireApiUser>>, companyId: string) {
  if (!user.companyIds.includes(companyId) && user.roleKey !== "SUPER_ADMIN") {
    throw new ApiError(403, "You cannot manage this company", "forbidden");
  }
}

function validateSetting(key: string, value: unknown): value is (typeof SETTING_DEFAULTS)[SettingKey] {
  if (!(key in SETTING_DEFAULTS)) return false;
  const fallback = SETTING_DEFAULTS[key as SettingKey];
  if (typeof fallback === "boolean") return typeof value === "boolean";
  if (typeof fallback === "number") {
    if (typeof value !== "number" || !Number.isInteger(value)) return false;
    const ranges: Record<string, [number, number]> = {
      "finance.financialYearStartMonth": [1, 12],
      "payable.defaultDueDays": [0, 365],
      "recurring.generationDay": [1, 28],
      "reconciliation.dateToleranceDays": [0, 180],
      "reconciliation.paymentToPostingToleranceDays": [0, 180],
      "reconciliation.highConfidence": [1, 100],
      "reconciliation.mediumConfidence": [1, 100],
      "statements.maxUploadMb": [1, 100],
      "security.maxLoginAttempts": [1, 20],
      "security.lockoutMinutes": [1, 1440],
      "security.sessionTtlHours": [1, 168],
      "documents.retentionYears": [1, 50],
    };
    const range = ranges[key];
    return !range || (value >= range[0] && value <= range[1]);
  }
  if (Array.isArray(fallback)) {
    return Array.isArray(value) && value.every((v) => Number.isInteger(v) && v >= 0 && v <= 365) && new Set(value).size === value.length;
  }
  if (typeof fallback === "string") return typeof value === "string" && /^[A-Z]{3}$/.test(value);
  return false;
}

export const GET = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.SETTINGS_VIEW);
  const params = searchParams(req);
  if (!params.companyId) throw new ApiError(400, "companyId is required", "invalid");
  assertCompanyAccess(user, params.companyId);
  const [rows, summary, company] = await Promise.all([
    prisma.systemSetting.findMany({
      where: { AND: [{ key: { not: OPENAI_API_KEY_SETTING } }, { NOT: { key: { startsWith: "integration.whatsapp." } } }] },
      select: { key: true, value: true },
    }),
    getCleanupSummary(params.companyId),
    prisma.company.findUnique({
      where: { id: params.companyId },
      select: { currency: true },
    }),
  ]);
  if (!company) throw new ApiError(404, "Workspace not found", "not_found");
  const settings = { ...SETTING_DEFAULTS } as Record<string, unknown>;
  for (const row of rows) settings[row.key] = row.value;
  settings["company.defaultCurrency"] = company.currency;
  return NextResponse.json({
    data: {
      settings,
      cleanup: summary,
      build: { version: process.env.APP_VERSION ?? manifest.version, revision: process.env.GIT_SHA ?? null },
    },
  });
});

export const PATCH = withApi(async (req: NextRequest) => {
  const user = await requireApiUser(PERMISSIONS.SETTINGS_MANAGE);
  const body = await readJson<{ companyId?: string; settings?: Record<string, unknown> }>(req);
  if (!body.companyId || !body.settings || typeof body.settings !== "object" || Array.isArray(body.settings)) {
    throw new ApiError(400, "Settings are required", "invalid");
  }
  assertCompanyAccess(user, body.companyId);
  const settings = body.settings ?? {};
  const entries = Object.entries(settings);
  if (!entries.length) {
    throw new ApiError(400, "Choose at least one setting to save", "invalid");
  }
  for (const [key, value] of entries) {
    if (!EDITABLE_KEYS.includes(key as SettingKey)) throw new ApiError(400, `This setting cannot be changed here: ${key}`, "invalid_setting");
    if (!validateSetting(key, value)) throw new ApiError(400, `Invalid value for ${key}`, "invalid_setting");
  }
  if (typeof settings["reconciliation.highConfidence"] === "number" &&
      typeof settings["reconciliation.mediumConfidence"] === "number" &&
      settings["reconciliation.mediumConfidence"] > settings["reconciliation.highConfidence"]) {
    throw new ApiError(400, "Medium match confidence must be no higher than high confidence", "invalid_setting");
  }
  await prisma.$transaction(async (tx) => {
    const company = await tx.company.findUnique({ where: { id: body.companyId }, select: { id: true } });
    if (!company) throw new ApiError(404, "Workspace not found", "not_found");

    if (entries.length) {
      const existing = await tx.systemSetting.findMany({ where: { key: { in: entries.map(([key]) => key) } } });
      const before = Object.fromEntries(existing.map(({ key, value }) => [key, value]));
      await Promise.all(entries.map(([key, value]) => tx.systemSetting.upsert({
        where: { key },
        create: { key, value: value as never, updatedById: user.id },
        update: { value: value as never, updatedById: user.id },
      })));
      await writeAudit({
        userId: user.id,
        userEmail: user.email,
        action: "SETTINGS_UPDATED",
        entityType: "SystemSetting",
        entityId: body.companyId,
        before,
        after: settings,
      }, tx);
    }
  });

  return NextResponse.json({ data: { saved: entries.length } });
});
