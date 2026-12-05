// AIAssistant — Module 2 conversational AI chat page.
//
// Architecture:
//   - Reads the authenticated session from AuthProvider (no direct Supabase calls here).
//   - All AI communication goes through src/services/ai.ts → Supabase Edge Function.
//   - Tool loop: Gemini may request a task operation (functionCall). The PWA
//     validates arguments and executes through src/services/tasks.ts (the
//     user's own session — RLS keeps ownership enforcement), then sends the
//     result back so Gemini can formulate an honest answer. Gemini never
//     touches the database.
//   - delete_task is NEVER executed on arrival: a confirmation card is
//     rendered and softDeleteTask() runs only after explicit user consent.
//     Declining is reported back as { declined: true }.
//   - Duplicate-execution guard: every executed call is keyed (name + args)
//     in a Set; a repeat request gets an error result instead of a second
//     execution, and the input is disabled while a round-trip is in flight.
//     Delete keys are session-scoped (never delete the same task twice);
//     non-delete keys are scoped to a single user exchange, so a later,
//     deliberate repeat (creating a second task with the same title) works.
//   - Conversation state is in-memory only (React state); cleared on unmount.
//   - States: idle, loading (request in flight), error (message, re-enables input),
//     pending delete confirmation (input disabled until resolved).
//
// Markdown: assistant replies are rendered with react-markdown + remark-gfm
// (no raw HTML pass-through — no rehype-raw, no dangerouslySetInnerHTML).
// `__underline__` is pre-transformed to a private marker and rendered as
// <u> (see UNDERLINE_MARKERS below). User messages stay plain text.

import { useEffect, useRef, useState } from "react";
import React, { type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Components } from "react-markdown";
import { useAuth } from "../auth/AuthProvider";
import { sendMessage, executeTool, prepareDelete } from "../services/ai";
import { AIErrorKind } from "../types";
import type { Message, AIError, AIResponse, ChatTurn, AIFunctionCall } from "../types";
import styles from "./AIAssistant.module.css";

/** Maximum tool round-trips per user message before giving up gracefully. */
const MAX_TOOL_ROUNDS = 6;

// ── Underline pipeline ────────────────────────────────────────────────────────
// GFM maps `__text__` to <strong>. To support `__text__` as underline we
// rewrite it to a private marker BEFORE markdown parsing, then split the
// marker back out when rendering text nodes. Consequence (documented):
// `__x__` can never render as bold; use `**x**` for bold.
// Inside code spans and fenced blocks the markers are mapped back to `__`
// (see stripUnderlineMarkers), so dunder names like `__init__` render
// verbatim and never as underline.

const U_OPEN = "⟦u⟧";
const U_CLOSE = "⟦/u⟧";
const UNDERLINE_SOURCE = /__([^_\n]+?)__/g;
const UNDERLINE_MARKER = new RegExp(
  `${U_OPEN.replace(/[⟦/]/gu, "\\$&")}([\\s\\S]*?)${U_CLOSE.replace(/[⟦/]/gu, "\\$&")}`,
  "g"
);

function preprocessMarkdown(text: string): string {
  return text.replace(UNDERLINE_SOURCE, `${U_OPEN}$1${U_CLOSE}`);
}

