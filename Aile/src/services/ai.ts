// Client-side AI service for Module 2 (Mobile AI Integration).
//
// Security contract:
//   - This module holds NO API key. The Gemini API key lives exclusively in the
//     Supabase Edge Function (server-side function secret).
//   - Only the caller's Supabase access_token is forwarded in the Authorization
//     header. It is never logged or inspected beyond inclusion in the header.
//   - The function returns only { reply: string }; no AI internals are exposed.

import type { Session } from "@supabase/supabase-js";
import { AIError, AIErrorKind } from "../types";
import type { Message, AIResponse } from "../types";

/** The Edge Function endpoint. Built from VITE_SUPABASE_URL at build time. */
function edgeFunctionUrl(): string {
  const base = import.meta.env.VITE_SUPABASE_URL as string;
  return `${base}/functions/v1/ai-chat`;
}

/**
 * Send the conversation history to the ai-chat Edge Function and return
 * the assistant reply.
 *
 * @param messages - Full conversation history (at least one message).
 * @param session  - The authenticated Supabase session. The access_token is
 *                   placed in the Authorization header; it is never logged.
 * @returns The assistant's reply wrapped in AIResponse.
 * @throws AIError with an appropriate kind on any failure.
 */
export async function sendMessage(
  messages: Message[],
  session: Session
): Promise<AIResponse> {
  let response: Response;

  try {
    response = await fetch(edgeFunctionUrl(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ messages }),
    });
  } catch {
    // Network or DNS failure — the request never reached the server.
    throw new AIError(
      "Could not reach the AI service. Check your connection and try again.",
      AIErrorKind.NetworkError
    );
  }

  if (response.status === 401) {
    throw new AIError(
      "Your session has expired. Please log out and log back in.",
      AIErrorKind.SessionExpired
    );
  }

  if (response.status >= 500) {
    throw new AIError(
      "The AI service is unavailable. Please try again in a moment.",
      AIErrorKind.ServerError
    );
  }

  if (!response.ok) {
    throw new AIError(
      `Unexpected response from AI service (HTTP ${response.status}).`,
      AIErrorKind.Unexpected
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new AIError(
      "Received an unreadable response from the AI service.",
      AIErrorKind.Unexpected
    );
  }

  if (
    typeof data !== "object" ||
    data === null ||
    typeof (data as Record<string, unknown>).reply !== "string"
  ) {
    throw new AIError(
      "Received an unexpected response shape from the AI service.",
      AIErrorKind.Unexpected
    );
  }

  return { reply: (data as AIResponse).reply };
}
