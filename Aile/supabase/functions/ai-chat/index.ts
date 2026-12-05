// Supabase Edge Function: ai-chat
// Gemini proxy — the ONLY component that holds the Gemini API key.
//
// Security contract:
//   - GEMINI_API_KEY is read exclusively from Deno.env (function secret).
//     It is never hardcoded, never logged, never forwarded to the client.
//   - Every request must carry a valid Supabase JWT. Missing or invalid
//     tokens are rejected with 401 before any Gemini call is made.
//   - Tool/function calling protocol: Gemini may REQUEST a database
//     operation via a functionCall, but NEVER executes it. The PWA executes
//     tools client-side through the authenticated task services (RLS keeps
//     ownership enforcement) and sends the result back in a later request.
//     This function holds no service_role key and no direct DB access.
//   - Responses are either `{ reply: string }` (plain chat, unchanged) or
//     `{ reply?: string, functionCall: { name, args } }` (tool requested).
//     The raw Gemini response object is never forwarded to the client.
//
// Deno/Supabase Edge Functions runtime (no npm packages; built-in fetch only).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// ── CORS headers ──────────────────────────────────────────────────────────────
// Access-Control-Allow-Origin is set to '*' (wildcard).
//
// Security rationale: this endpoint is gated by JWT authentication (step 1
// below). An unauthenticated request is rejected with 401 before any data
// is accessed or any Gemini call is made, so allowing any origin to *attempt*
// a preflight or POST does not expand the attack surface. The JWT is the
// access control boundary, not the origin. This is the standard pattern for
// Supabase Edge Functions accessed from a PWA — see:
// https://supabase.com/docs/guides/functions/cors
//
// If the deployment ever needs to restrict to the specific Vercel origin
// (e.g. https://aile-psi.vercel.app), replace '*' with that value and update
// VITE_SUPABASE_FUNCTION_ORIGIN in the PWA env accordingly.
const CORS_HEADERS: HeadersInit = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// ── Gemini types ──────────────────────────────────────────────────────────────

interface GeminiTextPart {
  text: string;
}

interface GeminiFunctionCall {
  name: string;
  args?: Record<string, unknown>;
}

interface GeminiFunctionResponse {
  name: string;
  response: Record<string, unknown>;
}

/** A content part: text, a tool request, or a tool result. */
type GeminiPart =
  | GeminiTextPart
  | { functionCall: GeminiFunctionCall }
  | { functionResponse: GeminiFunctionResponse };

interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}

// NOTE: the Gemini REST API requires camelCase field names
// (systemInstruction, generationConfig, maxOutputTokens) — matching the
// desktop app's serde `rename_all = "camelCase"` serialization. Snake_case
// keys are silently treated as unknown fields and rejected with 400.
interface GeminiSchemaProperty {
  type: "STRING" | "NUMBER" | "INTEGER" | "BOOLEAN";
  description?: string;
  enum?: string[];
}

interface GeminiFunctionDeclaration {
  name: string;
  description: string;
  parameters?: {
    type: "OBJECT";
    properties: Record<string, GeminiSchemaProperty>;
    required?: string[];
  };
}

interface GeminiRequest {
  contents: GeminiContent[];
  systemInstruction: { parts: GeminiTextPart[] };
  tools?: [{ functionDeclarations: GeminiFunctionDeclaration[] }];
  generationConfig: { maxOutputTokens: number; temperature: number };
}

interface GeminiResponsePart {
  text?: string;
  functionCall?: GeminiFunctionCall;
}

interface GeminiCandidate {
  content?: { parts?: GeminiResponsePart[] };
  finishReason?: string;
}

interface GeminiResponse {
  candidates?: GeminiCandidate[];
}

// ── Tool declarations (executed CLIENT-SIDE by the PWA) ────────────────────────

const LIST_FILTERS = ["all", "pending", "completed", "overdue", "upcoming"];

