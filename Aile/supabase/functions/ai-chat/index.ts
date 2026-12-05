// Supabase Edge Function: ai-chat
// Gemini proxy — the ONLY component that holds the Gemini API key.
//
// Security contract:
//   - GEMINI_API_KEY is read exclusively from Deno.env (function secret).
//     It is never hardcoded, never logged, never forwarded to the client.
//   - Every request must carry a valid Supabase JWT. Missing or invalid
//     tokens are rejected with 401 before any Gemini call is made.
//   - Only { reply: string } is returned on success. The raw Gemini response
//     object is never forwarded to the client.
//
// Deno/Supabase Edge Functions runtime (no npm packages; built-in fetch only).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// ── CORS headers ──────────────────────────────────────────────────────────────
// Allow requests from the PWA origin. The Supabase Edge Functions runtime adds
// no CORS headers by default, so we must set them on every response.
const CORS_HEADERS: HeadersInit = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// ── Gemini types ──────────────────────────────────────────────────────────────

interface GeminiPart {
  text: string;
}

interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}

interface GeminiRequest {
  contents: GeminiContent[];
  system_instruction: { parts: GeminiPart[] };
  generation_config: { maxOutputTokens: number; temperature: number };
}

interface GeminiResponsePart {
  text?: string;
}

interface GeminiCandidate {
  content?: { parts?: GeminiResponsePart[] };
  finishReason?: string;
}

interface GeminiResponse {
  candidates?: GeminiCandidate[];
}

// ── Incoming request body ─────────────────────────────────────────────────────

interface IncomingMessage {
  role: string;
  content: string;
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
  let body: { messages?: unknown };
  try {
    body = await req.json() as { messages?: unknown };
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body." }), {
      status: 400,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  if (
    !Array.isArray(body.messages) ||
    body.messages.length === 0 ||
    !body.messages.every(
      (m): m is IncomingMessage =>
        typeof m === "object" &&
        m !== null &&
        typeof (m as Record<string, unknown>).role === "string" &&
        typeof (m as Record<string, unknown>).content === "string"
    )
  ) {
    return new Response(
      JSON.stringify({ error: "Body must be { messages: Array<{role: string, content: string}> } with at least one message." }),
      {
        status: 400,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      }
    );
  }

  const messages: IncomingMessage[] = body.messages;

  // ── 3. Read secrets ───────────────────────────────────────────────────────
  const geminiApiKey = Deno.env.get("GEMINI_API_KEY");
  if (!geminiApiKey) {
    return new Response(JSON.stringify({ error: "AI service is not configured." }), {
      status: 500,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }
  // Fall back to the confirmed model identifier if the secret is not set.
  const model = Deno.env.get("GEMINI_MODEL") ?? "gemini-3.8-flash";

  // ── 4. Build Gemini request ───────────────────────────────────────────────
  // Map 'assistant' → 'model' to match Gemini's role vocabulary.
  const contents: GeminiContent[] = messages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));

  const geminiBody: GeminiRequest = {
    contents,
    system_instruction: {
      parts: [
        {
          text: "You are a helpful AI assistant for Aile Mobile, a task management and productivity app. Help the user with their questions and tasks in a clear, concise, and friendly manner.",
        },
      ],
    },
    generation_config: {
      maxOutputTokens: 1024,
      temperature: 0.7,
    },
  };

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  // ── 5. Call Gemini API ────────────────────────────────────────────────────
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
    return new Response(
      JSON.stringify({ error: isTimeout ? "Request to AI service timed out." : "Failed to reach AI service." }),
      {
        status: 500,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      }
    );
  }

  if (!geminiRes.ok) {
    // Do not forward the raw Gemini error body (may contain request metadata).
    return new Response(
      JSON.stringify({ error: `AI service returned an error (HTTP ${geminiRes.status}).` }),
      {
        status: 500,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      }
    );
  }

  // ── 6. Extract reply ──────────────────────────────────────────────────────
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

  const reply = candidate?.content?.parts?.[0]?.text?.trim();
  if (!reply) {
    return new Response(JSON.stringify({ error: "AI service returned an empty response." }), {
      status: 500,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  // ── 7. Return safe reply only ─────────────────────────────────────────────
  return new Response(JSON.stringify({ reply }), {
    status: 200,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
});
