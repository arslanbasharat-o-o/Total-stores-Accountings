"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowUp,
  AtSign,
  Check,
  ChevronDown,
  FileText,
  Image as ImageIcon,
  Paperclip,
  RotateCcw,
  Smile,
  Square,
  X,
} from "lucide-react";
import { useApp } from "@/components/providers";
import { hasPermission } from "@/lib/auth/access";
import { PERMISSIONS } from "@/lib/constants";
import { api, formatApiError } from "@/lib/client";
import { cn } from "@/lib/utils";
import { Alert, Button } from "@/components/ui";
import { toast } from "@/components/ui/sonner";

export type ChatDepth = "Swift" | "Balanced" | "Deep";

export interface ChatAttachment {
  id: string;
  name: string;
  size: number;
  preview?: string;
}

export interface ChatMention {
  name: string;
  handle: string;
  kind: "Store" | "Employee" | "Vendor" | "Team";
}

type HelpLink = { title: string; href: string };

type PendingAction = {
  token: string;
  summary: string;
  pendingLabel: string;
  href?: string;
};

type Reply = {
  reply: string;
  links: HelpLink[];
  pendingAction?: PendingAction;
  fallback?: boolean;
};

type ConfirmedAction = {
  summary: string;
  href?: string;
  linkTitle?: string;
};

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  attachments?: ChatAttachment[];
  links?: HelpLink[];
  stopped?: boolean;
}

const MAX_LENGTH = 2000;

const DEPTHS: { value: ChatDepth; description: string; level: 1 | 2 | 3 }[] = [
  { value: "Swift", description: "Fastest replies for quick tasks", level: 1 },
  { value: "Balanced", description: "Great quality at good speed", level: 2 },
  { value: "Deep", description: "Thinks longer on hard problems", level: 3 },
];

const EMOJIS = ["👍", "🎉", "🙏", "🔥", "✨", "👀", "🚀", "💡"];

const STARTER_PROMPTS: { prompt: string; permission?: string }[] = [
  { prompt: "Show overdue expenses", permission: PERMISSIONS.PAYABLE_VIEW },
  { prompt: "Show open supply orders", permission: PERMISSIONS.SUPPLY_VIEW },
  { prompt: "How do I place a supply order?", permission: PERMISSIONS.SUPPLY_ORDER },
  { prompt: "Find bank matches", permission: PERMISSIONS.RECONCILIATION_RUN },
];

function LevelBars({ level, className }: { level: 1 | 2 | 3; className?: string }) {
  return (
    <span aria-hidden className={cn("flex h-3 items-end gap-[2px]", className)}>
      {[1, 2, 3].map((i) => (
        <span
          key={i}
          className={cn(
            "w-[3px] rounded-full",
            i === 1 ? "h-1.5" : i === 2 ? "h-2.5" : "h-3",
            i <= level ? "bg-zinc-800 dark:bg-zinc-100" : "bg-zinc-300 dark:bg-zinc-600",
          )}
        />
      ))}
    </span>
  );
}

