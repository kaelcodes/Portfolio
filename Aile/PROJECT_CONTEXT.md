### AILE â€” MASTER PROJECT CONTEXT & DEVELOPMENT ROADMAP

#### 1. Project Overview
**Aile** is the broader platform that grows out of the existing **AI Task Manager** Windows desktop application. The first Aile initiative is **Aile Mobile**: a mobile-first Progressive Web App (PWA) that makes the user's tasks accessible from a phone, deployed online, and designed so it can later expand into a full multi-surface Aile platform.

**Current status:** Module 1 (Mobile Foundation) is **FINALIZED** with explicitly documented deferred issues. Module 2 (Mobile AI Integration) is the **next planned development module**. See Section 4 for the module status overview.

#### 2. Relationship to AI Task Manager
* The desktop app lives at `../ai-task-manager` and is complete through v1.0 (Modules 1â€“10) with a v0.2 track in progress. Its full context is in `../ai-task-manager/PROJECT_CONTEXT.md`.
* Aile Mobile is the realization of the desktop app's planned "Future phase â€” Cross-device sync / mobile architecture."
* The desktop app's delivery-layer separation (e.g. `scheduling.ts` for rules vs `notifications.ts` for delivery) is intended to make shared logic reusable without rewriting core rules.
* The existing Tauri + Rust + SQLite desktop app and its local data must be **preserved unchanged** by all Aile work.

#### 3. Confirmed Platform Decisions
These are agreed and fixed for the Aile platform:
1. **Mobile-first PWA**, deployed online, expandable into the broader Aile platform.
2. **Private single-user access initially**, with authentication required before any task data is reachable.
3. **Shared tasks and preferences** between Windows desktop and mobile are a planned goal.
4. **Preserve the existing Tauri + Rust + SQLite desktop app and its local data** â€” no destructive change.
5. **Hosted backend + hosted database**; the **Gemini API key stays server-side** and is never shipped to the browser/PWA bundle.
6. **Basic offline viewing and in-app reminders first**; push notifications deferred.
7. **Prefer free-tier services initially**, with current limits verified before any provider is chosen.

---

#### 4. Module Status Overview

| Module | Title | Status |
|--------|-------|--------|
| 1 | Mobile Foundation | **FINALIZED** (deferred issues documented in Section 5) |
| 2 | Mobile AI Integration | **NEXT â€” PLANNED** (see `docs/modules/mobile-ai-integration.md`) |

---

#### 5. Module 1 â€” Mobile Foundation

##### 5.1 Summary
Module 1 delivered the complete Aile Mobile foundation: a live React + TypeScript + Vite PWA with Supabase authentication and a full task management system, deployed to production.

**Live URL:** https://aile-psi.vercel.app/  
**Deployment:** Vercel (Root Directory: `Aile`, monorepo `kaelcodes/Portfolio`)  
**Supabase project:** Aile-mobile, region: West EU (Ireland), Free plan (inactivity pauses accepted â€” Option A, no keep-alive)

##### 5.2 Verified Deliverables

**Application**
- React 18 + TypeScript 5 + Vite 5 mobile-first PWA at `Aile/`.
- Supabase authentication (email + password, single owner, public sign-ups disabled).
- Authenticated application shell with auth-gated routing.
- Full tasks CRUD with priorities (`low`/`medium`/`high`), statuses (`todo`/`in_progress`/`done`), deadlines, categories, and estimated duration.
- Soft deletion via `deleted_at` tombstones (no hard deletes from the UI).
- User preferences with five persistent accent colors (`indigo`/`emerald`/`amber`/`rose`/`sky`).
- Accent flash fix: `getCachedAccent()`/`setCachedAccent()`/`clearCachedAccent()` in `src/lib/accent.ts`; cache applied synchronously in `src/main.tsx` before React renders.
- Accent cleared on `SIGNED_OUT` only (not on `TOKEN_REFRESHED`); login page always shows indigo after logout.

**Database (Supabase Postgres)**
- `public.tasks` â€” `id` (uuid PK), `user_id` (FKâ†’auth.users CASCADE), `title` (not null + btrim check), `description`, `priority`, `status`, `category`, `deadline` (date), `estimated_duration` (integer â‰¥0), `created_at`, `completed_at`, `updated_at` (trigger-maintained), `deleted_at` (soft-delete tombstone). Indexes on `user_id`, `(user_id, deleted_at)`, `(user_id, updated_at)`.
- `public.preferences` â€” `user_id` (uuid PK), `default_priority`, `default_status`, `accent_color`, `updated_at` (trigger-maintained). One row per user enforced by PK.
- Migrations applied: `0001_init.sql` (schema + triggers + indexes), `0002_rls.sql` (RLS + policies).

**Security**
- RLS **enabled and forced** on both tables.
- Eight owner-only policies keyed on `auth.uid() = user_id`; UPDATE policies have both `USING` and `WITH CHECK`.
- Multi-user isolation confirmed in production runtime testing (task isolation, preferences isolation, RLS enforcement, account switching all verified).
- Security audit completed **2026-10-31**. See Section 5.5 for the confirmed deferred finding.
- Production build: no service-role key or dev-harness code present in the bundle (confirmed by scan).

