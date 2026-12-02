import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import {
  getConfiguredOpenAIApiKey,
  getConfiguredOpenAIModel,
  getOpenAIConfigStatus,
  removeOpenAIApiKey,
  removeOpenAIModel,
  saveOpenAIApiKey,
  saveOpenAIModel,
} from "@/server/ai/openai-config";
import { openAIIsConfigured } from "@/server/ai/openai";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";

const encryptionSecret = "c7".repeat(32);
const settingsKey = "sk-proj-test-key-stored-encrypted-only";
let fixture: BaseFixture;

beforeEach(async () => {
  await resetDb();
  fixture = await seedBase();
  vi.stubEnv("SETTINGS_ENCRYPTION_KEY", encryptionSecret);
  vi.stubEnv("OPENAI_API_KEY", "");
  vi.stubEnv("OPENAI_MODEL", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("OpenAI settings", () => {
  it("encrypts the saved key and makes it available to server-side AI calls", async () => {
    await saveOpenAIApiKey(settingsKey, fixture.users.admin.id);

    const row = await prisma.systemSetting.findUnique({ where: { key: "integration.openai.apiKey" } });
    expect(JSON.stringify(row?.value)).not.toContain(settingsKey);
    expect(await getConfiguredOpenAIApiKey()).toBe(settingsKey);
    expect(await openAIIsConfigured()).toBe(true);
    expect(await getOpenAIConfigStatus()).toEqual({
      configured: true,
      source: "settings",
      encryptionAvailable: true,
      needsReplacement: false,
    });
  });

  it("prefers an environment-managed key and can remove the saved key", async () => {
    await saveOpenAIApiKey(settingsKey, fixture.users.admin.id);
    const environmentKey = "sk-proj-server-managed-test-key";
    vi.stubEnv("OPENAI_API_KEY", environmentKey);

    expect(await getConfiguredOpenAIApiKey()).toBe(environmentKey);
    expect((await getOpenAIConfigStatus()).source).toBe("environment");

    vi.stubEnv("OPENAI_API_KEY", "");
    await removeOpenAIApiKey();
    expect(await getConfiguredOpenAIApiKey()).toBeNull();
    expect(await openAIIsConfigured()).toBe(false);
  });

  it("fails closed when the encryption key changes", async () => {
    await saveOpenAIApiKey(settingsKey, fixture.users.admin.id);
    vi.stubEnv("SETTINGS_ENCRYPTION_KEY", "d2".repeat(32));

    expect(await getOpenAIConfigStatus()).toMatchObject({
      configured: false,
      source: "settings",
      needsReplacement: true,
    });
    expect(await openAIIsConfigured()).toBe(false);
    await expect(getConfiguredOpenAIApiKey()).rejects.toThrow(/cannot be read/i);
  });

  it("persists and removes the chosen statement model", async () => {
    await saveOpenAIModel("gpt-6.2-astra", fixture.users.admin.id);
    expect(await getConfiguredOpenAIModel()).toBe("gpt-6.2-astra");

    const row = await prisma.systemSetting.findUnique({ where: { key: "integration.openai.model" } });
    expect(row?.value).toBe("gpt-6.2-astra");

    await removeOpenAIModel();
    expect(await getConfiguredOpenAIModel()).toBe("gpt-6.2-sol");
  });
});
