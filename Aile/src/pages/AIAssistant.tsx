// AIAssistant — Module 2 conversational AI chat page.
//
// Architecture:
//   - Reads the authenticated session from AuthProvider (no direct Supabase calls here).
//   - All AI communication goes through src/services/ai.ts → Supabase Edge Function.
//   - Conversation state is in-memory only (React useState); cleared on unmount.
//   - Three states: idle, loading (request in flight), error (shows message, re-enables input).

import { useEffect, useRef, useState } from "react";
import { useAuth } from "../auth/AuthProvider";
import { sendMessage } from "../services/ai";
import { AIErrorKind } from "../types";
import type { Message, AIError } from "../types";
import styles from "./AIAssistant.module.css";

export function AIAssistant() {
  const { session } = useAuth();
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputValue, setInputValue] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-scroll to the bottom when messages change or loading state changes.
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  const handleSend = async () => {
    const text = inputValue.trim();
    if (!text || loading || !session) return;

    const userMessage: Message = { role: "user", content: text };
    const updatedMessages: Message[] = [...messages, userMessage];

    setMessages(updatedMessages);
    setInputValue("");
    setErrorText(null);
    setLoading(true);

    try {
      const result = await sendMessage(updatedMessages, session);
      setMessages((prev) => [...prev, { role: "assistant", content: result.reply }]);
    } catch (err) {
      const aiErr = err as AIError;
      if (aiErr.kind === AIErrorKind.SessionExpired) {
        setErrorText("Your session has expired. Please log out and log back in.");
      } else {
        setErrorText(aiErr.message ?? "Something went wrong. Please try again.");
      }
    } finally {
      setLoading(false);
      // Return focus to the input after the response arrives.
      textareaRef.current?.focus();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Send on Enter (without Shift). Shift+Enter inserts a newline.
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const isDisabled = loading || !session;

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
            {msg.content}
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
