import { cache } from "react";
import { prisma } from "@/lib/db";
import { SETTING_DEFAULTS, type SettingKey } from "@/lib/constants";
import { OPENAI_API_KEY_SETTING } from "@/server/ai/openai-config";

type SettingsMap = Record<string, unknown>;

const getSettings = cache(async (): Promise<SettingsMap> => {
  const rows = await prisma.systemSetting.findMany({ where: { key: { not: OPENAI_API_KEY_SETTING } } });
  const map: SettingsMap = { ...SETTING_DEFAULTS };
  for (const row of rows) map[row.key] = row.value;
  return map;
});

async function getSetting<K extends SettingKey>(key: K): Promise<(typeof SETTING_DEFAULTS)[K]> {
  const settings = await getSettings();
  return (settings[key] ?? SETTING_DEFAULTS[key]) as (typeof SETTING_DEFAULTS)[K];
}

export async function getNumberSetting(key: SettingKey): Promise<number> {
  const value = await getSetting(key);
  return typeof value === "number" ? value : Number(value);
}

export async function getBooleanSetting(key: SettingKey): Promise<boolean> {
  const value = (await getSetting(key)) as unknown;
  return value === true || value === "true";
}

export async function getNumberArraySetting(
  key: "notifications.leadDays" | "notifications.overdueDays",
): Promise<number[]> {
  const value = await getSetting(key);
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => (typeof entry === "number" ? entry : Number(entry)))
    .filter((entry) => Number.isInteger(entry) && entry >= 0)
    .sort((a, b) => a - b);
}
