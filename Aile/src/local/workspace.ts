import type { AccentColor, Priority, TaskRow, TaskStatus } from "../types";
import type { CreateTaskInput, UpdateTaskPatch } from "../services/tasks";
import type { PreferencesInput } from "../services/preferences";

const KEY = "aile-mobile-local-workspace-v1";
const priorities: Priority[] = ["low", "medium", "high"];
const statuses: TaskStatus[] = ["todo", "in_progress", "done"];
const accents: AccentColor[] = ["indigo", "emerald", "amber", "rose", "sky"];

export interface Workspace {
  tasks: TaskRow[];
  preferences: PreferencesInput;
}

export function emptyWorkspace(): Workspace {
  return {
    tasks: [],
    preferences: {
      default_priority: "medium",
      default_status: "todo",
      accent_color: "indigo",
    },
  };
}

function validPreferences(value: PreferencesInput): boolean {
  return !!value && priorities.includes(value.default_priority) &&
    statuses.includes(value.default_status) && accents.includes(value.accent_color);
}

export function readWorkspace(): Workspace {
  const raw = window.localStorage.getItem(KEY);
  if (raw === null) return emptyWorkspace();
  const data = JSON.parse(raw) as Workspace;
  if (!data || !Array.isArray(data.tasks) || !validPreferences(data.preferences) ||
    !data.tasks.every(t => t && typeof t.id === "string" &&
      typeof t.title === "string" && priorities.includes(t.priority) &&
      statuses.includes(t.status))) {
    throw new Error("Saved workspace could not be read. Your existing data was left untouched.");
  }
  return data;
}

export function saveWorkspace(change: (current: Workspace) => Workspace): Workspace {
  const updated = change(readWorkspace());
  window.localStorage.setItem(KEY, JSON.stringify(updated));
  return updated;
}

export function isWorkspaceEvent(event: StorageEvent): boolean {
  return event.key === KEY || event.key === null;
}

export function makeTask(input: CreateTaskInput): TaskRow {
  const title = input.title.trim();
  const priority = input.priority ?? "medium";
  const status = input.status ?? "todo";
  if (!title) throw new Error("Title is required.");
  if (!priorities.includes(priority) || !statuses.includes(status)) {
    throw new Error("Invalid task options.");
  }
  const now = new Date().toISOString();
  return {
    id: globalThis.crypto?.randomUUID?.() ?? `local-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    user_id: "local",
    title,
    description: input.description?.trim() || null,
    priority,
    status,
    category: input.category?.trim() || null,
    deadline: input.deadline || null,
    estimated_duration: input.estimated_duration ?? null,
    created_at: now,
    updated_at: now,
    completed_at: status === "done" ? now : null,
    deleted_at: null,
  };
}

export function changeTask(task: TaskRow, patch: UpdateTaskPatch): TaskRow {
  if (patch.title !== undefined && !patch.title.trim()) throw new Error("Title cannot be empty.");
  if (patch.priority !== undefined && !priorities.includes(patch.priority)) throw new Error("Invalid priority.");
  if (patch.status !== undefined && !statuses.includes(patch.status)) throw new Error("Invalid status.");
  const now = new Date().toISOString();
  return {
    ...task,
    ...patch,
    title: patch.title?.trim() ?? task.title,
    updated_at: now,
    completed_at: patch.status === undefined ? task.completed_at : patch.status === "done" ? now : null,
  };
}