**Service layer**
- `src/services/tasks.ts`: `listTasks()` filters `deleted_at IS NULL`; `createTask()` stamps `user_id` from session; `updateTask()` whitelists editable fields and manages `completed_at`; `softDeleteTask()` sets `deleted_at` (idempotent).
- `src/services/preferences.ts`: `getPreferences()` returns `null` (no row) or the row; `upsertPreferences()` validates all enum fields before writing; preferences default (`DEFAULT_PREFERENCES`) shown but NOT persisted until explicitly upserted.
- `AuthProvider` (`src/auth/AuthProvider.tsx`) + `PreferencesProvider` (`src/preferences/PreferencesProvider.tsx`).

**Dev harnesses** (gated by `import.meta.env.DEV`; excluded from production build):
- `src/dev/AccessTest.tsx` â€” counts all task rows including tombstones (intentional divergence from `listTasks()`). Do NOT remove.
- `src/dev/ServiceTest.tsx` â€” service-layer tests. Do NOT remove.

**Testing and QA**
- Production build verified (`tsc --noEmit` clean, `npm run build` clean).
- Interactive QA checklist passed: auth, task creation, full CRUD, preferences, accent colors â€” all confirmed in production.
- Dev service tests confirmed in development environment.
- Full QA checklist at `Aile/.agents/qa-production-checklist.md`.

##### 5.3 Phase 4 Synchronization (Desktop â†” Supabase) â€” Partial

**Step 1 â€” Desktop SQLite migrations + write-path updates: BUILD-VERIFIED, NOT RUNTIME-VERIFIED**

Desktop migrations added (four separate `Migration` structs in `src-tauri/src/lib.rs`):
- v3: `ALTER TABLE tasks ADD COLUMN cloud_id TEXT`
- v4: `ALTER TABLE tasks ADD COLUMN updated_at TEXT`
- v5: `ALTER TABLE tasks ADD COLUMN deleted_at TEXT`
- v6: `CREATE UNIQUE INDEX IF NOT EXISTS tasks_cloud_id_idx ON tasks (cloud_id) WHERE cloud_id IS NOT NULL`

Desktop write-path changes applied (`src/services/index.ts`):
- `fetchTasks`: added `WHERE deleted_at IS NULL` filter.
- `createTask`: INSERT includes `cloud_id` (null), `updated_at` (now), `deleted_at` (null).
- `updateTask`: added `updated_at` to SET clause.
- `toggleTaskComplete`: added `updated_at` to SET clause.
- `deleteTask`: converted to soft-delete (`UPDATE deleted_at + updated_at`).
- `deleteAllTasks`: converted to soft-delete, guards already-deleted rows.
- `import_tasks` Rust command: INSERT extended with `cloud_id` (SQL NULL), `updated_at` (9th bind), `deleted_at` (SQL NULL); 9 numbered placeholders, 9 `.bind()` calls.

Verified via `cargo check` (zero errors) + `npm run build` (zero errors). **Runtime verification requires launching the Tauri desktop app manually** (not yet done).

**Step 2 â€” Cloud-side bulk insert + initial seed: NOT STARTED**

Remaining sync work:
- `Aile/src/services/tasks.ts`: add `bulkInsertTasks()` for initial seed batch.
- New `src/services/sync.ts` on desktop: seed path + push/pull logic.
- Initial seed: `fetchTasks()` â†’ strip integer id â†’ add `user_id` from session â†’ Supabase batch insert â†’ capture returned UUIDs â†’ write back `cloud_id` to each desktop row.
- Conflict rule for legacy rows (NULL `updated_at`): desktop-wins on first sync.
- Phase 4 caveat: the `updated_at` trigger stamps server time on every UPDATE; Phase 4 last-write-wins may need a separate `client_updated_at` column to preserve origin-device edit time.

Full sync architecture audit at `Aile/.agents/sync-architecture-audit.md`.

##### 5.4 Known UX Gaps (not yet fixed)
- No delete confirmation dialog â€” single click immediately soft-deletes.
- `PGRST116` error on double-delete or stale-tab update shows a confusing error banner (data is consistent; UX is poor).
- No `estimated_duration` UI control (column + service support it; form control missing).
- No overdue deadline highlighting.
- The `view` state (tasks/preferences tab) in `App.tsx` persists across account switches (negligible; no data exposure).

##### 5.5 Deferred Security Issues
**Authenticated TRUNCATE privilege (confirmed finding, 2026-10-31):**
The `authenticated` role has effective TRUNCATE privileges on `public.tasks` and `public.preferences`. PostgreSQL TRUNCATE is not restricted by RLS, making this an unnecessary least-privilege risk. No change was made â€” deferred by choice.

Proposed future scoped fix (DO NOT execute as part of documentation work):
```sql
REVOKE TRUNCATE ON TABLE public.tasks FROM authenticated;
REVOKE TRUNCATE ON TABLE public.preferences FROM authenticated;
```
After applying, verify effective TRUNCATE is `false`. Do not alter schema-wide default privileges as part of this narrow remediation.

