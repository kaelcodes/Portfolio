// Client-side AI service for Module 2 (Mobile AI Integration).
//
// Security contract:
//   - This module holds NO API key. The Gemini API key lives exclusively in the
//     Supabase Edge Function (server-side function secret).
//   - Only the caller's Supabase access_token is forwarded in the Authorization
//     header. It is never logged or inspected beyond inclusion in the header.
//   - Tool/function calling: Gemini only REQUESTS operations; this module
//     executes them client-side through the existing authenticated task
//     services (src/services/tasks.ts). No new data layer, no direct SQL,
//     no service_role key. RLS keeps ownership enforcement.
//
// Two responsibilities:
//   1. Transport (sendMessage): exchange structured turns with the ai-chat
//      Edge Function, relaying function calls and function responses.
//   2. Tool execution (executeTool / prepareDelete): validate every argument
//      and run the operation via the task services, returning honest
//      success/failure payloads for Gemini to formulate replies from.

import type { Session } from "@supabase/supabase-js";
import { AIError, AIErrorKind } from "../types";
import type {
  AIResponse,
  AIFunctionCall,
  ChatTurn,
  TaskRow,
  Priority,
  TaskStatus,
} from "../types";
import type { CreateTaskInput, UpdateTaskPatch } from "./tasks";
import { listTasks, createTask, updateTask, softDeleteTask } from "./tasks";

// ── Transport ─────────────────────────────────────────────────────────────────

/**
 * Merge consecutive turns that share a role into single turns (parts are
 * concatenated). Gemini rejects non-alternating role sequences, and a failed
 * send can leave an unanswered user turn in the history (the previous user
 * text or functionResponse is followed by the next user text). Merging keeps
 * the transcript valid without dropping any context. Never reorders, never
 * loses parts.
 */
function mergeConsecutiveRoles(turns: ChatTurn[]): ChatTurn[] {
  const merged: ChatTurn[] = [];
  for (const turn of turns) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === turn.role) {
      prev.parts = [...prev.parts, ...turn.parts];
    } else {
      merged.push({ role: turn.role, parts: [...turn.parts] });
    }
  }
  return merged;
}

/** The Edge Function endpoint. Built from VITE_SUPABASE_URL at build time. */
function edgeFunctionUrl(): string {
  const base = import.meta.env.VITE_SUPABASE_URL as string;
  return `${base}/functions/v1/ai-chat`;
}

/**
 * Send the structured conversation turns to the ai-chat Edge Function and
 * return the assistant reply or a requested tool call.
 *
 * @param turns   - Full structured transcript (text, functionCall and
 *                  functionResponse parts; at least one turn). This carries
 *                  the whole conversation, including prior tool results.
 * @param session - The authenticated Supabase session. The access_token is
 *                  placed in the Authorization header; it is never logged.
 * @returns A reply (`{ reply }`), a tool request (`{ functionCall }`), or both.
 * @throws AIError with an appropriate kind on any failure.
 */