const TOOL_DECLARATIONS: GeminiFunctionDeclaration[] = [
  {
    name: "list_tasks",
    description:
      "List the user's real tasks from their database. Use this whenever the user asks about their tasks, and before update_task or delete_task when the task id is unknown.",
    parameters: {
      type: "OBJECT",
      properties: {
        filter: {
          type: "STRING",
          enum: LIST_FILTERS,
          description:
            "all (default), pending (not done), completed (done), overdue (past deadline, not done), or upcoming (deadline today or later, not done).",
        },
      },
    },
  },
  {
    name: "create_task",
    description:
      "Create a new task in the user's task list. The title is required — if the user did not give one, ask them; never invent a title.",
    parameters: {
      type: "OBJECT",
      properties: {
        title: { type: "STRING", description: "Task title. Required." },
        description: { type: "STRING", description: "Optional details." },
        priority: {
          type: "STRING",
          enum: ["low", "medium", "high"],
          description: "Defaults to medium.",
        },
        status: {
          type: "STRING",
          enum: ["todo", "in_progress", "done"],
          description: "Defaults to todo.",
        },
        category: { type: "STRING", description: "Optional category name." },
        deadline: {
          type: "STRING",
          description: "Due date in YYYY-MM-DD format.",
        },
        estimated_duration: {
          type: "NUMBER",
          description: "Estimated duration in minutes (non-negative integer).",
        },
      },
      required: ["title"],
    },
  },
  {
    name: "update_task",
    description:
      "Update fields of an existing task owned by the user. Identify the task by task_id when known; otherwise pass search_title and this call resolves it. If several tasks match, the result will list them — ask the user which one they mean. Only include the fields the user asked to change. Pass an EMPTY string for description, category or deadline to CLEAR that field (remove it). Pass null for estimated_duration to clear it.",
    parameters: {
      type: "OBJECT",
      properties: {
        task_id: {
          type: "STRING",
          description: "UUID of the task, e.g. from a prior list_tasks call.",
        },
        search_title: {
          type: "STRING",
          description: "Task title (or partial title) to search for when the id is unknown.",
        },
        title: { type: "STRING" },
        description: { type: "STRING" },
        priority: { type: "STRING", enum: ["low", "medium", "high"] },
        status: { type: "STRING", enum: ["todo", "in_progress", "done"] },
        category: { type: "STRING" },
        deadline: { type: "STRING", description: "YYYY-MM-DD." },
        estimated_duration: { type: "NUMBER", description: "Minutes, non-negative integer." },
      },
    },
  },
  {
    name: "delete_task",
    description:
      "Soft-delete a task. Requires task_id (obtain it from list_tasks first if unknown). The app will show the user a confirmation card and only delete after they explicitly confirm; if they decline, the tool result will say so.",
    parameters: {
      type: "OBJECT",
      properties: {
        task_id: { type: "STRING", description: "UUID of the task to delete. Required." },
        title: { type: "STRING", description: "Task title, used for the confirmation card." },
      },
      required: ["task_id"],
    },
  },
];

function systemInstructionText(): string {
  const today = new Date().toISOString().slice(0, 10);
  return [
    "You are a helpful AI assistant for Aile Mobile, a task management and productivity app.",
    "You can manage the user's tasks ONLY through the provided tools, which the app executes on the user's behalf:",
    "- list_tasks: read the user's real tasks (all/pending/completed/overdue/upcoming).",
    "- create_task: create a task. The title is required; if the user has not given one, ASK — never invent it.",
    "- update_task: change fields of a task. Identify it by task_id; if unknown, call list_tasks first. When several tasks share a name, ask the user which one they mean. To remove an optional field, pass an empty string for description/category/deadline (or null for estimated_duration).",
    "- delete_task: needs a task_id from list_tasks. The app asks the user for confirmation before deleting; report the outcome honestly.",
    "Never fabricate or guess task data: every statement about the user's tasks must be based on tool results. If a tool returns an error, tell the user plainly.",
    "For non-task questions, just answer normally, using Markdown (bold, italics, lists, code blocks) when it helps readability.",
    `Current date (UTC): ${today}.`,
  ].join("\n");
}

// ── Incoming request body ─────────────────────────────────────────────────────

interface IncomingMessage {
  role: string;
  content: string;
}

/** Structured turn as sent by the client (tool-aware multi-turn protocol). */
interface IncomingTurn {
  role: "user" | "model";
  parts: GeminiPart[];
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Validate and normalize the client-supplied `turns` array. Every part must
 * be exactly one of: { text }, { functionCall: { name, args } } or
 * { functionResponse: { name, response } }. Unknown shapes are rejected so
 * arbitrary Gemini payloads cannot be injected through this relay.
 */
function parseTurns(raw: unknown): IncomingTurn[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 200) return null;
  const out: IncomingTurn[] = [];
  for (const turn of raw) {
    if (!isPlainObject(turn)) return null;
    const role = turn.role;
    if (role !== "user" && role !== "model") return null;
    const parts = turn.parts;
    if (!Array.isArray(parts) || parts.length === 0) return null;
    const parsedParts: GeminiPart[] = [];
    for (const p of parts) {
      if (!isPlainObject(p)) return null;
      if (typeof p.text === "string" && p.text.length > 0) {
        parsedParts.push({ text: p.text.slice(0, 20_000) });
      } else if (
        isPlainObject(p.functionCall) &&
        typeof p.functionCall.name === "string" &&
        p.functionCall.name.length > 0 &&
        isPlainObject(p.functionCall.args)
      ) {
        parsedParts.push({
          functionCall: { name: p.functionCall.name, args: p.functionCall.args },
        });
      } else if (
        isPlainObject(p.functionResponse) &&
        typeof p.functionResponse.name === "string" &&
        isPlainObject(p.functionResponse.response)
      ) {
        parsedParts.push({
          functionResponse: {
            name: p.functionResponse.name,
            response: p.functionResponse.response,
          },
        });
      } else {
        return null;
      }
    }
    out.push({ role, parts: parsedParts });
  }
  return out;
}

