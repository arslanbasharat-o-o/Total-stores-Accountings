import { PERMISSIONS } from "@/lib/constants";
import { hasPermission, type AuthUser } from "@/lib/auth/access";

export interface HelpTopic {
  id: string;
  permission: string;
  title: string;
  href: string;
  tags: string[];
  answer: string;
}

export const HELP_TOPICS: HelpTopic[] = [
  {
    id: "orders",
    permission: PERMISSIONS.SUPPLY_ORDER,
    title: "Place a supply order",
    href: "/supplies",
    tags: ["order", "water", "cups", "supply", "supplies"],
    answer: "Open Store supplies and choose Place order. Pick your store, enter quantities beside the items you need, and choose Send order. You can check its status on the same page.",
  },
  {
    id: "fulfill",
    permission: PERMISSIONS.SUPPLY_MANAGE,
    title: "Fulfill a supply order",
    href: "/supplies",
    tags: ["fulfill", "receive", "delivery", "catalog"],
    answer: "Open Store supplies to see incoming requests. Choose Fulfill once the store receives the order. Use Add supply to make a new item and unit available to stores.",
  },
  {
    id: "forecast",
    permission: PERMISSIONS.SUPPLY_VIEW,
    title: "Read supply estimates",
    href: "/supplies",
    tags: ["forecast", "consumption", "usage", "prediction"],
    answer: "In Store supplies, use the state, store, and date controls to review quantities ordered. The 30 and 60 day estimates appear once the store has 30 calendar days of history.",
  },
  {
    id: "payments",
    permission: PERMISSIONS.PAYMENT_CREATE,
    title: "Record a payment",
    href: "/payments",
    tags: ["payment", "paid", "landlord", "proof", "receipt"],
    answer: "In Payments, choose Record payment. Select existing bills or, if you can create expenses, choose New expense. Fill in the amount, date, and method and attach any proof. The store and landlord fields appear for users who can edit those details.",
  },
  {
    id: "matches",
    permission: PERMISSIONS.RECONCILIATION_VIEW,
    title: "Review bank matches",
    href: "/reconciliation",
    tags: ["match", "reconcile", "statement", "bank"],
    answer: "Open Match payments and choose the bank account you want to review. Use Find matches if you have access to run it. Compare any suggested entries and check the dates and amounts before confirming.",
  },
  {
    id: "stores",
    permission: PERMISSIONS.STORE_MANAGE,
    title: "Import store information",
    href: "/stores",
    tags: ["spreadsheet", "excel", "import", "missing", "store"],
    answer: "Open Stores and choose Upload sheet. Review the matched columns, then import. For stores missing an ID, open Filters and select Missing Store ID. Saved for review holds incomplete rows that could not be used yet.",
  },
  {
    id: "accounts",
    permission: PERMISSIONS.USER_MANAGE,
    title: "Give a store a login",
    href: "/settings",
    tags: ["login", "users", "access", "account", "password"],
    answer: "Open Settings, then Users & access. Create a user with the Store supply user role and assign their store. Give them the temporary password privately.",
  },
];

export function matchHelp(user: AuthUser, question: string) {
  const allowed = HELP_TOPICS.filter((topic) => hasPermission(user, topic.permission));
  const terms = new Set(question.toLowerCase().split(/[^a-z]+/).filter(Boolean));
  const matches = allowed
    .map((topic) => ({ topic, score: topic.tags.filter((tag) => terms.has(tag)).length }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score);
  const links = allowed.slice(0, 6).map(({ title, href }) => ({ title, href }));
  if (matches[0]) {
    return {
      reply: matches[0].topic.answer,
      links: [{ title: matches[0].topic.title, href: matches[0].topic.href }],
    };
  }
  return {
    reply: "Choose a topic below or ask about a specific action, such as placing an order or recording a payment.",
    links,
  };
}
