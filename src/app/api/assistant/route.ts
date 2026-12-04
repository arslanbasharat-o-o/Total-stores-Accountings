import { NextResponse } from "next/server";
import { ApiError, requireApiUser, withApi, readJson } from "@/lib/api";
import { hasPermission } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { requestOpenAIStructured } from "@/server/ai/openai";

const topics = [
  { id: "orders", permission: PERMISSIONS.SUPPLY_ORDER, title: "Place a supply order", href: "/supplies", tags: ["order", "water", "cups", "supply", "supplies"], answer: "Open Store supplies and choose Place order. Pick your store, enter quantities beside the items you need, and choose Send order. You can check its status on the same page." },
  { id: "fulfill", permission: PERMISSIONS.SUPPLY_MANAGE, title: "Fulfill a supply order", href: "/supplies", tags: ["fulfill", "receive", "delivery", "catalog"], answer: "Open Store supplies to see incoming requests. Choose Fulfill once the store receives the order. Use Add supply to make a new item and unit available to stores." },
  { id: "forecast", permission: PERMISSIONS.SUPPLY_VIEW, title: "Read supply estimates", href: "/supplies", tags: ["forecast", "consumption", "usage", "prediction"], answer: "In Store supplies, use the state, store, and date controls to review quantities ordered. This estimates usage from order history. The 30 and 60 day estimates appear once the store has 30 calendar days of history." },
  { id: "payments", permission: PERMISSIONS.PAYMENT_CREATE, title: "Record a payment", href: "/payments", tags: ["payment", "paid", "landlord", "proof", "receipt"], answer: "In Payments, choose Record payment. Select existing bills or, if you can create expenses, choose New expense. Fill in the amount, date, and method and attach any proof. The store and landlord fields appear for users who can edit those details." },
  { id: "matches", permission: PERMISSIONS.RECONCILIATION_VIEW, title: "Review bank matches", href: "/reconciliation", tags: ["match", "reconcile", "statement", "bank"], answer: "Open Match payments and choose the bank account you want to review. Use Find matches if you have access to run it. Compare any suggested entries and check the dates and amounts before confirming." },
  { id: "stores", permission: PERMISSIONS.STORE_MANAGE, title: "Import store information", href: "/stores", tags: ["spreadsheet", "excel", "import", "missing", "store"], answer: "Open Stores and choose Upload sheet. Review the matched columns, then import. For stores missing an ID, open Filters and select Missing Store ID. Saved for review holds incomplete rows that could not be used yet." },
  { id: "accounts", permission: PERMISSIONS.USER_MANAGE, title: "Give a store a login", href: "/settings", tags: ["login", "users", "access", "account", "password"], answer: "Open Settings, then Users & access. Create a user with the Store Supplies User role and assign their store. Give them the temporary password privately." },
] as const;

const attempts = new Map<string, { count: number; expires: number }>();
function allowAssistantRequest(id: string) {
  const now = Date.now();
  for (const [key, value] of attempts) if (value.expires <= now) attempts.delete(key);
  const window = attempts.get(id) ?? { count: 0, expires: now + 60_000 };
  if (++window.count > 8) throw new ApiError(429, "Wait a minute before asking another question", "assistant_rate_limited");
  attempts.set(id, window);
}

export const POST = withApi(async (req) => {
  const user = await requireApiUser();
  const body = await readJson<{ question?: unknown }>(req);
  if (typeof body?.question !== "string" || !body.question.trim() || body.question.length > 500) throw new ApiError(400, "Enter a question of up to 500 characters", "invalid_question");
  allowAssistantRequest(user.id);
  const allowed = topics.filter((topic) => hasPermission(user, topic.permission));
  // Only approved workflow keywords go to the external classifier. User text and records stay on the server.
  const terms = new Set(body.question.toLowerCase().split(/[^a-z]+/).filter(Boolean));
  const candidates = allowed.map((topic) => ({
    topic, tags: topic.tags.filter((tag) => terms.has(tag)),
  })).filter(({ tags }) => tags.length).sort((a, b) => b.tags.length - a.tags.length);
  let selected = candidates[0]?.topic;
  if (candidates.length > 1) {
    const ids = candidates.map(({ topic }) => topic.id);
    const routed = await requestOpenAIStructured<{ topic: string }>({
      name: "workspace_help_topic",
      instructions: "Select the most relevant documented workflow from these approved workflow keyword matches. Return only its topic ID.",
      content: [{ type: "input_text", text: JSON.stringify(candidates.map(({ topic, tags }) => ({ id: topic.id, tags }))) }],
      schema: { type: "object", properties: { topic: { type: "string", enum: ids } }, required: ["topic"], additionalProperties: false },
      maxOutputTokens: 80,
      timeoutMs: 4_000,
    }).catch(() => null);
    selected = candidates.find(({ topic }) => topic.id === routed?.topic)?.topic ?? selected;
  }
  const links = allowed.slice(0, 6).map(({ title, href }) => ({ title, href }));
  return NextResponse.json({ data: selected
    ? { answer: selected.answer, links: [{ title: selected.title, href: selected.href }] }
    : { answer: "Choose a topic below or ask about a specific action, such as placing an order or recording a payment.", links },
  }, { headers: { "Cache-Control": "private, no-store" } });
});
