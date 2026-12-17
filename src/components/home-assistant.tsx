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
  MessageSquare,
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
    <span aria-hidden className={cn("flex h-3 items-end gap-0.5", className)}>
      {[1, 2, 3].map((i) => (
        <span
          key={i}
          className={cn(
            "w-0.5 rounded-full",
            i === 1 ? "h-1.5" : i === 2 ? "h-2.5" : "h-3",
            i <= level ? "bg-foreground" : "bg-border",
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
  "absolute bottom-full z-30 mb-2 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-float";

const TOOL_BTN =
  "grid h-8 w-8 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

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
            "fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 z-40 flex w-[calc(100vw-2rem)] max-w-sm flex-col rounded-xl border border-border bg-card p-4 text-card-foreground shadow-float sm:bottom-[calc(6rem+env(safe-area-inset-bottom))] sm:right-6",
            "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:duration-150",
          )}
        >
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2">
              <span className="grid h-7 w-7 place-items-center rounded-md bg-primary text-primary-foreground">
                <MessageSquare className="h-4 w-4" strokeWidth={1.5} />
              </span>
              <span className="text-sm font-medium text-foreground">Get help</span>
            </div>
            <div className="flex items-center gap-1.5">
              {sending && (
                <span className="text-xs text-muted-foreground" role="status">
                  Thinking…
                </span>
              )}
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
                <p className="text-ui leading-relaxed text-muted-foreground">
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
                        className="rounded-lg border border-border bg-muted/50 px-2.5 py-1.5 text-left text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                          className="flex items-center gap-1 rounded-md border border-border bg-card px-1.5 py-0.5 text-xs text-muted-foreground"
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
                        "max-w-[85%] whitespace-pre-wrap break-words rounded-xl px-3 py-2 text-ui leading-relaxed",
                        m.role === "user"
                          ? "rounded-br-sm bg-secondary text-secondary-foreground"
                          : m.stopped
                            ? "rounded-bl-sm border border-dashed border-border text-muted-foreground"
                            : "rounded-bl-sm bg-muted text-foreground",
                      )}
                    >
                      {m.text.split(/(@\w+)/g).map((part, i) =>
                        /^@\w+$/.test(part) ? (
                          <span
                            key={i}
                            className={cn(
                              "font-medium",
                              m.role === "user" ? "underline underline-offset-2" : "text-primary",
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
                  className="rounded-xl rounded-bl-sm bg-muted px-3 py-2 text-xs text-muted-foreground"
                  aria-label="Assistant is thinking"
                >
                  Working…
                </span>
              </div>
            )}

            {pending && (
              <div className="space-y-2.5 rounded-xl border border-border bg-muted/40 p-3">
                <div>
                  <p className="text-xs font-medium text-muted-foreground">Confirm this change</p>
                  <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground">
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
              "relative mt-3 rounded-xl border border-border bg-input shadow-neu-inset transition-colors",
              "focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20",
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
                        i === activeMention ? "bg-muted" : "hover:bg-muted/60",
                      )}
                    >
                      <span className="flex-1 truncate text-xs font-medium text-foreground">{m.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">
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
                      className="flex h-8 items-center gap-2 rounded-lg border border-border bg-card pl-1 pr-1 text-xs"
                    >
                      <span
                        className={cn(
                          "grid h-6 w-6 place-items-center rounded-md",
                          isImage(a.name)
                            ? "bg-primary/10 text-primary"
                            : "bg-muted text-muted-foreground",
                        )}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                      <span className="max-w-[120px] truncate font-medium text-foreground">{a.name}</span>
                      <span className="text-xs text-muted-foreground tabular-nums">{formatSize(a.size)}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${a.name}`}
                        onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== a.id))}
                        className="grid h-5 w-5 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
              placeholder="Ask a question or @mention a store or employee"
              aria-autocomplete="list"
              aria-controls={mentionOpen ? `${uid}-mentions` : undefined}
              onChange={(e) => {
                setText(e.target.value);
                setCaret(e.target.selectionStart);
                setMentionDismissed(false);
              }}
              onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
              onKeyDown={onKeyDown}
              className="block max-h-[120px] min-h-[44px] w-full resize-none bg-transparent px-3.5 pb-1 pt-3 text-sm leading-relaxed text-foreground outline-none placeholder:text-muted-foreground"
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
                  className={cn(TOOL_BTN, emoji.open && "bg-muted text-foreground")}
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
                        className="grid h-9 w-9 place-items-center rounded-lg text-lg transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                  className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <LevelBars level={currentDepth.level} />
                  {depth}
                  <ChevronDown className={cn("h-3 w-3 text-muted-foreground transition-transform", depthPop.open && "rotate-180")} />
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
                        className="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                      >
                        <LevelBars level={d.level} className="mt-1 shrink-0" />
                        <span className="flex-1">
                          <span className="block text-xs font-medium text-foreground">{d.value}</span>
                          <span className="block text-xs leading-snug text-muted-foreground">{d.description}</span>
                        </span>
                        {d.value === depth && <Check className="mt-0.5 h-3.5 w-3.5 text-primary" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <span
                className={cn(
                  "ml-auto mr-1.5 text-xs tabular-nums transition-colors",
                  nearLimit ? "text-warning" : "text-muted-foreground",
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
                  "relative grid h-8 w-8 place-items-center overflow-hidden transition-[transform,border-radius,background-color,color] duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card",
                  sending ? "rounded-lg" : "rounded-full",
                  sending
                    ? "bg-secondary text-secondary-foreground"
                    : canSend
                      ? "bg-secondary text-secondary-foreground hover:opacity-90"
                      : "cursor-not-allowed bg-muted text-muted-foreground",
                )}
              >
                {sending && (
                  <span
                    aria-hidden
                    className="absolute inset-0 rounded-[inherit] border-2 border-transparent border-t-current/70 motion-safe:animate-spin"
                  />
                )}
                {sending ? (
                  <Square className="h-3 w-3 fill-current" />
                ) : (
                  <ArrowUp className="h-4 w-4" strokeWidth={2} />
                )}
              </button>
            </div>
          </div>

          <p className="mt-2 text-center text-xs text-muted-foreground">
            <kbd className="font-sans font-medium text-foreground">Enter</kbd> to send ·{" "}
            <kbd className="font-sans font-medium text-foreground">Shift + Enter</kbd> for a new line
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
        className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] right-4 z-40 inline-flex h-10 items-center gap-2 rounded-full border border-border bg-secondary px-3.5 text-sm font-medium text-secondary-foreground shadow-float transition-[transform,background-color,opacity] duration-150 hover:opacity-95 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:bottom-[calc(1.5rem+env(safe-area-inset-bottom))] sm:right-6 sm:h-11 sm:px-4"
      >
        {open ? (
          <>
            <X className="h-4 w-4" strokeWidth={1.75} />
            <span>Close</span>
          </>
        ) : (
          <>
            <MessageSquare className="h-4 w-4" strokeWidth={1.5} />
            <span>Get help</span>
          </>
        )}
      </button>
    </>
  );
}

export default HomeAssistant;
