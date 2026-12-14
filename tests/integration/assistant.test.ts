import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/ai/openai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/ai/openai")>();
  return { ...actual, requestOpenAITools: vi.fn() };
});

import { prisma } from "@/lib/db";
import { requestOpenAITools, type OpenAIToolResult } from "@/server/ai/openai";
import { confirmAssistantAction, runAssistant } from "@/server/ai/assistant";
import { matchHelp } from "@/server/ai/assistant-help";
import { runLocalAgentFallback } from "@/server/ai/local-agent";
import { resetDb, seedBase, type BaseFixture } from "../helpers/fixtures";

const mockedRequest = vi.mocked(requestOpenAITools);
let fixture: BaseFixture;

function proposalResult(): OpenAIToolResult {
  return {
    text: "I can add that supply.",
    refusal: false,
    calls: [{
      callId: "call-supply",
      name: "create_supply_item",
      arguments: JSON.stringify({ name: "Paper cups", description: "Disposable cups for customer use" }),
    }],
  };
}

async function propose(user = fixture.users.admin.auth) {
  mockedRequest.mockResolvedValueOnce(proposalResult());
  return runAssistant(user, fixture.companyId, [
    { role: "user", content: "Add paper cups with a description." },
  ]);
}

beforeEach(async () => {
  await resetDb();
  fixture = await seedBase();
  mockedRequest.mockReset();
});

describe("assistant actions", () => {
  it("proposes a change without running it until the user confirms", async () => {
    const reply = await propose();

    expect(reply.pendingAction?.summary).toContain("Paper cups");
    expect(reply.pendingAction?.pendingLabel).toBe("Adding supply…");
    expect(reply.links).toContainEqual({ title: "Open store supplies", href: "/supplies" });
    expect(await prisma.supplyItem.count()).toBe(0);

    const confirmed = await confirmAssistantAction(
      fixture.users.admin.auth,
      fixture.companyId,
      reply.pendingAction?.token,
    );

    expect(confirmed.summary).toContain("Paper cups");
    expect(confirmed.href).toBe("/supplies");
    const item = await prisma.supplyItem.findFirst({ where: { companyId: fixture.companyId } });
    expect(item).toMatchObject({ name: "Paper cups", description: "Disposable cups for customer use" });
  });

  it("rejects a tampered token and a token replayed after it ran", async () => {
    const reply = await propose();
    const token = reply.pendingAction!.token;

    await expect(
      confirmAssistantAction(fixture.users.admin.auth, fixture.companyId, `${token.slice(0, -1)}x`),
    ).rejects.toMatchObject({ status: 400, code: "invalid_action" });

    await confirmAssistantAction(fixture.users.admin.auth, fixture.companyId, token);
    await expect(
      confirmAssistantAction(fixture.users.admin.auth, fixture.companyId, token),
    ).rejects.toMatchObject({ status: 409, code: "action_already_completed" });
  });

  it("keeps a token bound to its user and current permissions", async () => {
    const finance = fixture.users.finance.auth;
    const reply = await propose(finance);

    await expect(
      confirmAssistantAction(fixture.users.admin.auth, fixture.companyId, reply.pendingAction!.token),
    ).rejects.toMatchObject({ status: 403, code: "invalid_action" });

    const trimmed = { ...finance, permissions: finance.permissions.filter((key) => key !== "supply.manage") };
    await expect(
      confirmAssistantAction(trimmed, fixture.companyId, reply.pendingAction!.token),
    ).rejects.toMatchObject({ status: 403, code: "forbidden" });
  });

  it("runs read tools and sends their results back to the model", async () => {
    mockedRequest
      .mockResolvedValueOnce({
        text: "",
        refusal: false,
        calls: [{ callId: "call-stores", name: "list_stores", arguments: "{}" }],
      })
      .mockResolvedValueOnce({ text: "You have two stores.", refusal: false, calls: [] });

    const reply = await runAssistant(fixture.users.admin.auth, fixture.companyId, [
      { role: "user", content: "How many stores do we have?" },
    ]);

    expect(reply.reply).toBe("You have two stores.");
    expect(reply.links).toContainEqual({ title: "Open stores", href: "/stores" });
    const secondInput = mockedRequest.mock.calls[1][0].input;
    const output = secondInput.find((item) => "type" in item && item.type === "function_call_output");
    expect(output && "output" in output ? output.output : "").toContain("Downtown");
  });

  it("batches multiple mutating actions into one confirmation", async () => {
    mockedRequest.mockResolvedValueOnce({
      text: "Ready to add both supplies.",
      refusal: false,
      calls: [
        { callId: "call-1", name: "create_supply_item", arguments: JSON.stringify({ name: "Napkins", description: "Paper napkins for customers" }) },
        { callId: "call-2", name: "create_supply_item", arguments: JSON.stringify({ name: "Straws", description: "Drinking straws for customers" }) },
      ],
    });

    const reply = await runAssistant(fixture.users.admin.auth, fixture.companyId, [
      { role: "user", content: "Add napkins and straws with descriptions" },
    ], { depth: "Deep" });

    expect(reply.pendingAction?.summary).toContain("1.");
    expect(reply.pendingAction?.summary).toContain("2.");
    expect(await prisma.supplyItem.count()).toBe(0);

    await confirmAssistantAction(fixture.users.admin.auth, fixture.companyId, reply.pendingAction?.token);
    expect(await prisma.supplyItem.count({ where: { companyId: fixture.companyId } })).toBe(2);
  });

  it("prevents concurrent replays of the same confirmation token", async () => {
    const reply = await propose();
    const token = reply.pendingAction!.token;
    const results = await Promise.allSettled([
      confirmAssistantAction(fixture.users.admin.auth, fixture.companyId, token),
      confirmAssistantAction(fixture.users.admin.auth, fixture.companyId, token),
    ]);

    expect(results.filter((entry) => entry.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((entry) => entry.status === "rejected")).toHaveLength(1);
    expect(await prisma.supplyItem.count({ where: { companyId: fixture.companyId } })).toBe(1);
  });

  it("answers live queries and prepares actions in local fallback mode without an API key", async () => {
    const storesReply = await runLocalAgentFallback(fixture.users.admin.auth, fixture.companyId, "Show stores");
    expect(storesReply.reply).toContain("Downtown");
    expect(storesReply.links).toContainEqual({ title: "Open stores", href: "/stores" });

    const createReply = await runLocalAgentFallback(
      fixture.users.admin.auth,
      fixture.companyId,
      "Add store Austin North in Austin, TX",
    );
    expect(createReply.pendingAction?.summary).toContain("Austin North");

    await confirmAssistantAction(fixture.users.admin.auth, fixture.companyId, createReply.pendingAction?.token);
    const created = await prisma.store.findFirst({ where: { companyId: fixture.companyId, name: "Austin North" } });
    expect(created).toMatchObject({ name: "Austin North", city: "Austin", state: "TX" });
  });

  it("falls back to approved help topics", () => {
    const help = matchHelp(fixture.users.admin.auth, "How do I place a supply order?");
    expect(help.reply).toContain("Store supplies");
    expect(help.links).toContainEqual({ title: "Place a supply order", href: "/supplies" });
  });
});
