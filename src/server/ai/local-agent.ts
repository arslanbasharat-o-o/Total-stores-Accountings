import { hasPermission, type AuthUser } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { currentPeriod } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import { buildPendingAction, linksFor, type AssistantReply } from "@/server/ai/assistant";
import { matchHelp } from "@/server/ai/assistant-help";
import { getAssistantTool, toolsForUser, type AssistantTool } from "@/server/ai/assistant-tools";

function findAllowedTool(user: AuthUser, name: string): AssistantTool | undefined {
  const tool = getAssistantTool(name);
  if (!tool) return undefined;
  return !tool.permission || hasPermission(user, tool.permission) ? tool : undefined;
}

function summarizeList<T>(items: T[], format: (item: T) => string, empty: string, limit = 5): string {
  if (items.length === 0) return empty;
  const shown = items.slice(0, limit).map(format);
  const more = items.length > limit ? ` (+${items.length - limit} more)` : "";
  return `${shown.join("; ")}${more}.`;
}

export async function runLocalAgentFallback(
  user: AuthUser,
  companyId: string,
  question: string,
): Promise<AssistantReply & { fallback: true }> {
  const text = question.trim();
  const lower = text.toLowerCase();
  const ctx = { user, companyId };

  // 1. Action intents (always routed through signed confirmation tokens)
  if (/\b(find|run)\s+(bank\s+)?match(es)?\b|\brun reconciliation\b/.test(lower)) {
    const tool = findAllowedTool(user, "run_reconciliation");
    if (tool) {
      return {
        reply: "Ready to run automatic bank matching across unconfirmed payments and bank entries.",
        links: linksFor(["/reconciliation"]),
        pendingAction: buildPendingAction(user, companyId, [{ tool, args: {} }]),
        fallback: true,
      };
    }
  }

  if (/\b(generate|create)\s+(monthly\s+|all\s+)?regular\s+bills\b|\bgenerate\s+bills\b/.test(lower)) {
    const tool = findAllowedTool(user, "generate_recurring_bills");
    if (tool) {
      const period = currentPeriod();
      return {
        reply: `Ready to generate regular bills for ${period.month}/${period.year}.`,
        links: linksFor(["/recurring"]),
        pendingAction: buildPendingAction(user, companyId, [{ tool, args: { year: period.year, month: period.month } }]),
        fallback: true,
      };
    }
  }

  const addStoreMatch = /^(?:add|create|new)\s+(?:a\s+)?store(?:\s+called|\s+named)?\s+(.+)$/i.exec(text);
  if (addStoreMatch) {
    const tool = findAllowedTool(user, "create_store");
    if (tool) {
      const raw = addStoreMatch[1].trim().replace(/[.!?]+$/, "");
      const locMatch = /^(.+?)\s+in\s+([^,]+),\s*([a-z]{2})$/i.exec(raw);
      const args = locMatch
        ? { name: locMatch[1].trim(), city: locMatch[2].trim(), state: locMatch[3].toUpperCase() }
        : { name: raw };
      return {
        reply: "I prepared the new store. Confirm below to create it.",
        links: linksFor(["/stores"]),
        pendingAction: buildPendingAction(user, companyId, [{ tool, args }]),
        fallback: true,
      };
    }
  }

  const addSupplyMatch = /^(?:add|create|new)\s+(?:a\s+)?supply(?:\s+item)?\s+(.+?)\s*(?:\(([^)]+)\)|\bby\s+(?:the\s+)?([a-z0-9 ]+))$/i.exec(text);
  if (addSupplyMatch) {
    const tool = findAllowedTool(user, "create_supply_item");
    if (tool) {
      const name = addSupplyMatch[1].trim();
      const unit = (addSupplyMatch[2] || addSupplyMatch[3] || "unit").trim();
      return {
        reply: "I prepared the new supply item. Confirm below to add it to the catalog.",
        links: linksFor(["/supplies"]),
        pendingAction: buildPendingAction(user, companyId, [{ tool, args: { name, unit } }]),
        fallback: true,
      };
    }
  }

  if (/\b(clear|mark)\s+(all\s+)?notifications?\s*(as\s+)?read\b/.test(lower)) {
    const listTool = findAllowedTool(user, "list_notifications");
    const markTool = findAllowedTool(user, "mark_notification_read");
    if (listTool && markTool) {
      const result = await listTool.run(ctx, {}) as { items?: { id: string; readAt: string | null }[] };
      const unread = (result.items ?? []).filter((item) => !item.readAt).slice(0, 20);
      if (unread.length === 0) {
        return {
          reply: "All notifications are already read.",
          links: linksFor(["/reconciliation"]),
          fallback: true,
        };
      }
      return {
        reply: `Ready to mark ${unread.length} unread ${unread.length === 1 ? "notification" : "notifications"} as read.`,
        links: linksFor(["/reconciliation"]),
        pendingAction: buildPendingAction(
          user,
          companyId,
          unread.map((item) => ({ tool: markTool, args: { notificationId: item.id } })),
        ),
        fallback: true,
      };
    }
  }

  // 2. Live read queries using real tools (unless clearly asking "how do I...")
  const isHowTo = /^\s*(how\s+do\s+i|how\s+to|where\s+do\s+i|what\s+is)\b/i.test(lower);
  if (!isHowTo) {
    if (/\boverdue\b|\bpast\s+due\b/.test(lower)) {
      const tool = findAllowedTool(user, "list_bills");
      if (tool) {
        const rows = await tool.run(ctx, { overdueOnly: true }) as {
          store: string;
          description: string;
          remainingCents: number;
          dueDate: string;
        }[];
        const total = rows.reduce((sum, r) => sum + r.remainingCents, 0);
        return {
          reply: rows.length === 0
            ? "There are no overdue bills right now."
            : `${rows.length} overdue ${rows.length === 1 ? "bill" : "bills"} totaling ${formatCents(total)}: ${summarizeList(rows, (r) => `${r.store} — ${r.description} (${formatCents(r.remainingCents)}, due ${r.dueDate})`, "")}`,
          links: linksFor(["/payables"]),
          fallback: true,
        };
      }
    }

    if (/\bmissing\s+amount\b|\bawaiting\s+amount\b|\bopen\s+amount\b/.test(lower)) {
      const tool = findAllowedTool(user, "list_bills");
      if (tool) {
        const rows = await tool.run(ctx, { status: "AWAITING_AMOUNT" }) as {
          store: string;
          description: string;
          dueDate: string;
        }[];
        return {
          reply: rows.length === 0
            ? "No bills are missing an amount."
            : `${rows.length} ${rows.length === 1 ? "bill is" : "bills are"} missing an amount: ${summarizeList(rows, (r) => `${r.store} — ${r.description} (due ${r.dueDate})`, "")}`,
          links: linksFor(["/payables"]),
          fallback: true,
        };
      }
    }

    if (/\b(show|list|what|check|open|unpaid)\b.*\bbills?\b|\bpayables?\b/.test(lower)) {
      const tool = findAllowedTool(user, "list_bills");
      if (tool) {
        const rows = await tool.run(ctx, { unpaidOnly: true }) as {
          store: string;
          description: string;
          remainingCents: number;
        }[];
        const total = rows.reduce((sum, r) => sum + r.remainingCents, 0);
        return {
          reply: rows.length === 0
            ? "There are no unpaid bills in the workspace."
            : `${rows.length} unpaid ${rows.length === 1 ? "bill" : "bills"} (${formatCents(total)} remaining): ${summarizeList(rows, (r) => `${r.store} — ${r.description} (${formatCents(r.remainingCents)})`, "")}`,
          links: linksFor(["/payables"]),
          fallback: true,
        };
      }
    }

    if (/\b(supply|supplies|orders?)\b/.test(lower)) {
      const tool = findAllowedTool(user, "list_supplies");
      if (tool) {
        const data = await tool.run(ctx, {}) as {
          items: { name: string; description: string }[];
          orders: { store: string; status: string; lines: { name: string; description: string }[] }[];
        };
        const openOrders = data.orders.filter((o) => o.status === "SUBMITTED");
        return {
          reply: openOrders.length === 0
            ? `No open supply orders right now (${data.items.length} ${data.items.length === 1 ? "item" : "items"} in catalog).`
            : `${openOrders.length} open supply ${openOrders.length === 1 ? "order" : "orders"}: ${summarizeList(openOrders, (o) => `${o.store} (${o.lines.map((line) => `${line.name}${line.description ? ` — ${line.description}` : ""}`).join(", ")})`, "")}`,
          links: linksFor(["/supplies"]),
          fallback: true,
        };
      }
    }

    if (/\bstores?\b/.test(lower)) {
      const tool = findAllowedTool(user, "list_stores");
      if (tool) {
        const rows = await tool.run(ctx, {}) as { name: string; storeNumber: string | null; state: string | null; status: string }[];
        const missingId = /\bmissing\b/.test(lower) ? rows.filter((r) => !r.storeNumber) : rows;
        return {
          reply: missingId.length === 0
            ? (/\bmissing\b/.test(lower) ? "Every store has a Store ID." : "No stores found yet.")
            : `${missingId.length} ${missingId.length === 1 ? "store" : "stores"}: ${summarizeList(missingId, (r) => `${r.name}${r.state ? ` (${r.state})` : ""}`, "")}`,
          links: linksFor(["/stores"]),
          fallback: true,
        };
      }
    }

    if (/\bemployees?\b|\bstaff\b/.test(lower)) {
      const tool = findAllowedTool(user, "list_employees");
      if (tool) {
        const rows = await tool.run(ctx, {}) as { name: string; store: string | null; status: string }[];
        return {
          reply: `${rows.length} ${rows.length === 1 ? "employee" : "employees"}: ${summarizeList(rows, (r) => `${r.name}${r.store ? ` (${r.store})` : ""}`, "No employees found yet.")}`,
          links: linksFor(["/employees"]),
          fallback: true,
        };
      }
    }

    if (/\bpayments?\b/.test(lower)) {
      const tool = findAllowedTool(user, "list_payments");
      if (tool) {
        const rows = await tool.run(ctx, {}) as { reference: string; amountCents: number; method: string; state: string }[];
        return {
          reply: rows.length === 0
            ? "No payments recorded yet."
            : `${rows.length} recent ${rows.length === 1 ? "payment" : "payments"}: ${summarizeList(rows, (r) => `${r.reference} (${formatCents(r.amountCents)}, ${r.state.toLowerCase()})`, "")}`,
          links: linksFor(["/payments"]),
          fallback: true,
        };
      }
    }

    if (/\breconcil|\bmatch(es|ing)?\b|\bunmatched\b|\bexceptions?\b/.test(lower)) {
      const tool = findAllowedTool(user, "get_reconciliation");
      if (tool) {
        const overview = await tool.run(ctx, {}) as {
          suggestedMatches: unknown[];
          unmatchedBankEntries: { description: string; remainingCents: number }[];
          exceptions: { title: string }[];
        };
        return {
          reply: `${overview.suggestedMatches.length} suggested ${overview.suggestedMatches.length === 1 ? "match" : "matches"}, ${overview.unmatchedBankEntries.length} unmatched bank ${overview.unmatchedBankEntries.length === 1 ? "entry" : "entries"}, and ${overview.exceptions.length} open ${overview.exceptions.length === 1 ? "item" : "items"} to review.`,
          links: linksFor(["/reconciliation"]),
          fallback: true,
        };
      }
    }

    if (/\bsalaries\b|\bpayroll\b/.test(lower)) {
      const tool = findAllowedTool(user, "list_salaries");
      if (tool) {
        const rows = await tool.run(ctx, {}) as { employee: string; store: string; netSalaryCents: number; status: string }[];
        return {
          reply: rows.length === 0
            ? "No salary records found for this filter."
            : `${rows.length} salary ${rows.length === 1 ? "record" : "records"}: ${summarizeList(rows, (r) => `${r.employee} (${formatCents(r.netSalaryCents)})`, "")}`,
          links: linksFor(["/salaries"]),
          fallback: true,
        };
      }
    }

    if (/\bregular\s+bills?\b|\brecurring\b/.test(lower)) {
      const tool = findAllowedTool(user, "list_recurring");
      if (tool) {
        const rows = await tool.run(ctx, {}) as { name: string; store: string; active: boolean }[];
        return {
          reply: rows.length === 0
            ? "No regular bills set up yet."
            : `${rows.length} regular ${rows.length === 1 ? "bill" : "bills"}: ${summarizeList(rows, (r) => `${r.name} (${r.store})`, "")}`,
          links: linksFor(["/recurring"]),
          fallback: true,
        };
      }
    }

    if (/\bbank\s+accounts?\b|\bstatements?\b/.test(lower)) {
      const tool = findAllowedTool(user, "list_bank_accounts");
      if (tool) {
        const rows = await tool.run(ctx, {}) as { nickname: string; institution: string; last4: string }[];
        return {
          reply: rows.length === 0
            ? "No bank accounts added yet."
            : `${rows.length} bank ${rows.length === 1 ? "account" : "accounts"}: ${summarizeList(rows, (r) => `${r.nickname} ••••${r.last4}`, "")}`,
          links: linksFor(["/bank-statements"]),
          fallback: true,
        };
      }
    }

    if (/\bdashboard\b|\bsummary\b|\boverview\b|\btotals?\b/.test(lower)) {
      const tool = findAllowedTool(user, "get_dashboard");
      if (tool) {
        const data = await tool.run(ctx, {}) as {
          metrics: {
            totalPayablesCents: number;
            totalPaidCents: number;
            confirmedPaymentsCents: number;
            outstandingCents: number;
            overdueCount: number;
          };
        };
        const m = data.metrics;
        return {
          reply: `This period: ${formatCents(m.totalPayablesCents)} in bills, ${formatCents(m.totalPaidCents)} paid, ${formatCents(m.confirmedPaymentsCents)} confirmed in bank, ${formatCents(m.outstandingCents)} remaining (${m.overdueCount} overdue).`,
          links: linksFor(["/dashboard", "/payables"]),
          fallback: true,
        };
      }
    }
  }

  // 3. Help topics or honest AI setup guidance
  const help = matchHelp(user, text);
  if (help.links.length === 1 && !help.reply.startsWith("Choose a topic below")) {
    return { ...help, fallback: true };
  }

  const availableCount = toolsForUser(user).filter((t) => t.mutates).length;
  return {
    reply: availableCount > 0
      ? `I can check live bills, stores, payments, supplies, salaries, and matches, or prepare actions like "add store Austin South in TX", "add supply Paper cups (case)", "find matches", or "generate regular bills".`
      : "I can check live bills, stores, payments, supplies, and matches for your workspace.",
    links: help.links.slice(0, 4),
    fallback: true,
  };
}