function parseLegacyMessages(raw: unknown): IncomingMessage[] | null {
  if (
    !Array.isArray(raw) ||
    raw.length === 0 ||
    !raw.every(
      (m): m is IncomingMessage =>
        typeof m === "object" &&
        m !== null &&
        typeof (m as Record<string, unknown>).role === "string" &&
        typeof (m as Record<string, unknown>).content === "string"
    )
  ) {
    return null;
  }
  return raw;
}

// ── Handler ───────────────────────────────────────────────────────────────────

Deno.serve(async (req: Request): Promise<Response> => {
  // Handle CORS preflight.
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: CORS_HEADERS });
  }

  // Only accept POST.
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed." }), {
      status: 405,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  // ── 1. JWT verification ───────────────────────────────────────────────────
  // Extract the Bearer token from the Authorization header.
  const authHeader = req.headers.get("Authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  if (!match) {
    return new Response(JSON.stringify({ error: "Missing or malformed Authorization header." }), {
      status: 401,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }
  const userJwt = match[1];

  // Verify the JWT using the Supabase anon key + user JWT pattern.
  // createClient with the user's JWT causes getUser() to validate it
  // against the Supabase Auth service.
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: `Bearer ${userJwt}` } },
  });

  const { data: userData, error: authError } = await supabase.auth.getUser();
  if (authError || !userData.user) {
    return new Response(JSON.stringify({ error: "Unauthorized: invalid or expired session." }), {
      status: 401,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  // ── 2. Parse and validate request body ───────────────────────────────────
  let body: { messages?: unknown; turns?: unknown };
  try {
    body = await req.json() as { messages?: unknown; turns?: unknown };
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body." }), {
      status: 400,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  // Two accepted payload shapes (either satisfies the request):
  //   legacy: { messages: Array<{role: string, content: string}> }  (plain chat)
  //   tool:   { turns: Array<{role, parts: [text|functionCall|functionResponse]}> }
  // When both are present, `turns` wins (it carries the richer history).
  let turns: IncomingTurn[] | null = null;
  if (body.turns !== undefined) {
    turns = parseTurns(body.turns);
    if (turns === null) {
      return new Response(
        JSON.stringify({
          error:
            "turns must be a non-empty array of {role: 'user'|'model', parts: [{text}|{functionCall}|{functionResponse}]} (max 200 turns).",
        }),
        {
          status: 400,
          headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
        }
      );
    }
  }

  let messages: IncomingMessage[] | null = null;
  if (body.messages !== undefined) {
    messages = parseLegacyMessages(body.messages);
    if (messages === null) {
      return new Response(
        JSON.stringify({ error: "messages must be { messages: Array<{role: string, content: string}> } with at least one message." }),
        {
          status: 400,
          headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
        }
      );
    }
  }

  if (!turns && !messages) {
    return new Response(
      JSON.stringify({
        error:
          "Body must include either { messages: Array<{role, content}> } or { turns: Array<{role, parts}> } with at least one entry.",
      }),
      {
        status: 400,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      }
    );
  }

  // ── 3. Read secrets ───────────────────────────────────────────────────────
  // Sanitize the key: secrets pasted in a terminal can carry a trailing
  // CR/LF or surrounding whitespace. An invalid header value makes fetch()
  // throw a TypeError (transport-level), which previously surfaced as the
  // misleading "Failed to reach AI service" error even though the network
  // path was fine. Trim before use. Beyond trimming, no format assumptions
  // are made — Google's Gemini API is the authority on whether the
  // credential is valid, and its response is surfaced via the diagnostic
  // logging in the error paths below.
  const geminiApiKey = (Deno.env.get("GEMINI_API_KEY") ?? "").trim();
  if (!geminiApiKey) {
    return new Response(JSON.stringify({ error: "AI service is not configured." }), {
      status: 500,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }
  // Fall back to the confirmed model identifier if the secret is not set.
  const model = (Deno.env.get("GEMINI_MODEL") ?? "").trim() || "gemini-3.8-flash";

  // ── 4. Build Gemini request ───────────────────────────────────────────────
  // Tool-aware path: use the structured turns verbatim (already validated).
  // Legacy path: map 'assistant' → 'model' to match Gemini's vocabulary.
  let contents: GeminiContent[];
  if (turns) {
    contents = turns;
  } else {
    contents = (messages as IncomingMessage[]).map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));
  }

  const geminiBody: GeminiRequest = {
    contents,
    systemInstruction: {
      parts: [{ text: systemInstructionText() }],
    },
    tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
    generationConfig: {
      maxOutputTokens: 1024,
      temperature: 0.7,
    },
  };

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  // ── 5. Call Gemini API ────────────────────────────────────────────────────
  const requestStart = Date.now();
  let geminiRes: Response;
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 55_000);

    geminiRes = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": geminiApiKey,
      },
      body: JSON.stringify(geminiBody),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "AbortError";
    const elapsed = Date.now() - requestStart;
    // Diagnostic logging — error class and timing only. Never the key,
    // never the Authorization header, never user message content.
    console.error(
      `ai-chat: Gemini fetch failed after ${elapsed}ms — ` +
        (err instanceof Error
          ? `${err.name}: ${err.message}`
          : `unknown error: ${String(err)}`),
    );
    return new Response(
      JSON.stringify({
        error: isTimeout
          ? "Request to AI service timed out."
          : `Failed to reach AI service (${elapsed}ms).`,
      }),
      {
        status: 500,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      }
    );
  }

  if (!geminiRes.ok) {
    // Do not forward the raw Gemini error body (may contain request metadata).
    // Read it once for diagnostics, extract the safe status/message, then log.
    let providerDetail = "";
    try {
      const errText = await geminiRes.text();
      try {
        const errJson = JSON.parse(errText) as {
          error?: { status?: string; message?: string };
        };
        providerDetail = `${errJson.error?.status ?? ""}${
          errJson.error?.message ? `: ${errJson.error.message}` : ""
        }`;
      } catch {
        providerDetail = errText.slice(0, 200);
      }
    } catch {
      providerDetail = "unreadable error body";
    }
    // Gemini's own status/message text is safe (no credentials); log it for
    // diagnosis. The client receives only the HTTP status.
    console.error(
      `ai-chat: Gemini returned HTTP ${geminiRes.status} — ${providerDetail}`,
    );
    return new Response(
      JSON.stringify({
        error: `AI service returned an error (HTTP ${geminiRes.status}).`,
      }),
      {
        status: 500,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      }
    );
  }

  // ── 6. Extract reply / functionCall ───────────────────────────────────────
  let parsed: GeminiResponse;
  try {
    parsed = await geminiRes.json() as GeminiResponse;
  } catch {
    return new Response(JSON.stringify({ error: "Failed to parse AI service response." }), {
      status: 500,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const candidate = parsed.candidates?.[0];

  // Surface blocked responses clearly.
  if (candidate?.finishReason && candidate.finishReason !== "STOP" && candidate.finishReason !== "MAX_TOKENS") {
    return new Response(
      JSON.stringify({ error: "The response was blocked by safety filters." }),
      {
        status: 500,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      }
    );
  }

  const parts = candidate?.content?.parts ?? [];

  // Tool path: the first functionCall part (if any) is relayed to the
  // client, which validates arguments and executes through its own
  // authenticated services. Gemini never executes anything itself.
  const fnCall = parts.find(
    (p) => p.functionCall && typeof p.functionCall.name === "string",
  )?.functionCall;

  let replyText = "";
  for (const p of parts) {
    if (typeof p.text === "string" && p.text.trim().length > 0) {
      replyText = p.text.trim();
      break;
    }
  }

  if (fnCall) {
    console.log(
      `ai-chat: Gemini requested tool '${fnCall.name}' (model: ${model}, ${Date.now() - requestStart}ms).`,
    );
    return new Response(
      JSON.stringify({
        reply: replyText || undefined,
        functionCall: { name: fnCall.name, args: fnCall.args ?? {} },
      }),
      {
        status: 200,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      }
    );
  }

  if (!replyText) {
    console.error(
      `ai-chat: Gemini returned an empty response (finishReason: ${candidate?.finishReason ?? "none"}).`,
    );
    return new Response(JSON.stringify({ error: "AI service returned an empty response." }), {
      status: 500,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  // ── 7. Return safe reply only ─────────────────────────────────────────────
  console.log(
    `ai-chat: Gemini OK (model: ${model}, HTTP ${geminiRes.status}, ${Date.now() - requestStart}ms).`,
  );
  return new Response(JSON.stringify({ reply: replyText }), {
    status: 200,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
});
