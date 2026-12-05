# Aile Mobile — Module 2: Mobile AI Integration

**Status:** IN PROGRESS — Milestones 1–4 implemented; Milestones 5–6 pending live deployment  
**Date:** December 5, 2026

---

## Overview

Module 2 integrates a Gemini-powered conversational AI assistant into Aile Mobile. The desktop AI Task Manager already has a working Gemini assistant; this module ports the concept to the mobile PWA, using a Supabase Edge Function as the secure server-side proxy so the API key never reaches the browser.

Plain conversational AI ships first. Structured task operations (create, update, schedule via AI) are explicitly deferred to a later milestone.

---

## Scope

### In scope
- Review the existing desktop Gemini implementation and extract reusable logic, API contracts, and model configuration.
- Supabase Edge Function as the Gemini proxy (`ai-chat`), API key held server-side only.
- Authentication gate: Edge Function rejects unauthenticated requests; only a valid Supabase session proceeds.
- Mobile-friendly conversational assistant UI with loading, error, and conversation states.
- Plain Gemini chat — the user asks questions, the assistant responds in natural language.
- End-to-end testing of auth paths, API failures, timeouts, response handling, security, and mobile layout.

### Out of scope (deferred)
- Structured task creation, updates, or AI-assisted scheduling via the assistant. These are planned for a later milestone after conversational AI is stable.
- Push notifications from the AI assistant.
- Persistent conversation history across sessions (initial implementation is in-memory per session).
- Fine-tuning or custom Gemini model configuration beyond what the desktop app already uses.
- Modifying the Windows desktop AI assistant in any way.

---

## Architecture

```
[ Aile Mobile PWA ]
       |
       | HTTPS POST /functions/v1/ai-chat
       | Authorization: Bearer <Supabase JWT>
       | Body: { messages: [...] }
       |
[ Supabase Edge Function: ai-chat ]
       |
       | Verifies JWT (rejects if invalid/missing)
       | Reads GEMINI_API_KEY from function secret
       | Calls Gemini generateContent endpoint
       | Returns: { reply: string }
       |
[ Google Gemini API ]
```

**Key boundary:** the Edge Function is the only component that holds the API key. The PWA sends only its Supabase session JWT and conversation messages. The function returns only safe text.

This mirrors the existing desktop architecture, where the Rust `commands::chat` function holds the key in the OS keyring and the frontend receives only a reply string.

### Reusable from the desktop app
- The `ai-chat` proxy pattern (trusted server process holds key, returns safe text only).
- The Gemini model/endpoint identifier (`GEMINI_MODEL` environment variable — confirm exact string from desktop `src-tauri/src/commands.rs` at implementation time).
- The plain-chat-first approach (structured task actions deferred — same decision as Phase 2).
- `src/ai/index.ts` parsing and validation logic — this is portable (no Tauri imports) and can inform the Edge Function's response handling.

### What is built new
- `supabase/functions/ai-chat/index.ts` — the Deno/TypeScript Edge Function.
- `src/pages/AIAssistant.tsx` and `src/pages/AIAssistant.module.css` — mobile AI chat UI.
- `src/services/ai.ts` — client-side service function that sends the JWT and messages, handles errors.

---

## Implementation Milestones

### Milestone 1 — Architecture review
- Read `src-tauri/src/commands.rs` (`chat` command) and `src/ai/index.ts` on the desktop to record:
  - The Gemini model identifier and endpoint URL in use.
  - The request shape (messages array structure, system prompt if any).
  - The response shape (text extraction path).
  - Any error types the desktop handles.
- Document findings; confirm reuse candidates before writing any code.

**Acceptance:** a written summary of the desktop AI contract (model, request shape, response shape, error types) recorded in this doc or a linked findings file.

### Milestone 2 — Supabase Edge Function (proxy)
- Create `supabase/functions/ai-chat/index.ts`.
- Extract and verify the caller's Supabase JWT using `createClient` (Supabase Deno client) or the JWT verification helper. Reject with 401 if missing or invalid.
- Read `GEMINI_API_KEY` and `GEMINI_MODEL` from Deno environment (function secrets — never hardcoded).
- Call the Gemini `generateContent` endpoint using the confirmed request shape from Milestone 1.
- Return `{ reply: string }` on success; structured error responses on failure.
- Deploy and confirm: `supabase functions deploy ai-chat`.

**Acceptance:**
- Unauthenticated call returns 401.
- Authenticated call with a valid JWT and a test message returns a Gemini reply.
- `GEMINI_API_KEY` does not appear anywhere in the function's HTTP response or headers.

### Milestone 3 — Client-side AI service
- Create `src/services/ai.ts` with a `sendMessage(messages, session)` function.
- Posts to the Edge Function URL with `Authorization: Bearer <access_token>`.
- Handles 401 (session expired), 500/timeout, and network errors with typed error responses.
- Does not hold or log the API key; does not inspect response internals beyond the `reply` field.