function splitUnderline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (let m = UNDERLINE_MARKER.exec(text); m !== null; m = UNDERLINE_MARKER.exec(text)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(<u key={key++}>{m[1]}</u>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Rewrite string children, expanding underline markers into <u> elements. */
function withUnderline(children: ReactNode): ReactNode {
  return React.Children.toArray(children).flatMap((child) =>
    typeof child === "string" ? splitUnderline(child) : [child]
  );
}

/**
 * Inside code (inline and fenced) the pre-transform markers must NOT be
 * rendered: `__init__` inside a code span/block was rewritten to
 * ⟦u⟧init⟦/u⟧ by the pre-transform, so map the markers back to `__` there.
 * Dunder names in code therefore render verbatim, not as underline markup.
 */
function stripUnderlineMarkers(node: ReactNode): ReactNode {
  if (typeof node === "string") {
    return node.split(U_OPEN).join("__").split(U_CLOSE).join("__");
  }
  if (Array.isArray(node)) return node.map(stripUnderlineMarkers);
  return node;
}

const mdComponents: Components = {
  p: ({ children }) => <p className={styles.mdParagraph}>{withUnderline(children)}</p>,
  li: ({ children }) => <li className={styles.mdListItem}>{withUnderline(children)}</li>,
  strong: ({ children }) => <strong className={styles.mdStrong}>{withUnderline(children)}</strong>,
  em: ({ children }) => <em className={styles.mdEmphasis}>{withUnderline(children)}</em>,
  h1: ({ children }) => <h1 className={styles.mdHeading}>{withUnderline(children)}</h1>,
  h2: ({ children }) => <h2 className={styles.mdHeading}>{withUnderline(children)}</h2>,
  h3: ({ children }) => <h3 className={styles.mdHeading}>{withUnderline(children)}</h3>,
  h4: ({ children }) => <h4 className={styles.mdHeading}>{withUnderline(children)}</h4>,
  // `del` (~~strikethrough~~) and table cells can hold bare text nodes
  // too; expand markers there as well so they never leak as literal
  // ⟦u⟧ characters.
  del: ({ children }) => <del>{withUnderline(children)}</del>,
  td: ({ children }) => <td>{withUnderline(children)}</td>,
  th: ({ children }) => <th>{withUnderline(children)}</th>,
  // Marker-aware: code content renders verbatim, with the pre-transform
  // markers mapped back to plain `__` so `__init__` stays `__init__`.
  code: ({ children, className }) => (
    <code className={className}>{stripUnderlineMarkers(children)}</code>
  ),
  a: ({ children, href }) => (
    <a href={href} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  ),
};

/** Safe Markdown renderer for assistant messages (no raw HTML). */
function AssistantMarkdown({ text }: { text: string }) {
  return (
    <div className={styles.markdown}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>
        {preprocessMarkdown(text)}
      </ReactMarkdown>
    </div>
  );
}

// ── Page component ────────────────────────────────────────────────────────────

interface PendingDelete {
  taskId: string;
  title: string;
}

export function AIAssistant() {
  const { session } = useAuth();
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputValue, setInputValue] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Structured Gemini transcript (text, functionCall and functionResponse
  // parts). Persisted across sends; rebuilt from scratch only on reload.
  const turnsRef = useRef<ChatTurn[]>([]);

  // Duplicate-execution guard, two scopes:
  //   - delete keys (`delete_task:{task_id}`) are session-scoped: a delete
  //     must never repeat, even across exchanges.
  //   - non-delete keys are exchange-scoped (cleared at the start of every
  //     `handleSend`): within one user exchange a replayed identical call
  //     is still caught, but a later, deliberate repeat (e.g. creating two
  //     tasks with the same title) is allowed to run again.
  const executedDeletesRef = useRef<Set<string>>(new Set());
  const exchangeExecutedRef = useRef<Set<string>>(new Set());

  // Auto-scroll to the bottom when messages change or loading state changes.
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  const appendMessage = (m: Message) => {
    setMessages((prev) => [...prev, m]);
  };

  /** Handle AIError / unexpected failures uniformly. */
  const handleFailure = (err: unknown) => {
    const aiErr = err as AIError;
    if (aiErr && aiErr.kind === AIErrorKind.SessionExpired) {
      setErrorText("Your session has expired. Please log out and log back in.");
    } else {
      setErrorText((aiErr && aiErr.message) || "Something went wrong. Please try again.");
    }
    setLoading(false);
    textareaRef.current?.focus();
  };

  /**
   * Core agent loop. Sends the current transcript to the Edge Function and
   * processes the response:
   *   - functionCall (delete_task) → show the confirmation card and STOP
   *     (the loop resumes in confirm/cancelDelete when the user answers);
   *   - functionCall (other) → dedupe-check, execute client-side, push the
   *     functionResponse turn, and loop again for Gemini's follow-up;
   *   - reply → render and finish.
   * Resumable: always operates on turnsRef, so being re-entered after a
   * user confirmation continues the same exchange.
   */
  const runAgentLoop = async (): Promise<void> => {
    if (!session) return;

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      let result: AIResponse;
      try {
        result = await sendMessage(turnsRef.current, session);
      } catch (err) {
        handleFailure(err);
        return;
      }

      // ── Tool requested ──
      if (result.functionCall) {
        const { name, args } = result.functionCall as AIFunctionCall;

        // Preserve any interim text Gemini produced alongside the tool
        // request ("Let me check your tasks…"): it is pushed into the model
        // turn next to the functionCall AND shown to the user, instead of
        // being dropped.
        const interim = (result.reply ?? "").trim();
        const modelParts: ChatTurn["parts"] = [];
        if (interim.length > 0) modelParts.push({ text: interim });
        modelParts.push({ functionCall: { name, args } });
        turnsRef.current.push({ role: "model", parts: modelParts });
        if (interim.length > 0) {
          appendMessage({ role: "assistant", content: interim });
        }

        if (name === "delete_task") {
          // NEVER execute here. Prepare + ask the user.
          const target = await prepareDelete(args);
          if ("error" in target) {
            turnsRef.current.push({
              role: "user",
              parts: [
                {
                  functionResponse: {
                    name: "delete_task",
                    response: { ok: false, error: target.error },
                  },
                },
              ],
            });
            continue; // let Gemini respond to the failed request
          }
          appendMessage({
            role: "assistant",
            content: "",
            confirm: {
              taskId: target.taskId,
              title: target.title,
              state: "pending",
            },
          });
          setPendingDelete({ taskId: target.taskId, title: target.title });
          setLoading(false);
          return; // loop resumes on explicit user confirmation
        }

        // Duplicate-execution guard (exchange-scoped): the same call
        // (name + args) never runs twice within one user exchange.
        const dedupeKey = `${name}:${JSON.stringify(args)}`;
        let toolResult: Record<string, unknown>;
        if (exchangeExecutedRef.current.has(dedupeKey)) {
          toolResult = {
            ok: false,
            error: "This exact operation was already executed; it will not be repeated.",
          };
        } else {
          exchangeExecutedRef.current.add(dedupeKey);
          toolResult = await executeTool({ name, args });
        }

        turnsRef.current.push({
          role: "user",
          parts: [{ functionResponse: { name, response: toolResult } }],
        });
        continue;
      }

      // ── Plain reply: render and finish ──
      const reply = (result.reply ?? "").trim();
      turnsRef.current.push({ role: "model", parts: [{ text: reply }] });
      if (reply.length > 0) {
        appendMessage({ role: "assistant", content: reply });
      }
      setLoading(false);
      textareaRef.current?.focus();
      return;
    }

    // ── Round cap reached: repair the transcript and apologize honestly ──
    // Tail is `model functionCall, user functionResponse`. Pop BOTH — the
    // functionResponse AND the functionCall it answers — otherwise the
    // dangling functionCall makes Gemini reject every subsequent request.
    // Safety: only pop when the last two turns actually match that shape.
    const tail = turnsRef.current;
    const lastIsFnResponse =
      tail.length >= 1 &&
      tail[tail.length - 1].role === "user" &&
      tail[tail.length - 1].parts.some((p) => "functionResponse" in p);
    const prevHasFnCall =
      tail.length >= 2 &&
      tail[tail.length - 2].role === "model" &&
      tail[tail.length - 2].parts.some((p) => "functionCall" in p);
    if (lastIsFnResponse) {
      tail.pop();
      if (prevHasFnCall) tail.pop();
    }
    const fallback =
      "I wasn't able to finish that request — it needed too many steps. Please rephrase or try again.";
    turnsRef.current.push({ role: "model", parts: [{ text: fallback }] });
    appendMessage({ role: "assistant", content: fallback });
    setLoading(false);
    textareaRef.current?.focus();
  };

  const handleSend = async () => {
    const text = inputValue.trim();
    if (!text || loading || !session || pendingDelete) return;

    // New user exchange: non-delete dedupe keys are scoped to a single
    // exchange, so a deliberate repeat of the same operation in a later
    // message (e.g. "add another task called milk") is executed again.
    exchangeExecutedRef.current.clear();

    turnsRef.current.push({ role: "user", parts: [{ text }] });
    appendMessage({ role: "user", content: text });

    setInputValue("");
    setErrorText(null);
    setLoading(true);

    await runAgentLoop();
  };

  /** User confirmed the pending delete: execute and continue the loop. */
  const confirmDelete = async () => {
    if (!pendingDelete || !session || loading) return;
    const { taskId, title } = pendingDelete;
    setPendingDelete(null);

    // Resolve the pending confirmation card message.
    setMessages((prev) => {
      const idx = prev.findIndex((m) => m.confirm?.state === "pending");
      if (idx === -1) return prev;
      return prev.map((m, i) =>
        i === idx ? { ...m, confirm: { taskId, title, state: "confirmed" } } : m
      );
    });

    setErrorText(null);
    setLoading(true);

    // Session-scoped delete guard: this task_id can never be deleted twice.
    const dedupeKey = `delete_task:${JSON.stringify({ task_id: taskId })}`;
    let result: Record<string, unknown>;
    if (executedDeletesRef.current.has(dedupeKey)) {
      result = {
        ok: false,
        error: "This deletion was already executed; it will not be repeated.",
      };
    } else {
      executedDeletesRef.current.add(dedupeKey);
      result = await executeTool({
        name: "delete_task",
        args: { task_id: taskId, title },
      });
    }

    turnsRef.current.push({
      role: "user",
      parts: [{ functionResponse: { name: "delete_task", response: result } }],
    });

    await runAgentLoop();
  };

  /** User declined the pending delete: report honestly and continue. */
  const cancelDelete = async () => {
    if (!pendingDelete || !session || loading) return;
    const { taskId, title } = pendingDelete;
    setPendingDelete(null);

    setMessages((prev) => {
      const idx = prev.findIndex((m) => m.confirm?.state === "pending");
      if (idx === -1) return prev;
      return prev.map((m, i) =>
        i === idx ? { ...m, confirm: { taskId, title, state: "declined" } } : m
      );
    });

    setErrorText(null);
    setLoading(true);

    turnsRef.current.push({
      role: "user",
      parts: [
        {
          functionResponse: {
            name: "delete_task",
            response: {
              ok: false,
              declined: true,
              error: "The user declined the deletion. The task was NOT deleted.",
            },
          },
        },
      ],
    });

    await runAgentLoop();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Send on Enter (without Shift). Shift+Enter inserts a newline.
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const isDisabled = loading || !session || pendingDelete !== null;

  return (
    <div className={styles.chatWrapper}>
      {/* ── Message history ── */}
      <div className={styles.messageList} role="log" aria-live="polite" aria-label="Conversation">
        {messages.length === 0 && !loading && (
          <p className={styles.emptyHint}>
            Ask me anything — I'm here to help with your tasks and questions.
          </p>
        )}

        {messages.map((msg, i) => (
          <div
            key={i}
            className={`${styles.messageBubble} ${
              msg.role === "user" ? styles.bubbleUser : styles.bubbleAssistant
            }`}
          >
            {msg.role === "assistant" ? (
              msg.content.length > 0 && <AssistantMarkdown text={msg.content} />
            ) : (
              msg.content
            )}

            {/* Destructive-action confirmation card (delete_task) */}
            {msg.confirm && msg.confirm.state === "pending" && (
              <div className={styles.confirmCard}>
                <p className={styles.confirmText}>
                  Delete task <strong>“{msg.confirm.title}”</strong>? This removes it from your
                  list.
                </p>
                <div className={styles.confirmActions}>
                  <button
                    type="button"
                    className={styles.confirmDeleteButton}
                    onClick={() => void confirmDelete()}
                    disabled={loading}
                  >
                    Delete
                  </button>
                  <button
                    type="button"
                    className={styles.confirmCancelButton}
                    onClick={() => void cancelDelete()}
                    disabled={loading}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {msg.confirm && msg.confirm.state !== "pending" && (
              <p className={styles.confirmOutcome}>
                {msg.confirm.state === "confirmed"
                  ? `“${msg.confirm.title}” was deleted.`
                  : `Deletion of “${msg.confirm.title}” was cancelled.`}
              </p>
            )}
          </div>
        ))}

        {loading && (
          <div className={styles.typingIndicator} aria-label="AI is typing">
            <span className={styles.typingDot} />
            <span className={styles.typingDot} />
            <span className={styles.typingDot} />
          </div>
        )}

        {/* Invisible anchor for auto-scroll */}
        <div ref={bottomRef} />
      </div>

      {/* ── Error banner ── */}
      {errorText && (
        <p role="alert" className={styles.errorBanner}>
          {errorText}
        </p>
      )}

      {/* ── Input row ── */}
      <div className={styles.inputRow}>
        <textarea
          ref={textareaRef}
          className={styles.textInput}
          rows={1}
          placeholder="Type a message…"
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={isDisabled}
          aria-label="Message input"
        />
        <button
          className={styles.sendButton}
          onClick={() => void handleSend()}
          disabled={isDisabled || inputValue.trim().length === 0}
          aria-label="Send message"
        >
          Send
        </button>
      </div>
    </div>
  );
}