const formatSize = (b: number) =>
  b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / (1024 * 1024)).toFixed(1)} MB`;

const isImage = (n: string) => /\.(png|jpe?g|gif|webp|svg|avif|heic)$/i.test(n);
const isTextLike = (file: File) =>
  file.type.startsWith("text/") || /\.(csv|txt|json|md|tsv|log)$/i.test(file.name);

let idCounter = 0;
const nid = (p: string) => `${p}-${Date.now().toString(36)}-${idCounter++}`;

function usePopover() {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return { open, setOpen, ref };
}

const POPOVER =
  "absolute bottom-full z-30 mb-2 rounded-xl border border-zinc-200 bg-white p-1 shadow-lg shadow-zinc-200/50 dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-black/40";

const TOOL_BTN =
  "grid h-8 w-8 place-items-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/60 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200";

function EntryLinks({ links }: { links: HelpLink[] }) {
  if (links.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
      {links.map((link) => (
        <Link
          key={`${link.href}:${link.title}`}
          href={link.href}
          className="text-xs font-medium text-primary underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {link.title}
        </Link>
      ))}
    </div>
  );
}

export function HomeAssistant({ onOpenChange }: { onOpenChange?: (open: boolean) => void }) {
  const { companyId, user, notifyDataChanged } = useApp();
  const [open, setOpen] = React.useState(false);
  const [messages, setMessages] = React.useState<ChatMessage[]>([]);
  const [attachments, setAttachments] = React.useState<ChatAttachment[]>([]);
  const [mentions, setMentions] = React.useState<ChatMention[]>([]);
  const [text, setText] = React.useState("");
  const [caret, setCaret] = React.useState(0);
  const [depth, setDepth] = React.useState<ChatDepth>("Balanced");
  const [sending, setSending] = React.useState(false);
  const [confirming, setConfirming] = React.useState(false);
  const [pending, setPending] = React.useState<PendingAction | null>(null);
  const [error, setError] = React.useState("");
  const [confirmError, setConfirmError] = React.useState("");
  const [mentionIndex, setMentionIndex] = React.useState(0);
  const [mentionDismissed, setMentionDismissed] = React.useState(false);

  const launcherRef = React.useRef<HTMLButtonElement>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const threadRef = React.useRef<HTMLDivElement>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const emoji = usePopover();
  const depthPop = usePopover();
  const uid = React.useId();

  React.useEffect(() => {
    onOpenChange?.(open);
  }, [onOpenChange, open]);

  React.useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setMessages([]);
    setAttachments([]);
    setPending(null);
    setError("");
    setConfirmError("");
    setSending(false);
  }, [companyId]);

  React.useEffect(() => {
    if (!open || !companyId) return;
    let active = true;
    api
      .get<{ mentions: ChatMention[] }>(`/api/assistant/context?companyId=${encodeURIComponent(companyId)}`)
      .then((res) => {
        if (active) setMentions(res.mentions ?? []);
      })
      .catch(() => {
        if (active) setMentions([]);
      });
    return () => {
      active = false;
    };
  }, [open, companyId]);

  React.useEffect(() => () => abortRef.current?.abort(), []);

  React.useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [text, open]);

  React.useEffect(() => {
    const el = threadRef.current;
    if (!el) return;
    const reduced = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: el.scrollHeight, behavior: reduced ? "auto" : "smooth" });
  }, [messages, sending, pending]);

  React.useEffect(() => {
    if (!open) return;
    const raf = window.requestAnimationFrame(() => textareaRef.current?.focus());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !emoji.open && !depthPop.open) {
        setOpen(false);
        launcherRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, emoji.open, depthPop.open]);

  const before = text.slice(0, caret);
  const mentionMatch = /(^|\s)@(\w*)$/.exec(before);
  const mentionQuery = mentionMatch ? mentionMatch[2].toLowerCase() : null;
  const mentionOptions =
    mentionQuery !== null
      ? mentions.filter((m) => m.handle.startsWith(mentionQuery) || m.name.toLowerCase().includes(mentionQuery)).slice(0, 6)
      : [];
  const mentionOpen = mentionQuery !== null && !mentionDismissed && mentionOptions.length > 0;
  const activeMention = Math.min(mentionIndex, Math.max(0, mentionOptions.length - 1));

  const insertAt = (insert: string, replaceFrom = caret) => {
    const next = (text.slice(0, replaceFrom) + insert + text.slice(caret)).slice(0, MAX_LENGTH);
    const pos = Math.min(replaceFrom + insert.length, next.length);
    setText(next);
    setCaret(pos);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(pos, pos);
    });
  };

  const pickMention = (m: ChatMention) => {
    const start = caret - (mentionQuery?.length ?? 0) - 1;
    insertAt(`@${m.handle} `, start);
    setMentionIndex(0);
  };

  const resetChat = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setMessages([]);
    setAttachments([]);
    setPending(null);
    setError("");
    setConfirmError("");
    setSending(false);
    textareaRef.current?.focus();
  };

  const send = async (overrideText?: string) => {
    const body = (overrideText ?? text).trim();
    if (!companyId || (!body && !attachments.length) || sending) return;
    const messageText = body || `Attached ${attachments.map((a) => a.name).join(", ")}`;
    const sentAttachments = overrideText ? [] : attachments;
    const userMessage: ChatMessage = {
      id: nid("u"),
      role: "user",
      text: messageText,
      attachments: sentAttachments,
    };
    const nextMessages = [...messages, userMessage];
    const history = nextMessages
      .filter((m) => !m.stopped)
      .slice(-12)
      .map((m) => ({ role: m.role, content: m.text }));

    setMessages(nextMessages);
    if (!overrideText) {
      setText("");
      setCaret(0);
      setAttachments([]);
    }
    setError("");
    setSending(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId,
          messages: history,
          depth,
          attachments: sentAttachments.map(({ name, size, preview }) => ({ name, size, preview })),
        }),
        signal: controller.signal,
      });
      const json = (await response.json().catch(() => ({}))) as { data?: Reply; error?: { message?: string } };
      if (!response.ok) {
        throw new Error(json.error?.message || "Something went wrong");
      }
      const data = json.data as Reply;
      setMessages((prev) => [
        ...prev,
        { id: nid("a"), role: "assistant", text: data.reply, links: data.links },
      ]);
      if (data.pendingAction) {
        setPending(data.pendingAction);
        setConfirmError("");
      } else {
        setPending(null);
        setConfirmError("");
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setMessages((prev) => (prev.at(-1)?.id === userMessage.id ? prev.slice(0, -1) : prev));
      if (!overrideText) {
        setText(messageText);
        setAttachments(sentAttachments);
      }
      setError(formatApiError(err));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setSending(false);
      }
    }
  };

  const stop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setSending(false);
    setMessages((prev) => [...prev, { id: nid("a"), role: "assistant", text: "Response stopped.", stopped: true }]);
    textareaRef.current?.focus();
  };

  const confirm = async () => {
    if (!companyId || !pending || confirming) return;
    setConfirming(true);
    setConfirmError("");
    try {
      const data = await api.post<ConfirmedAction>("/api/assistant/confirm", {
        companyId,
        token: pending.token,
      });
      setPending(null);
      setMessages((prev) => [
        ...prev,
        {
          id: nid("a"),
          role: "assistant",
          text: `Change saved. ${data.summary}`,
          links: data.href ? [{ title: data.linkTitle ?? "Open page", href: data.href }] : [],
        },
      ]);
      toast.success(data.summary);
      notifyDataChanged();
    } catch (err) {
      setConfirmError(formatApiError(err));
    } finally {
      setConfirming(false);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionOpen) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const d = e.key === "ArrowDown" ? 1 : -1;
        setMentionIndex((activeMention + d + mentionOptions.length) % mentionOptions.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        pickMention(mentionOptions[activeMention]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setMentionDismissed(true);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  const currentDepth = DEPTHS.find((d) => d.value === depth) ?? DEPTHS[1];
  const canSend = Boolean(companyId) && (text.trim().length > 0 || attachments.length > 0) && !sending;
  const nearLimit = text.length > MAX_LENGTH * 0.9;

  return (
    <>
      {open && (
        <section
          id={`${uid}-panel`}
          role="dialog"
          aria-modal="false"
          aria-label="Get help"
          className={cn(
            "fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 z-40 flex w-[calc(100vw-2rem)] max-w-sm flex-col rounded-3xl border border-zinc-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_12px_32px_-12px_rgba(0,0,0,0.12)] sm:bottom-[calc(6rem+env(safe-area-inset-bottom))] sm:right-6",
            "dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-black/40",
            "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:duration-150",
          )}
        >
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2">
              <span className="grid h-7 w-7 place-items-center rounded-lg bg-zinc-900 dark:bg-zinc-100">
                <span className="h-2.5 w-2.5 rounded-full border-2 border-white dark:border-zinc-900" />
              </span>
              <span className="text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">Get help</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="flex items-center gap-1.5 text-[11px] text-zinc-400 dark:text-zinc-500">
                <span className={cn("h-1.5 w-1.5 rounded-full", sending ? "motion-safe:animate-pulse bg-amber-400" : "bg-emerald-400")} />
                {sending ? "Thinking" : "Online"}
              </span>
              {(messages.length > 0 || pending) && (
                <button
                  type="button"
                  onClick={resetChat}
                  aria-label="Start a new chat"
                  className={TOOL_BTN}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  launcherRef.current?.focus();
                }}
                aria-label="Close Get help"
                className={TOOL_BTN}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div
            ref={threadRef}
            role="log"
            aria-live="polite"
            aria-label="Conversation"
            className="mt-3 h-[260px] max-h-[45vh] space-y-2 overflow-y-auto px-1 [scrollbar-width:thin]"
          >
            {messages.length === 0 ? (
              <div className="space-y-3 py-1">
                <p className="text-[13px] leading-relaxed text-zinc-600 dark:text-zinc-300">
                  Ask about rent, utilities, salaries, payments, stores, employees, or supplies. I can create or fix records after you confirm them.
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {STARTER_PROMPTS
                    .filter((item) => !item.permission || hasPermission(user, item.permission))
                    .slice(0, 3)
                    .map((item) => (
                      <button
                        key={item.prompt}
                        type="button"
                        disabled={!companyId || sending}
                        onClick={() => void send(item.prompt)}
                        className="rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-left text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/60 dark:border-zinc-700 dark:bg-zinc-800/60 dark:text-zinc-200 dark:hover:bg-zinc-800"
                      >
                        {item.prompt}
                      </button>
                    ))}
                </div>
              </div>
            ) : (
              messages.map((m) => (
                <div key={m.id} className={cn("flex flex-col", m.role === "user" ? "items-end" : "items-start")}>
                  {m.attachments && m.attachments.length > 0 && (
                    <div className="mb-1 flex flex-wrap justify-end gap-1">
                      {m.attachments.map((a) => (
                        <span
                          key={a.id}
                          className="flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-1.5 py-0.5 text-[11px] text-zinc-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400"
                        >
                          <FileText className="h-3 w-3" />
                          {a.name}
                        </span>
                      ))}
                    </div>
                  )}
                  {m.text && (
                    <div
                      className={cn(
                        "max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-[13px] leading-relaxed",
                        m.role === "user"
                          ? "rounded-br-md bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                          : m.stopped
                            ? "rounded-bl-md border border-dashed border-zinc-200 text-zinc-400 dark:border-zinc-700 dark:text-zinc-500"
                            : "rounded-bl-md bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200",
                      )}
                    >
                      {m.text.split(/(@\w+)/g).map((part, i) =>
                        /^@\w+$/.test(part) ? (
                          <span
                            key={i}
                            className={cn(
                              "font-medium",
                              m.role === "user" ? "text-sky-300 dark:text-sky-600" : "text-sky-600 dark:text-sky-400",
                            )}
                          >
                            {part}
                          </span>
                        ) : (
                          part
                        ),
                      )}
                      {m.links && m.links.length > 0 && <EntryLinks links={m.links} />}
                    </div>
                  )}
                </div>
              ))
            )}

            {sending && (
              <div className="flex items-start">
                <span
                  className="flex items-center gap-1 rounded-2xl rounded-bl-md bg-zinc-100 px-3 py-2.5 dark:bg-zinc-800"
                  aria-label="Assistant is thinking"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-zinc-400 motion-safe:animate-pulse dark:bg-zinc-500" />
                  <span className="h-1.5 w-1.5 rounded-full bg-zinc-400 motion-safe:animate-pulse [animation-delay:150ms] dark:bg-zinc-500" />
                  <span className="h-1.5 w-1.5 rounded-full bg-zinc-400 motion-safe:animate-pulse [animation-delay:300ms] dark:bg-zinc-500" />
                </span>
              </div>
            )}

            {pending && (
              <div className="space-y-2.5 rounded-2xl border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-700 dark:bg-zinc-800/70">
                <div>
                  <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">Confirm this change</p>
                  <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-zinc-900 dark:text-zinc-100">
                    {pending.summary}
                  </p>
                </div>
                {confirmError && <Alert tone="error">{confirmError}</Alert>}
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    loading={confirming}
                    loadingLabel={pending.pendingLabel}
                    disabled={!companyId}
                    onClick={() => {
                      void confirm();
                    }}
                  >
                    Confirm
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={confirming}
                    onClick={() => {
                      setPending(null);
                      setConfirmError("");
                    }}
                  >
                    Dismiss
                  </Button>
                </div>
              </div>
            )}

            {error && <Alert tone="error">{error}</Alert>}
          </div>

          <div
            className={cn(
              "relative mt-3 rounded-2xl border bg-zinc-50/70 transition-colors",
              "focus-within:border-zinc-300 focus-within:bg-white focus-within:ring-4 focus-within:ring-zinc-900/[0.04]",
              "dark:bg-zinc-800/40 dark:focus-within:border-zinc-600 dark:focus-within:bg-zinc-900 dark:focus-within:ring-white/[0.04]",
              "border-zinc-200 dark:border-zinc-700",
            )}
          >
            {mentionOpen && (
              <ul
                id={`${uid}-mentions`}
                role="listbox"
                aria-label="Mention a store or teammate"
                className={cn(POPOVER, "left-2 max-h-52 w-64 overflow-y-auto")}
              >
                {mentionOptions.map((m, i) => (
                  <li key={`${m.kind}-${m.handle}`} role="option" aria-selected={i === activeMention}>
                    <button
                      type="button"
                      tabIndex={-1}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => setMentionIndex(i)}
                      onClick={() => pickMention(m)}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors",
                        i === activeMention ? "bg-zinc-100 dark:bg-zinc-800" : "hover:bg-zinc-50 dark:hover:bg-zinc-800/60",
                      )}
                    >
                      <span className="flex-1 truncate text-xs font-medium text-zinc-800 dark:text-zinc-100">{m.name}</span>
                      <span className="shrink-0 text-[11px] text-zinc-400 dark:text-zinc-500">
                        {m.kind} · @{m.handle}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-1.5 px-2.5 pt-2.5">
                {attachments.map((a) => {
                  const Icon = isImage(a.name) ? ImageIcon : FileText;
                  return (
                    <span
                      key={a.id}
                      className="flex h-8 items-center gap-2 rounded-xl border border-zinc-200 bg-white pl-1 pr-1 text-xs dark:border-zinc-700 dark:bg-zinc-900"
                    >
                      <span
                        className={cn(
                          "grid h-6 w-6 place-items-center rounded-lg",
                          isImage(a.name)
                            ? "bg-primary/10 text-primary"
                            : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300",
                        )}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                      <span className="max-w-[120px] truncate font-medium text-zinc-700 dark:text-zinc-200">{a.name}</span>
                      <span className="text-[11px] text-zinc-400 dark:text-zinc-500">{formatSize(a.size)}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${a.name}`}
                        onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== a.id))}
                        className="grid h-5 w-5 place-items-center rounded-md text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/60 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}

            <label htmlFor={`${uid}-input`} className="sr-only">
              Message
            </label>
            <textarea
              ref={textareaRef}
              id={`${uid}-input`}
              rows={1}
              value={text}
              maxLength={MAX_LENGTH}
              placeholder="Ask anything, @mention a store or staff…"
              aria-autocomplete="list"
              aria-controls={mentionOpen ? `${uid}-mentions` : undefined}
              onChange={(e) => {
                setText(e.target.value);
                setCaret(e.target.selectionStart);
                setMentionDismissed(false);
              }}
              onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
              onKeyDown={onKeyDown}
              className="block max-h-[120px] min-h-[44px] w-full resize-none bg-transparent px-3.5 pb-1 pt-3 text-sm leading-relaxed text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-50 dark:placeholder:text-zinc-500"
            />

            <div className="flex items-center gap-0.5 px-1.5 pb-1.5">
              <button type="button" aria-label="Attach files" onClick={() => fileRef.current?.click()} className={TOOL_BTN}>
                <Paperclip className="h-4 w-4" />
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".csv,.txt,.tsv,.json,.md"
                multiple
                className="sr-only"
                tabIndex={-1}
                aria-hidden
                onChange={async (e) => {
                  const list = Array.from(e.target.files ?? []);
                  const readable = list.filter(isTextLike);
                  if (readable.length < list.length) {
                    setError("Attach text, CSV, TSV, or JSON files here. Upload PDF or Excel sheets from their page.");
                  }
                  if (readable.length) {
                    const loaded = await Promise.all(
                      readable.slice(0, 5).map(async (f) => ({
                        id: nid("att"),
                        name: f.name,
                        size: f.size,
                        preview: (await f.text().catch(() => "")).slice(0, 6000),
                      })),
                    );
                    setAttachments((prev) => [...prev, ...loaded].slice(0, 5));
                  }
                  e.target.value = "";
                  textareaRef.current?.focus();
                }}
              />

              <div ref={emoji.ref} className="relative">
                <button
                  type="button"
                  aria-label="Insert emoji"
                  aria-expanded={emoji.open}
                  onClick={() => emoji.setOpen((o) => !o)}
                  className={cn(TOOL_BTN, emoji.open && "bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200")}
                >
                  <Smile className="h-4 w-4" />
                </button>
                {emoji.open && (
                  <div className={cn(POPOVER, "left-0 grid w-[168px] grid-cols-4 gap-0.5")}>
                    {EMOJIS.map((em) => (
                      <button
                        key={em}
                        type="button"
                        aria-label={`Insert ${em}`}
                        onClick={() => {
                          insertAt(em);
                          emoji.setOpen(false);
                        }}
                        className="grid h-9 w-9 place-items-center rounded-lg text-lg transition-transform hover:scale-110 hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/60 dark:hover:bg-zinc-800"
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                aria-label="Mention someone or a store"
                onClick={() => {
                  const needsSpace = caret > 0 && !/\s/.test(text[caret - 1] ?? "");
                  insertAt(needsSpace ? " @" : "@");
                  setMentionDismissed(false);
                }}
                className={TOOL_BTN}
              >
                <AtSign className="h-4 w-4" />
              </button>

              <div ref={depthPop.ref} className="relative ml-0.5">
                <button
                  type="button"
                  aria-haspopup="listbox"
                  aria-expanded={depthPop.open}
                  aria-label={`Response depth: ${depth}`}
                  onClick={() => depthPop.setOpen((o) => !o)}
                  className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/60 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  <LevelBars level={currentDepth.level} />
                  {depth}
                  <ChevronDown className={cn("h-3 w-3 text-zinc-400 transition-transform", depthPop.open && "rotate-180")} />
                </button>
                {depthPop.open && (
                  <div role="listbox" aria-label="Choose response depth" className={cn(POPOVER, "-left-16 w-56")}>
                    {DEPTHS.map((d) => (
                      <button
                        key={d.value}
                        type="button"
                        role="option"
                        aria-selected={d.value === depth}
                        onClick={() => {
                          setDepth(d.value);
                          depthPop.setOpen(false);
                          textareaRef.current?.focus();
                        }}
                        className="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-zinc-100 focus-visible:bg-zinc-100 focus-visible:outline-none dark:hover:bg-zinc-800 dark:focus-visible:bg-zinc-800"
                      >
                        <LevelBars level={d.level} className="mt-1 shrink-0" />
                        <span className="flex-1">
                          <span className="block text-xs font-medium text-zinc-800 dark:text-zinc-100">{d.value}</span>
                          <span className="block text-[11px] leading-snug text-zinc-500 dark:text-zinc-400">{d.description}</span>
                        </span>
                        {d.value === depth && <Check className="mt-0.5 h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <span
                className={cn(
                  "ml-auto mr-1.5 text-[11px] tabular-nums transition-colors",
                  nearLimit ? "text-amber-500 dark:text-amber-400" : "text-zinc-400 dark:text-zinc-500",
                )}
                aria-label={`${text.length} of ${MAX_LENGTH} characters`}
              >
                {text.length}/{MAX_LENGTH}
              </span>

              <button
                type="button"
                onClick={sending ? stop : () => void send()}
                disabled={!sending && !canSend}
                aria-label={sending ? "Stop generating" : "Send message"}
                className={cn(
                  "relative grid h-8 w-8 place-items-center overflow-hidden transition-[transform,border-radius,background-color,color] duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/60 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-zinc-900",
                  sending ? "rounded-[10px]" : "rounded-full",
                  sending
                    ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                    : canSend
                      ? "bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
                      : "cursor-not-allowed bg-zinc-200 text-zinc-400 dark:bg-zinc-800 dark:text-zinc-500",
                )}
              >
                {sending && (
                  <span
                    aria-hidden
                    className="absolute inset-0 rounded-[inherit] border-2 border-transparent border-t-white/70 motion-safe:animate-spin dark:border-t-zinc-900/60"
                  />
                )}
                {sending ? (
                  <Square className="h-3 w-3 fill-current" />
                ) : (
                  <ArrowUp className="h-4 w-4" strokeWidth={2.5} />
                )}
              </button>
            </div>
          </div>

          <p className="mt-2 text-center text-[11px] text-zinc-400 dark:text-zinc-500">
            <kbd className="font-sans font-medium text-zinc-500 dark:text-zinc-400">Enter</kbd> to send ·{" "}
            <kbd className="font-sans font-medium text-zinc-500 dark:text-zinc-400">Shift + Enter</kbd> for a new line
          </p>
        </section>
      )}

      <button
        ref={launcherRef}
        type="button"
        aria-expanded={open}
        aria-controls={`${uid}-panel`}
        aria-label={open ? "Close Get help" : "Get help"}
        onClick={() => setOpen((prev) => !prev)}
        className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] right-4 z-40 inline-flex h-12 items-center gap-2.5 rounded-full border border-zinc-200/80 bg-zinc-900 px-4 text-sm font-medium text-white shadow-[0_6px_24px_-6px_rgba(0,0,0,0.35)] transition-[transform,background-color] duration-150 hover:bg-zinc-800 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 dark:border-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200 sm:bottom-[calc(1.5rem+env(safe-area-inset-bottom))] sm:right-6"
      >
        {open ? (
          <>
            <X className="h-4 w-4" strokeWidth={2} />
            <span>Close</span>
          </>
        ) : (
          <>
            <span className="grid h-6 w-6 place-items-center rounded-full bg-white/15 dark:bg-zinc-900/15">
              <span className="h-2.5 w-2.5 rounded-full border-2 border-current" />
            </span>
            <span>Get help</span>
          </>
        )}
      </button>
    </>
  );
}

export default HomeAssistant;