**Acceptance:** TypeScript compiles clean; service function is importable and handles the three error cases with distinct states.

### Milestone 4 — Mobile AI chat UI
- Create `src/pages/AIAssistant.tsx` and `src/pages/AIAssistant.module.css`.
- Conversational layout: message history (user + assistant turns), input field, send button.
- States: idle, loading (spinner/disabled input while request is in flight), error (displays message, allows retry), success (appends assistant reply).
- Conversation state is in-memory (React state); cleared on page navigation or session end.
- Mobile-first: no horizontal overflow, touch-friendly input, keyboard does not obscure the input field.
- Add the AI assistant to the existing app navigation (sidebar / bottom nav as appropriate to the current layout).

**Acceptance:**
- Renders correctly on a 375 px viewport.
- Loading state disables input and shows an indicator.
- Error state shows a user-readable message; input re-enables for retry.
- Conversation appends correctly across multiple turns.

### Milestone 5 — Integration test (end to end)
Test all paths in the running app against the live Edge Function:

| Test | Expected |
|------|----------|
| Send a message while authenticated | AI reply appears |
| Session expires mid-conversation | Error state shown; user directed to re-login |
| Edge Function returns a 500 | Error state shown; app does not crash |
| Network timeout | Error state shown; app does not crash |
| PWA bundle secret scan | Zero matches for the API key |
| 375 px mobile viewport | No horizontal overflow; input reachable above keyboard |
| Rapid message send (debounce / disable during load) | No duplicate requests |

**Acceptance:** all rows in the table above pass in a live browser session.

### Milestone 6 — Security review
- Confirm `GEMINI_API_KEY` is set only as a Supabase function secret (`supabase secrets set`), never committed to the repo or `.env` files.
- Run the bundle secret scan: `grep -r "GEMINI" dist/` → zero matches.
- Confirm the Edge Function rejects an expired JWT and a request with no Authorization header.
- Confirm the client service function does not log the API key or any part of the JWT.

**Acceptance:** all security checks pass and are recorded here.

### Future milestone — Structured task operations (deferred)
After conversational AI is stable, a later milestone will add:
- Intent parsing: detecting when the user asks to create, update, or schedule a task.
- Structured response format from the AI (JSON schema for task actions).
- UI confirmation step before any task mutation is applied.
- Integration with `src/services/tasks.ts`.

This milestone is **not part of Module 2**. It is recorded here so the architecture does not inadvertently block it.

---

## Dependencies and Prerequisites

| Dependency | Notes |
|------------|-------|
| Module 1 finalized | Supabase project, auth, schema, and service layer must be in place |
| `GEMINI_API_KEY` | Owner's existing key; set via `supabase secrets set` only |
| Gemini model identifier | Confirmed from desktop `src-tauri/src/commands.rs` before implementation |
| Supabase CLI | For `supabase functions deploy` and `supabase secrets set` |
| Node 18+ / nvm | Frontend build; use `nvm use 24.19.0` in Kiro shell |
| Deno (Supabase Edge Functions runtime) | Managed by Supabase; no local install required for deploy |

No new paid services. The Gemini API key is already in use on the desktop. Supabase Edge Functions are within the Free plan quota (500,000 invocations/month).

---

## Security Considerations

- **API key location:** `GEMINI_API_KEY` exists only as a Supabase function secret. It must never appear in source code, `.env` files, commit history, HTTP responses, or the PWA bundle.
- **Authentication required:** the Edge Function must verify the caller's Supabase JWT on every request. An expired, forged, or missing token is rejected with 401. No unauthenticated path to the AI exists.
- **Request content:** the Edge Function should validate that the messages payload is a non-empty array of `{role, content}` objects before forwarding to Gemini. Reject malformed bodies with 400.
- **Response content:** return only the extracted text reply. Do not forward Gemini's raw response object; it may contain metadata the client does not need.
- **Bundle scan:** the production PWA bundle must pass a secret scan (zero matches for `GEMINI` or the key value) before the milestone is considered complete.
- **Rate limiting:** Supabase Edge Functions do not provide built-in rate limiting. For the initial single-user deployment, the Supabase Free quota (500,000 invocations/month) is the practical limit. Add per-user rate limiting before any multi-user expansion.
- **`service_role` key:** must never be used in the Edge Function for this feature. The JWT-authenticated Supabase client (anon key + user JWT) is sufficient.

---

## Testing and Acceptance Criteria

### Unit / service tests
- `src/services/ai.ts`: mock the fetch call and confirm each error case (401, 500, timeout) produces the correct typed error.
- Edge Function (optional): deploy to a local Supabase dev environment and test with `curl` before deploying to production.

### Integration tests (live, authenticated)
See Milestone 5 table above. All rows must pass before Module 2 is marked complete.

### Security acceptance
See Milestone 6 checklist above.