Note: `authenticated` also has DELETE, TRIGGER, and REFERENCES privileges. Review before altering, as the dev-only service harness uses a scoped hard DELETE for temporary preferences cleanup.

**Cross-user runtime isolation testing:** RLS policy definitions have been verified and production multi-user testing passed (task isolation, preferences isolation, account switching all confirmed). No formal automated cross-user test harness exists beyond the manual QA session.

##### 5.6 Outstanding Issues and Deferred Work
The following Module 1 items remain explicitly unfinished:

| Item | Status |
|------|--------|
| Authenticated TRUNCATE privilege remediation | Deferred â€” proposed fix documented in Section 5.5 |
| Phase 4 sync Step 2 (cloud seed + push/pull logic) | Not started |
| Desktop sync runtime verification (Step 1 Tauri app launch) | Not run |
| Phase 4 conflict rule `client_updated_at` design | Unresolved |
| Tombstone purge policy | Deferred to Phase 4 |
| Delete confirmation dialog | Not implemented |
| `estimated_duration` form control | Not implemented |
| Overdue deadline highlighting | Not implemented |
| Offline support | Deferred |
| Push notification delivery | Deferred |

##### 5.7 Module 1 Acceptance Criteria
Module 1 is considered finalized on the following basis:

**Met:**
- âœ… React + TypeScript + Vite mobile PWA deployed to production.
- âœ… Supabase authentication with RLS enforced; unauthenticated requests rejected.
- âœ… Full tasks CRUD (create, read, update, soft-delete) with all specified fields.
- âœ… User preferences with persistent accent colors.
- âœ… PostgreSQL tasks/preferences schema applied via migrations.
- âœ… Owner-only RLS policies on both tables (8 policies, FORCE RLS).
- âœ… Production build passes; no credentials in bundle.
- âœ… Security audit completed (2026-10-31).
- âœ… Production QA checklist passed.

**Deferred (explicitly):**
- âš ï¸ TRUNCATE privilege remediation â€” deferred by owner decision after audit.
- âš ï¸ Desktop sync Phase 4 Step 2 â€” deferred to dedicated sync work.
- âš ï¸ UX gaps (delete confirmation, estimated_duration control, overdue highlighting) â€” not blocking.
- âš ï¸ Offline support â€” later phase.
- âš ï¸ Push notifications â€” later phase.

---

#### 6. Module 2 â€” Mobile AI Integration (Next Planned)

Module 2 plans the integration of a Gemini AI assistant into Aile Mobile. Full specification in `docs/modules/mobile-ai-integration.md`.

**Scope summary:**
- Supabase Edge Function as the Gemini proxy (API key server-side, JWT-verified).
- Mobile-friendly conversational AI interface.
- Plain conversational AI first â€” structured task actions deferred.
- Preserves the existing Windows desktop AI assistant unchanged.

Module 2 is **planned only. No implementation has begun.**

---

#### 7. Architecture Reference

##### Stack
- **Frontend:** React 18 + TypeScript 5 + Vite 5 (Node 18+ required; use `nvm use 24.19.0` in Kiro shell)
- **Auth/DB:** Supabase (Postgres + Auth + Edge Functions)
- **Supabase client:** `src/lib/supabase.ts` â€” reads `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`; fails fast if missing. Never use `service_role` key in frontend code.
- **Deployment:** Vercel (Hobby plan), Root Directory: `Aile`

##### Key source locations
| Path | Purpose |
|------|---------|
| `src/lib/supabase.ts` | Supabase client |
| `src/lib/accent.ts` | Accent color helpers + cache |
| `src/auth/AuthProvider.tsx` | Auth state provider |
| `src/preferences/PreferencesProvider.tsx` | Preferences state provider |
| `src/services/tasks.ts` | Task CRUD service |
| `src/services/preferences.ts` | Preferences service |
| `src/dev/AccessTest.tsx` | Dev harness (DEV only) |
| `src/dev/ServiceTest.tsx` | Dev harness (DEV only) |
| `supabase/migrations/` | Applied schema migrations |

---

#### 8. Open Technical Decisions (Phase 4+)

- Phase 4 conflict rule and whether to introduce `client_updated_at` for cross-device last-write-wins ordering.
- Tombstone purge policy â€” deferred to Phase 4.
- Desktop sync client shape (push/pull cadence, reversibility guards).
- Re-import duplicate handling (skip/replace/new-row) â€” align with desktop v0.2 M3 when defined.
- PWA offline storage approach and cache scope.
- Push-notification delivery mechanism (later phase).
- Multi-user / sharing â€” single-user now must not architecturally block later expansion.

---

#### 9. Historical Planning Notes

Sections 5â€“6 of the original planning document (Phase roadmap, Phase 1 architecture decision, Phase 1b provider comparison, Phase 2 plan) have been superseded by the implemented and verified Module 1 above. The detailed planning record is preserved in `docs/modules/mobile-deployment.md`. The recommendation to use Supabase over Firebase and all Phase 2 locked decisions (email+password auth, plain chat first, Supabase Free with pause acceptance, soft-delete tombstones) were confirmed and are now reflected in the live implementation.
