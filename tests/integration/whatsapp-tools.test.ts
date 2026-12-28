import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { confirmAssistantAction } from "@/server/ai/assistant";
import { describeWhatsAppTools, invokeWhatsAppTool } from "@/server/integrations/whatsapp-tools";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";

let fixture: BaseFixture;
beforeEach(async () => {
  await resetDb();
  fixture = await seedBase();
});

describe("structured WhatsApp tools", () => {
  it("discovers only tools available to the current user and reads scoped data", async () => {
    const user = fixture.users.admin.auth;
    const catalog = describeWhatsAppTools(user, fixture.companyId);
    expect(catalog.tools.find((tool) => tool.name === "create_supply_item")).toMatchObject({
      mutates: true, requiresConfirmation: true,
    });
    const result = await invokeWhatsAppTool(user, fixture.companyId, "list_stores", {});
    expect(result).toHaveProperty("result");
    await expect(invokeWhatsAppTool(user, fixture.companyId, "unknown", {}))
      .rejects.toMatchObject({ status: 403 });
    await expect(invokeWhatsAppTool(user, fixture.companyId, "list_stores", { unexpected: true }))
      .rejects.toMatchObject({ status: 400 });
  });

  it("only proposes changes and accepts a confirmation once", async () => {
    const user = fixture.users.admin.auth;
    const proposal = await invokeWhatsAppTool(user, fixture.companyId, "create_supply_item", {
      name: "Paper cups", description: "Disposable cups",
    });
    expect(proposal).toHaveProperty("pendingAction.token");
    expect(await prisma.supplyItem.count()).toBe(0);
    if (!("pendingAction" in proposal) || !proposal.pendingAction) throw new Error("Missing proposal");
    await confirmAssistantAction(user, fixture.companyId, proposal.pendingAction.token);
    await expect(confirmAssistantAction(user, fixture.companyId, proposal.pendingAction.token))
      .rejects.toMatchObject({ status: 409 });
    expect(await prisma.supplyItem.count()).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: "ASSISTANT_ACTION_CLAIMED" } })).toBe(1);
  });

  it("rejects access outside the user's workspace and invalid arguments", async () => {
    const user = { ...fixture.users.storeManager.auth, companyIds: [], storeIds: [fixture.storeA.id] };
    await expect(invokeWhatsAppTool(user, "other-company", "list_stores", {}))
      .rejects.toMatchObject({ status: 403 });
    await expect(invokeWhatsAppTool(fixture.users.admin.auth, fixture.companyId, "create_supply_item", {
      name: 123, description: "cups",
    })).rejects.toMatchObject({ status: 400 });
  });

  it("rejects tool-specific oversized fields before issuing a proposal", async () => {
    const user = fixture.users.admin.auth;
    const tool = describeWhatsAppTools(user, fixture.companyId).tools.find((entry) => entry.name === "create_supply_item");
    expect(tool?.parameters).toMatchObject({ properties: { name: { maxLength: 120 }, description: { maxLength: 500 } } });
    await expect(invokeWhatsAppTool(user, fixture.companyId, "create_supply_item", {
      name: "x".repeat(121), description: "Paper cups",
    })).rejects.toMatchObject({ status: 400 });
    await expect(invokeWhatsAppTool(user, fixture.companyId, "create_supply_item", {
      name: "Paper cups", description: "x".repeat(501),
    })).rejects.toMatchObject({ status: 400 });
  });
});
