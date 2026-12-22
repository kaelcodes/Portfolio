import { useEffect, useState } from "react";
import { TaskForm } from "../components/TaskForm";
import { TaskList } from "../components/TaskList";
import type { Priority, TaskStatus } from "../types";
import type { CreateTaskInput, UpdateTaskPatch } from "../services/tasks";
import { applyLocalAccent, LOCAL_ACCENTS, LOCAL_ACCENT_HEX, type LocalAccentColor, type LocalPreferences } from "./accents";
import { ThemeToggle } from "../theme/ThemeProvider";
import { FontPicker } from "../theme/FontProvider";
import {
  changeTask, emptyWorkspace, isWorkspaceEvent, makeTask, readWorkspace,
  saveWorkspace, type Workspace,
} from "./workspace";

type View = "tasks" | "preferences";
const priorities: Priority[] = ["low", "medium", "high"];
const statuses: TaskStatus[] = ["todo", "in_progress", "done"];
const statusLabels: Record<TaskStatus, string> = {
  todo: "To do", in_progress: "In progress", done: "Done",
};

function loadInitial(): { data: Workspace; error: string | null } {
  try {
    return { data: readWorkspace(), error: null };
  } catch (error) {
    return { data: emptyWorkspace(), error: error instanceof Error ? error.message : "Local storage is unavailable." };
  }
}

export function LocalApp({ onOpenAccount }: { onOpenAccount: () => void }) {
  const [initial] = useState(loadInitial);
  const [data, setData] = useState(initial.data);
  const [error, setError] = useState(initial.error);
  const [view, setView] = useState<View>("tasks");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formVersion, setFormVersion] = useState(0);
  const [notice, setNotice] = useState("");
  const editing = data.tasks.find(t => t.id === editingId && !t.deleted_at) ?? null;

  useEffect(() => {
    applyLocalAccent(data.preferences.accent_color);
  }, [data.preferences.accent_color]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (!isWorkspaceEvent(event)) return;
      try {
        setData(readWorkspace());
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not read local workspace.");
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  function commit(change: (current: Workspace) => Workspace, message: string): boolean {
    try {
      setData(saveWorkspace(change));
      setError(null);
      setNotice(message);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save to this device.");
      setNotice("");
      return false;
    }
  }

  function create(input: CreateTaskInput) {
    if (commit(current => ({ ...current, tasks: [...current.tasks, makeTask(input)] }), "Task created.")) {
      setFormVersion(v => v + 1);
    }
  }

  function update(id: string, patch: UpdateTaskPatch) {
    if (commit(current => ({
      ...current,
      tasks: current.tasks.map(t => t.id === id && !t.deleted_at ? changeTask(t, patch) : t),
    }), "Task updated.")) {
      if (editingId === id && patch.title !== undefined) setEditingId(null);
    }
  }

  function remove(id: string) {
    if (commit(current => ({
      ...current,
      tasks: current.tasks.map(t => t.id === id ? { ...t, deleted_at: new Date().toISOString() } : t),
    }), "Task deleted.")) {
      if (editingId === id) setEditingId(null);
    }
  }

  function savePreferences(preferences: LocalPreferences) {
    commit(current => ({ ...current, preferences }), "Preferences saved.");
  }

  return (
    <main className="shell">
      <header className="app-header">
        <span className="brand">Aile Mobile</span>
        <span className="local-badge">Local workspace</span>
      </header>
      <nav className="app-nav" aria-label="Workspace">
        {(["tasks", "preferences"] as const).map(tab => (
          <button key={tab} type="button" onClick={() => { setView(tab); setNotice(""); }}
            className={`tab${view === tab ? " is-active" : ""}`}
            aria-current={view === tab ? "page" : undefined}>
            {tab === "tasks" ? "Tasks" : "Preferences"}
          </button>
        ))}
      </nav>
      <section className="container local-container">
        <p className="local-description">No account needed. Your tasks and preferences are saved in this browser on this device.</p>
        {error && <p role="alert" className="msg msg-error">{error}</p>}
        {notice && <p role="status" className="msg msg-success">{notice}</p>}
        {view === "tasks" ? (
          <div className="stack">
            <TaskForm key={editing?.id ?? `new-${formVersion}`} editing={editing} busy={false}
              defaultPriority={data.preferences.default_priority} defaultStatus={data.preferences.default_status}
              onCreate={create} onUpdate={update} onCancelEdit={() => setEditingId(null)} />
            {data.tasks.some(t => !t.deleted_at) ? (
              <TaskList tasks={data.tasks.filter(t => !t.deleted_at)} busy={false}
                onEdit={t => { setEditingId(t.id); setNotice(""); }}
                onStatusChange={(id, status) => update(id, { status })} onDelete={remove} />
            ) : <p className="msg msg-muted">No tasks yet. Create your first one above.</p>}
          </div>
        ) : (
          <>
            <LocalPreferences value={data.preferences} onSave={savePreferences} />
            <div className="card">
              <p className="card-title">Account workspace</p>
              <p className="local-description">Optional access to your existing cloud workspace and AI Assistant. Local tasks stay on this device.</p>
              <div className="actions">
                <button className="btn" type="button" onClick={onOpenAccount}>Open account workspace</button>
              </div>
            </div>
          </>
        )}
      </section>
    </main>
  );
}

function LocalPreferences({ value, onSave }: {
  value: LocalPreferences;
  onSave: (value: LocalPreferences) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <form className="card" onSubmit={event => { event.preventDefault(); onSave(draft); }}>
      <p className="card-title">Preferences</p>
      <ThemeToggle />
      <FontPicker />
      <div className="field">
        <label className="label" htmlFor="local-priority">Default priority</label>
        <select className="select" id="local-priority" value={draft.default_priority}
          onChange={e => setDraft({ ...draft, default_priority: e.target.value as Priority })}>
          {priorities.map(p => <option key={p} value={p}>{p}</option>)}
        </select>
      </div>
      <div className="field">
        <label className="label" htmlFor="local-status">Default status</label>
        <select className="select" id="local-status" value={draft.default_status}
          onChange={e => setDraft({ ...draft, default_status: e.target.value as TaskStatus })}>
          {statuses.map(s => <option key={s} value={s}>{statusLabels[s]}</option>)}
        </select>
      </div>
      <div className="field">
        <span className="label">Accent color · {draft.accent_color}</span>
        <div className="swatches">
          {LOCAL_ACCENTS.map((a: LocalAccentColor) => (
            <button key={a} type="button" className={`swatch${draft.accent_color === a ? " is-selected" : ""}`}
              style={{ background: LOCAL_ACCENT_HEX[a] }} aria-label={a} title={a} aria-pressed={draft.accent_color === a}
              onClick={() => setDraft({ ...draft, accent_color: a })} />
          ))}
        </div>
      </div>
      <div className="actions"><button className="btn btn-primary" type="submit">Save preferences</button></div>
    </form>
  );
}