export async function sendMessage(
  turns: ChatTurn[],
  session: Session
): Promise<AIResponse> {
  if (turns.length === 0) {
    throw new AIError("Cannot send an empty conversation.", AIErrorKind.Unexpected);
  }

  // Normalize the transcript so consecutive same-role turns (possible after
  // a previously failed send) become one valid Gemini turn.
  const normalized = mergeConsecutiveRoles(turns);

  let response: Response;

  try {
    response = await fetch(edgeFunctionUrl(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ turns: normalized }),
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
    // Surface the server's safe error detail when present, so misconfiguration
    // and provider failures are distinguishable in the UI. The Edge Function
    // only ever returns sanitized, key-free messages.
    let serverDetail = "";
    try {
      const body = (await response.json()) as { error?: unknown };
      if (typeof body.error === "string" && body.error.length > 0) {
        serverDetail = body.error;
      }
    } catch {
      // Body unreadable — fall back to the generic message.
    }
    throw new AIError(
      serverDetail || "The AI service is unavailable. Please try again in a moment.",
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

  if (typeof data !== "object" || data === null) {
    throw new AIError(
      "Received an unexpected response shape from the AI service.",
      AIErrorKind.Unexpected
    );
  }

  const obj = data as Record<string, unknown>;
  const hasReply = typeof obj.reply === "string" && obj.reply.length > 0;
  const hasFunctionCall =
    typeof obj.functionCall === "object" &&
    obj.functionCall !== null &&
    typeof (obj.functionCall as Record<string, unknown>).name === "string" &&
    typeof (obj.functionCall as Record<string, unknown>).args === "object" &&
    (obj.functionCall as Record<string, unknown>).args !== null;

  if (!hasReply && !hasFunctionCall) {
    throw new AIError(
      "Received an unexpected response shape from the AI service.",
      AIErrorKind.Unexpected
    );
  }

  const result: AIResponse = {};
  if (hasReply) result.reply = obj.reply as string;
  if (hasFunctionCall) {
    const fc = obj.functionCall as { name: string; args: Record<string, unknown> };
    result.functionCall = { name: fc.name, args: fc.args ?? {} };
  }
  return result;
}

// ── Argument validation helpers ────────────────────────────────────────────────

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const PRIORITIES: readonly Priority[] = ["low", "medium", "high"];
const STATUSES: readonly TaskStatus[] = ["todo", "in_progress", "done"];
const LIST_FILTERS = ["all", "pending", "completed", "overdue", "upcoming"] as const;
type ListFilter = (typeof LIST_FILTERS)[number];

/** Optional non-empty string argument. */
function optString(args: Record<string, unknown>, key: string): string | undefined {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new Error(`'${key}' must be a string.`);
  const t = v.trim();
  return t.length > 0 ? t : undefined;
}

/** Optional enum argument. */
function optEnum<T extends string>(
  args: Record<string, unknown>,
  key: string,
  allowed: readonly T[]
): T | undefined {
  const v = optString(args, key);
  if (v === undefined) return undefined;
  if (!(allowed as readonly string[]).includes(v)) {
    throw new Error(`'${key}' must be one of: ${allowed.join(", ")}.`);
  }
  return v as T;
}

/** Optional YYYY-MM-DD date argument (validated as a real calendar date). */
function optDate(args: Record<string, unknown>, key: string): string | undefined {
  const v = optString(args, key);
  if (v === undefined) return undefined;
  if (!isValidDate(v)) throw new Error(`'${key}' must be a valid date in YYYY-MM-DD format.`);
  return v;
}

/** Optional non-negative integer argument. */
function optNonNegInt(args: Record<string, unknown>, key: string): number | undefined {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0) {
    throw new Error(`'${key}' must be a non-negative integer.`);
  }
  return v;
}

/** Required uuid argument. */
function reqUuid(args: Record<string, unknown>, key: string): string {
  const v = optString(args, key);
  if (!v || !UUID_RE.test(v)) {
    throw new Error(`'${key}' must be a task UUID (call list_tasks first to find it).`);
  }
  return v;
}

/** Strip user_id before handing rows back to Gemini (minimization). */
function sanitizeTask(row: TaskRow): Omit<TaskRow, "user_id"> {
  const { user_id: _userId, ...rest } = row;
  return rest;
}

/** Today's date (UTC) as YYYY-MM-DD, used for overdue/upcoming filters. */
function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

// ── Task resolution (by id, or by title when the id is unknown) ───────────────

interface ResolvedTask {
  task: TaskRow;
}
type Resolution =
  | ResolvedTask
  | { notFound: string }
  | { ambiguous: { matches: TaskRow[]; message: string } };

async function resolveTask(
  taskId: string | undefined,
  searchTitle: string | undefined
): Promise<Resolution> {
  const tasks = await listTasks();

  if (taskId) {
    if (!UUID_RE.test(taskId)) {
      return { notFound: "'task_id' must be a task UUID (call list_tasks first)." };
    }
    const task = tasks.find((t) => t.id === taskId);
    if (!task) return { notFound: "No task with that id exists in your list." };
    return { task };
  }

  if (searchTitle) {
    const q = searchTitle.toLowerCase();
    const matches = tasks.filter((t) => t.title.toLowerCase().includes(q));
    if (matches.length === 0) {
      return { notFound: `No task matching '${searchTitle}' was found. Ask the user to check the title.` };
    }
    if (matches.length > 1) {
      return {
        ambiguous: {
          matches,
          message:
            `Several tasks match '${searchTitle}'. Ask the user which one they mean: ` +
            matches.map((m) => `'${m.title}' (${m.id})`).join("; "),
        },
      };
    }
    return { task: matches[0] };
  }

  return { notFound: "Provide task_id or search_title to identify the task." };
}

// ── Tool implementations ──────────────────────────────────────────────────────

async function toolListTasks(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const filter = (optEnum(args, "filter", LIST_FILTERS) ?? "all") as ListFilter;
  const today = todayUtc();
  const all = await listTasks();

  const tasks = all.filter((t) => {
    switch (filter) {
      case "pending":
        return t.status !== "done";
      case "completed":
        return t.status === "done";
      case "overdue":
        return t.status !== "done" && t.deadline !== null && t.deadline < today;
      case "upcoming":
        return t.status !== "done" && t.deadline !== null && t.deadline >= today;
      case "all":
      default:
        return true;
    }
  });

  return {
    ok: true,
    filter,
    count: tasks.length,
    tasks: tasks.map(sanitizeTask),
  };
}

async function toolCreateTask(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const rawTitle = args.title;
  if (typeof rawTitle !== "string" || rawTitle.trim().length === 0) {
    return {
      ok: false,
      error:
        "A task title is required. Ask the user what they want to call the task.",
    };
  }

  const input: CreateTaskInput = { title: rawTitle };
  const description = optString(args, "description");
  if (description !== undefined) input.description = description;
  const priority = optEnum(args, "priority", PRIORITIES);
  if (priority !== undefined) input.priority = priority;
  const status = optEnum(args, "status", STATUSES);
  if (status !== undefined) input.status = status;
  const category = optString(args, "category");
  if (category !== undefined) input.category = category;
  const deadline = optDate(args, "deadline");
  if (deadline !== undefined) input.deadline = deadline;
  const estimated = optNonNegInt(args, "estimated_duration");
  if (estimated !== undefined) input.estimated_duration = estimated;

  const created = await createTask(input);
  return { ok: true, created: sanitizeTask(created) };
}

async function toolUpdateTask(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const taskId = optString(args, "task_id");
  const searchTitle = optString(args, "search_title");

  const resolution = await resolveTask(taskId, searchTitle);
  if ("notFound" in resolution) return { ok: false, error: resolution.notFound };
  if ("ambiguous" in resolution) return { ok: false, error: resolution.ambiguous.message };
  const target = resolution.task;

  // Editable fields. For description, category, deadline and
  // estimated_duration an EMPTY string (or null) means "clear the field":
  // the services map empty/null to a database NULL. This makes requests
  // like "remove the description" expressible through the tool.
  const patch: UpdateTaskPatch = {};

  const clearable = (key: string): string | null | undefined => {
    const v = args[key];
    if (v === null) return null;
    if (typeof v === "string") {
      if (v.trim().length === 0) return null;
      return v.trim();
    }
    if (v !== undefined) throw new Error(`'${key}' must be a string.`);
    return undefined;
  };

  const description = clearable("description");
  if (description !== undefined) patch.description = description;
  const category = clearable("category");
  if (category !== undefined) patch.category = category;
  const deadline = clearable("deadline");
  if (deadline !== undefined) {
    if (deadline === null) patch.deadline = null;
    else {
      if (!isValidDate(deadline)) {
        return { ok: false, error: "'deadline' must be a valid date in YYYY-MM-DD format." };
      }
      patch.deadline = deadline;
    }
  }

  const title = optString(args, "title");
  if (title !== undefined) patch.title = title;
  const priority = optEnum(args, "priority", PRIORITIES);
  if (priority !== undefined) patch.priority = priority;
  const status = optEnum(args, "status", STATUSES);
  if (status !== undefined) patch.status = status;
  // estimated_duration is cleared by passing null (or 0 stays 0).
  if (args.estimated_duration === null) {
    patch.estimated_duration = null;
  } else {
    const estimated = optNonNegInt(args, "estimated_duration");
    if (estimated !== undefined) patch.estimated_duration = estimated;
  }

  if (Object.keys(patch).length === 0) {
    return { ok: false, error: "No updatable fields were provided." };
  }

  const updated = await updateTask(target.id, patch);
  return { ok: true, updated: sanitizeTask(updated) };
}

/**
 * Execute a soft delete. Only ever called AFTER the user explicitly
 * confirmed in the UI — never directly from a Gemini functionCall.
 */
async function toolDeleteTask(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const taskId = reqUuid(args, "task_id");
  const tasks = await listTasks();
  const row = tasks.find((t) => t.id === taskId);
  if (!row) {
    return { ok: false, error: "No task with that id exists in your list." };
  }
  const deleted = await softDeleteTask(taskId);
  return { ok: true, deleted: sanitizeTask(deleted) };
}

/**
 * Validate and execute a tool call requested by Gemini. Every argument is
 * validated before any service call; service errors are returned as
 * `{ ok: false, error }` payloads so Gemini (and the user) get an honest
 * outcome. Never throws.
 */
export async function executeTool(call: AIFunctionCall): Promise<Record<string, unknown>> {
  try {
    switch (call.name) {
      case "list_tasks":
        return await toolListTasks(call.args);
      case "create_task":
        return await toolCreateTask(call.args);
      case "update_task":
        return await toolUpdateTask(call.args);
      case "delete_task":
        return await toolDeleteTask(call.args);
      default:
        return { ok: false, error: `Unknown tool '${call.name}'.` };
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Tool execution failed.",
    };
  }
}

/**
 * Prepare a pending delete for the confirmation UI: validates the task_id,
 * verifies the task exists (and is visible to the user), and resolves the
 * title used on the confirmation card. Returns an error message instead of
 * a target when the call cannot be prepared.
 */
export async function prepareDelete(
  args: Record<string, unknown>
): Promise<{ taskId: string; title: string } | { error: string }> {
  try {
    const taskId = reqUuid(args, "task_id");
    const tasks = await listTasks();
    const row = tasks.find((t) => t.id === taskId);
    if (!row) {
      return { error: "No task with that id exists in your list." };
    }
    const displayTitle =
      typeof args.title === "string" && args.title.trim().length > 0
        ? args.title.trim()
        : row.title;
    return { taskId, title: displayTitle };
  } catch (err) {
    return {
      error:
        err instanceof Error
          ? err.message
          : "The deletion request was invalid; ask the user to retry.",
    };
  }
}