### Module 2 complete when:
- [x] Milestone 1 findings documented.
- [ ] Edge Function deployed and authenticated path confirmed (requires `supabase functions deploy`).
- [x] Client service compiles clean with typed error handling.
- [x] Mobile UI renders on 375 px with all three states (idle/loading/error).
- [ ] All Milestone 5 integration tests pass (requires live deployment).
- [ ] All Milestone 6 security checks pass (live deployment required for token rejection test).
- [ ] `PROJECT_CONTEXT.md` updated to reflect Module 2 as finalized.

---

## Outstanding Decisions

| Decision | Status | Notes |
|----------|--------|-------|
| Gemini model identifier | Unresolved | Confirm from desktop `src-tauri/src/commands.rs` at implementation time |
| System prompt / persona | Unresolved | Decide whether to use the same system prompt as the desktop assistant or a mobile-specific one |
| Conversation history depth | Unresolved | How many prior turns to include in the Gemini context window |
| Session-expiry UX | Unresolved | Auto-redirect to login vs. inline error with re-auth prompt |
| Rate limiting mechanism | Deferred | Not needed for single-user; design before any multi-user expansion |
| Persistent conversation history | Deferred | In-memory for Module 2; persistence (Supabase table or localStorage) is a later decision |

---

## Relationship to Existing Documentation

- `docs/modules/mobile-deployment.md` — Section 2.3 documents the original plain-chat-first decision and the `ai-chat` Edge Function design. This module implements that plan.
- `PROJECT_CONTEXT.md` — Section 6 provides the Module 2 summary; this document is the full specification.
- `../ai-task-manager/src/ai/index.ts` — desktop AI service (read-only reference at Milestone 1).
- `../ai-task-manager/src-tauri/src/commands.rs` — desktop Rust `chat` command (read-only reference at Milestone 1 for model identifier).

---

## Milestone 1 Findings

Extracted from `../ai-task-manager/src-tauri/src/commands.rs` (the `chat` Tauri command):

**Gemini model identifier:**  
`gemini-3.8-flash`

**Endpoint:**  
`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent`

**API key placement:**  
`x-goog-api-key` request header (never in the URL to avoid credential exposure in logs).

**Request body shape:**
```json
{
  "contents": [
    { "role": "user" | "model", "parts": [{ "text": "..." }] }
  ],
  "system_instruction": {
    "parts": [{ "text": "<system prompt>" }]
  },
  "generation_config": {
    "maxOutputTokens": 1024,
    "temperature": 0.7
  }
}
```

**Role mapping:**  
Frontend `"assistant"` → Gemini `"model"`. Frontend `"user"` passes through unchanged.

**Response extraction path:**  
`candidates[0].content.parts[0].text`

**Error types handled:**
- `transport:` — network/DNS/TLS/timeout failure (request never reached Gemini).
- `api:<status>: <detail>` — HTTP error response from Gemini (e.g. 503/UNAVAILABLE).
- Safety block — `finishReason` is not `"STOP"` or `"MAX_TOKENS"` (e.g. `"SAFETY"`, `"RECITATION"`).
- Empty response — `candidates[0].content.parts[0].text` is absent or empty string.

**Reuse decisions:**
- Exact same request shape, model identifier, and response extraction path used in the Edge Function.
- Same role mapping applied (Edge Function maps `'assistant'` → `'model'`).
- Same `generation_config` values (`maxOutputTokens: 1024`, `temperature: 0.7`).
- System prompt: mobile-specific persona added (desktop prompt was caller-supplied at runtime; Edge Function embeds a fixed Aile Mobile persona).

---

## Implementation Status

| Milestone | Status | Notes |
|-----------|--------|-------|
| 1 — Architecture review | ✅ Complete | Findings documented above |
| 2 — Supabase Edge Function | ✅ Implemented | `supabase/functions/ai-chat/index.ts` |
| 3 — Client-side AI service | ✅ Implemented | `src/services/ai.ts` |
| 4 — Mobile AI chat UI | ✅ Implemented | `src/pages/AIAssistant.tsx` + `.module.css`; wired into `App.tsx` |
| 5 — Build verification | ✅ Passed | `npm run build` ✅, `tsc --noEmit` ✅, bundle scan: 0 GEMINI matches |
| 6 — Security review | ✅ Passed (code review) | See security notes below |

**Outstanding live deployment steps (required before full acceptance):**
1. `supabase secrets set GEMINI_API_KEY=<your-key>` — sets the function secret on the Supabase project.
2. `supabase functions deploy ai-chat` — deploys the Edge Function.
3. Live end-to-end test: authenticated call returns a Gemini reply; unauthenticated call returns 401.

**Resolved outstanding decisions:**
- Gemini model identifier: `gemini-3.8-flash` (confirmed from `commands.rs`).
- System prompt/persona: Aile Mobile-specific persona embedded in the Edge Function (not caller-supplied).
- Conversation history depth: full conversation per request (in-memory, session-scoped).
- Session-expiry UX: inline error message directing user to log out and back in (no auto-redirect).

