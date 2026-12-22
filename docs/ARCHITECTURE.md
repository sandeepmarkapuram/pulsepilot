# PulsePilot — Architecture & Build Document

> Scope: this document describes the code and migrations in this repository as of **2026-12-22** (branch `main`).
> Schema facts come from `supabase/migrations/*.sql` and the column names the web app actually queries. The live Supabase project was **not** queried while writing this; where a later migration or the app code uses different column names from an earlier migration (e.g. `days_count`, `sender_id`), the later/live names are used and noted.

---

## 1. Executive overview

**PulsePilot** is a multi-tenant HR web app covering **attendance (check-in/out + regularization), leave, comp-off, holidays, team calendar, announcements, appreciations ("High-Fives"), in-app notifications, and monthly CSV reporting**, with optional AI assistance (HR Copilot, AI Briefs, Daily Digest).

### Multi-tenant SaaS / PaaS model
- **Tenant = `organizations` row.** Every PulsePilot table carries an organization column (`organization_id`; `org_id` on `leave_balance_logs`) and every RLS policy pins reads/writes to the caller's organization via `current_user_org_id()`.
- **SaaS:** one shared Supabase project and one deployed SPA serve many organizations; isolation is enforced in Postgres (RLS + triggers), not in the client.
- **PaaS / dedicated:** the same code and migrations can be pointed at a dedicated Supabase project (own database, own domain). The only runtime configuration is environment variables (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_RECRUPILOT_URL`, optional `VITE_VAPID_PUBLIC_KEY`).

### Coexistence with sibling apps (RecruPilot)
PulsePilot runs against the **same Supabase project** as RecruPilot and deliberately reuses its identity layer:

| Shared (owned by RecruPilot / platform) | Added by PulsePilot |
|---|---|
| `organizations`, `team_members`, Supabase Auth users | PulsePilot columns on `team_members` (balances, `date_of_birth`, `joining_date`, `reporting_manager_id`) |
| `current_org_id()` / `current_user_org_id()`, `is_platform_super_admin()` | `pp_is_admin()`, `pp_is_manager_or_admin()` (`pp_` prefix avoids name clashes) |
| Edge Function `complete-password-reset` (shared) | Tables: `attendance_logs`, `leave_requests`, `comp_off_requests`, `attendance_regularization_requests`, `holiday_calendar`, `flash_news`, `appreciations`, `notifications`, `push_subscriptions`, `leave_balance_logs` |
| Role vocabulary (`hr_admin`, `hr_manager`, `recruiter`, …) | `organizations.timezone` |

Cross-app access is governed by `team_members.allowed_apps` (`hasAppAccess()` in `roles.ts`): admin-tier users always have access; for others, an empty/missing list means "allowed", otherwise the list must contain `'pulsepilot'`. The sidebar shows a **RecruPilot ↗** link only if the user is allowed into RecruPilot, and the Daily Digest raises a "RecruPilot coverage" alert when someone on leave has active candidates.

---

## 2. Tech stack

Versions are the **installed** versions in `apps/web/node_modules` (the `package.json` range is shown for reference).

| Layer | Technology | Version (installed) | `package.json` range |
|---|---|---|---|
| UI framework | React / React DOM | 19.3.1 | `^19.3.1` |
| Language | TypeScript | 6.0.3 | `~6.0.3` |
| Build tool | Vite | 8.4.4 | `^8.4.3` |
| Vite plugin | `@vitejs/plugin-react` | 6.3.1 | `^6.3.1` |
| Styling | Tailwind CSS + `@tailwindcss/vite` | 4.3.5 | `^4.3.5` |
| Routing | `react-router-dom` | 7.18.8 | `^7.18.8` |
| Date picker | `react-day-picker` | 10.0.3 | `^10.0.3` |
| Backend client | `@supabase/supabase-js` | 2.120.1 | `^2.120.1` |
| PWA | `vite-plugin-pwa` | 2.0.0 | `^2.0.0` |
| E2E testing | `@playwright/test` | 1.66.1 | `^1.66.1` |
| Linting | ESLint | 10.17.0 | `^10.17.0` |
| Lint plugins | `typescript-eslint` 8.76.0, `eslint-plugin-react-hooks` 7.1.1, `eslint-plugin-react-refresh` ^0.5.8, `@eslint/js` ^10.0.1, `globals` ^17.15.0 | — | — |
| Backend platform | Supabase (Auth, PostgREST, Realtime, Edge Functions on Deno, Postgres) | managed | — |
| Edge Function client | `@supabase/supabase-js@2` via `esm.sh` | v2 | — |
| AI (optional) | Groq OpenAI-compatible API (`api.groq.com/openai/v1`), called only from the `ai-proxy` Edge Function; model auto-selected server-side | — | — |
| Hosting | Vercel (SPA rewrite in `apps/web/vercel.json`; Production URL used by CI) | — | — |
| CI | GitHub Actions (`.github/workflows/smoke.yml`), Node 22, `actions/checkout@v4`, `actions/setup-node@v4`, `actions/upload-artifact@v4`, `ubuntu-latest` | — | — |

Scripts (`apps/web/package.json`): `dev` (Vite, port 5174), `build` (`tsc -b && vite build`), `lint` (`eslint .`), `preview`.
Repo layout: `apps/web/` (SPA), `supabase/migrations/` (15 SQL files), `supabase/functions/` (4 Edge Functions + `_shared/cors.ts`), `.github/workflows/smoke.yml`.

---

## 3. System architecture

```mermaid
flowchart LR
    U["Browser / installed PWA"] --> SPA["React 19 SPA<br/>Vite + Tailwind 4<br/>(Vercel)"]

    SPA -->|"signIn / reset / updateUser"| AUTH["Supabase Auth<br/>(GoTrue, JWT)"]
    SPA -->|"REST + RPC (JWT)"| REST["PostgREST"]
    SPA -->|"Realtime: notifications INSERT"| RT["Supabase Realtime"]
    SPA -->|"functions.invoke"| EF["Edge Functions (Deno)<br/>invite-member<br/>complete-password-reset"]
    SPA -.->|"supabase.functions.invoke ai-proxy (JWT-verified, key server-side)"| AI["Groq API<br/>HR Copilot / AI Brief / Digest"]

    AUTH --> PG
    REST --> PG
    RT --> PG
    EF -->|"service role"| AUTH
    EF -->|"service role"| PG

    subgraph PG["Postgres (shared Supabase project)"]
        direction TB
        RLS["Row Level Security<br/>per-command, org-scoped"]
        TRG["Triggers<br/>column guard · attendance guard · overlap guard<br/>notify_* · balance audit"]
        RPC["SECURITY DEFINER RPCs<br/>decide_leave · cancel_leave · decide_comp_off<br/>decide_regularization · team_leaves_between · org_today"]
        TBL[("organizations · team_members · attendance_logs · leave_requests<br/>comp_off_requests · attendance_regularization_requests<br/>appreciations · flash_news · notifications · leave_balance_logs")]
        RLS --- TBL
        TRG --- TBL
        RPC --- TBL
    end

    GH["GitHub Actions<br/>smoke.yml"] -->|"after Production deploy succeeds<br/>Playwright / Chromium"| SPA
    GH -->|"service-role fixtures + cleanup"| PG
```

**Request path.** The SPA talks to Supabase directly with the user's JWT. PostgREST evaluates RLS for every query. State-changing decisions (approve/reject) go through `SECURITY DEFINER` RPCs so the client never writes status/balance columns. Edge Functions use the service-role key and are the only way to create auth users.

**Leave cancellation.** Owners cancel their own `Pending` or `Approved` leave without manager approval via the `cancel_leave(p_leave_id)` SECURITY DEFINER RPC (row lock, owner-only, rejects `Rejected`/`Cancelled`). It sets `status='Cancelled'` + `cancelled_at`, refunds `days_count` for `Approved` leaves (audited in `leave_balance_logs` with reason `leave_cancelled`), and notifies the approver(s) via `notify_approvers`. RLS still blocks direct client updates; the overlap guard ignores `Cancelled`, so dates can be re-booked.

**Client structure** (`apps/web/src`): `App.tsx` (route table + access gates), `context/AuthContext.tsx` (session, profile, org name + timezone), `pages/` (Dashboard, Attendance, Leaves, CompOff, TeamCalendar, Holidays, Appreciations, Employees, Profile, Login, SetPassword), `components/` (CheckInCard, NotificationBell, RegularizeModal, RegularizationApprovals, ExportCsv, DailyDigest, HrCopilot, AiBrief, Toast …), `lib/` (dates, roles, notify, leaveOverlap, insights, ai, csv, push …).

**Routes** (`App.tsx`): `/` Dashboard · `/attendance` · `/leaves` · `/comp-off` · `/calendar` · `/holidays` · `/appreciations` · `/profile` · `/employees`; unknown paths redirect to `/`. Before routes render, `App` gates: loading → recovery link (`SetPassword`) → no session/profile (`Login`) → no app access (`Access restricted`) → `must_reset_password` (forced `SetPassword`).

**Notification delivery.** Server triggers insert rows into `notifications`; the bell subscribes to Realtime `INSERT` events filtered on `user_id`, also polls every 60 s, and shows a toast and (if permitted) a browser/device notification. A `push_subscriptions` table and `subscribePush()` exist for Web Push, but only activate when `VITE_VAPID_PUBLIC_KEY` is set; no server-side sender is part of this repo.

---

## 4. Database schema reference

All tables are in `public`, RLS-enabled. Role tiers: **Admin** = `hr_admin, admin, org_admin, super_admin`; **Manager** = `hr_manager, manager, team_lead`; everything else (`employee`, `recruiter`) = Employee.

### 4.1 `organizations` (shared)
| Column | Notes |
|---|---|
| `id` uuid PK | tenant id |
| `name` | shown in sidebar |
| `timezone` text NOT NULL default `'Asia/Kolkata'` | added by PulsePilot; validated by trigger `trg_validate_org_timezone` against `pg_timezone_names` |

### 4.2 `team_members` (shared; PulsePilot columns marked ★)
`id` (= `auth.users.id`), `organization_id`, `email`, `full_name`, `role` (CHECK allows `super_admin, admin, org_admin, hr_admin, hr_manager, manager, team_lead, recruiter, employee`), `designation`, `is_active`, `must_reset_password`, `allowed_apps`, `auth_user_id`, `is_super_admin`, `phone`, `location`, `bio`,
★ `date_of_birth`, ★ `joining_date`, ★ `casual_leave_balance` (default 12), ★ `sick_leave_balance` (6), ★ `earned_leave_balance` (15), ★ `comp_off_balance` (0), ★ `reporting_manager_id` → `team_members(id)` (ON DELETE SET NULL).
Indexes: `team_members_reporting_manager_idx (reporting_manager_id)`.
Triggers: `trg_guard_team_member_protected` (BEFORE UPDATE), `trg_guard_team_member_insert` (BEFORE INSERT), `trg_log_balance_change` (AFTER UPDATE of the four balance columns).

### 4.3 `attendance_logs`
`id`, `organization_id` → organizations, `employee_id` → team_members, `work_date` date (default `org_today()`), `check_in_at` timestamptz, `check_out_at`, `total_hours` numeric(5,2), `status` ∈ `Present | Half Day | Late | Absent | On Leave | Weekend Work`.
**UNIQUE `(employee_id, work_date)`** (one row per person per day). Index `attendance_logs_org_idx`.
Triggers: `trg_guard_attendance_write`, `trg_notify_attendance`.

### 4.4 `leave_requests`
`id`, `organization_id`, `employee_id`, `leave_type` ∈ `Casual | Sick | Earned | Comp Off | Unpaid`, `start_date`, `end_date` (CHECK ≥ start), `days_count` numeric (live name; initial migration says `days`), `reason`, `status` ∈ `Pending | Approved | Rejected | Cancelled`, `reviewed_by` → team_members, `reviewed_at`, `created_at`.
Indexes: `leave_requests_org_idx (organization_id)`, `leave_requests_employee_dates_idx (employee_id, start_date, end_date)`.
Triggers: `trg_guard_leave_overlap` (BEFORE INSERT/UPDATE), `trg_notify_leave_request` (AFTER INSERT), `trg_notify_leave_decision` (AFTER UPDATE of status).

### 4.5 `comp_off_requests`
`id`, `organization_id`, `employee_id`, `worked_date`, `reason`, `status` ∈ `Pending | Approved | Rejected`, `days_earned` (live; credited on approval), `reviewed_by`, `reviewed_at`, `created_at`. Index `comp_off_requests_org_idx`.
Triggers: `trg_notify_comp_off_request`, `trg_notify_comp_off_decision`.

### 4.6 `attendance_regularization_requests`
`id`, `organization_id`, `employee_id`, `attendance_log_id` → attendance_logs (SET NULL), `work_date`, `requested_check_in_at`, `requested_check_out_at` (CHECK out ≥ in), `reason` NOT NULL, `status` ∈ `Pending | Approved | Rejected`, `reviewed_by`, `reviewed_at`, `reviewer_notes`, `created_at`.
Indexes: `att_reg_org_idx`; **partial UNIQUE `att_reg_one_pending (employee_id, work_date) WHERE status='Pending'`** (one open request per day).

### 4.7 `appreciations`
Live columns: `id`, `organization_id`, `sender_id`, `receiver_id`, `category` (stores the display label: `High Five`, `Teamwork`, `Innovation`, `Customer Hero`, `Ownership`), `message`, `created_at`. (Initial migration used `from_user/to_user/kind`; `20261221110000` and the hardening migration moved to the live names.) Trigger `trg_notify_appreciation` notifies the receiver.

### 4.8 `flash_news` (announcements)
`id`, `organization_id`, `title`, `content` (live; initial migration says `body`), `is_active` (archive = set false), `created_by`, `created_at`. Trigger `trg_notify_flash_news` notifies all other active members.

### 4.9 `notifications`
`id`, `organization_id`, `user_id` → team_members, `title`, `message`, `link`, `is_read`, `created_at`. Index `notifications_user_idx (user_id, created_at DESC)`. Added to `supabase_realtime` publication. Clients may **only** flip `is_read` (column-level `GRANT UPDATE (is_read)`).

### 4.10 `leave_balance_logs` (audit trail)
`id`, `org_id`, `team_member_id`, `balance_type` ∈ `casual | sick | earned | comp_off`, `delta`, `previous_balance`, `new_balance`, `reason` ∈ `leave_approved | comp_off_credited | manual_adjustment`, `reference_id` (request id), `changed_by` (`auth.uid()` or NULL for service role), `created_at`. Index `leave_balance_logs_member_idx (org_id, team_member_id, created_at DESC)`.

### 4.11 Supporting tables
`holiday_calendar` (`organization_id`, `holiday_date`, `name`, `description`; UNIQUE `(organization_id, holiday_date)`) · `push_subscriptions` (`user_id`, `endpoint` UNIQUE, `p256dh`, `auth`; own-rows policy).

### 4.12 Relationships
```
organizations 1─* team_members 1─* attendance_logs
                       │ ├─* leave_requests ──(decide_leave)──► team_members.*_balance ──trigger──► leave_balance_logs
                       │ ├─* comp_off_requests ─(decide_comp_off)─► team_members.comp_off_balance
                       │ ├─* attendance_regularization_requests ─(decide_regularization)─► attendance_logs (upsert)
                       │ ├─* appreciations (sender_id, receiver_id)
                       │ ├─* notifications (user_id)
                       │ └── reporting_manager_id ─► team_members (self)
                       ├─* flash_news   ├─* holiday_calendar
```

---

## 5. Security & data-integrity model

Source: `20261222100000_prelaunch_rls_hardening.sql`, `20261222110000_leave_balance_logs.sql`, `20261222200000_leave_privacy_org_tz_trigger.sql`, and the `decide_*` migrations.

### 5.1 Tenant isolation — per-command RLS
The blanket "ALL … org only" policies were replaced with **one policy per command** (`FOR SELECT / INSERT / UPDATE / DELETE`), all `TO authenticated`, all anchored on `organization_id = current_user_org_id()`:

| Table | SELECT | INSERT | UPDATE | DELETE |
|---|---|---|---|---|
| `team_members` | own org, or self, or platform super admin | admin in own org | self, or admin in own org | admin in own org, never self |
| `leave_requests` | **own rows, admins, `hr_manager`, or the employee's reporting manager (unassigned employee → any manager/admin)** | self only, `status='Pending'` | revoked (RPC only) | revoked |
| `comp_off_requests` | own, or manager/admin | self, `Pending` | revoked | revoked |
| `attendance_regularization_requests` | own, or manager/admin | self, `Pending` | revoked | revoked |
| `attendance_logs` | org | self | self, or admin | revoked |
| `appreciations` | org | `sender_id = auth.uid()`, receiver ≠ self and in same org | revoked | revoked |
| `flash_news` | org | admin | admin | admin |
| `notifications` | own rows | target must be a member of caller's org | `is_read` only, own rows | none (DELETE grant revoked by hardening) |
| `holiday_calendar` | org | admin | admin | admin |
| `leave_balance_logs` | own rows, or Admin/`hr_manager` | none | none | none (service_role only) |

Additional table-level hardening: `anon` has **no** privileges on any PulsePilot table; `TRUNCATE/REFERENCES/TRIGGER` revoked from `authenticated` (TRUNCATE bypasses RLS); `UPDATE/DELETE` revoked on request tables and appreciations.

**Cross-tenant leak fixed:** `team_leaves_between()` originally had no organization filter; it now filters `lr.organization_id = current_user_org_id()` and only returns `Approved` rows.

All helper functions pin `search_path = public` and `EXECUTE` is revoked from `public, anon`.

### 5.2 `team_members` self-escalation guard
`guard_team_member_protected_columns()` (BEFORE UPDATE, only for `current_user IN ('authenticated','anon')`; service role and definer RPCs pass through):
- Changing `organization_id`, `is_super_admin`, `auth_user_id` → platform super admin only.
- Changing `role`, any of the four balances, `reporting_manager_id`, `is_active`, `allowed_apps`, `email` → in-org admin (or super admin) only. So an employee can edit their own phone/location/bio but **cannot** promote themselves or top up their leave balance.
- Granting `super_admin` → platform super admin only.
- `reporting_manager_id` must belong to the same organization.
- `guard_team_member_insert()` prevents admins minting super admins.

### 5.3 Leave reason privacy
`leave_requests` is no longer org-readable (see 5.1). Colleague-facing "who's out" views never read the table directly: the Dashboard **Who's out today** card, the **Team Calendar**, and the **Daily Digest** RecruPilot-coverage check all call `team_leaves_between(p_from, p_to)` — a `SECURITY DEFINER` function that returns `id, user_id, employee_id, employee_name, leave_type, start_date, end_date, days_count, status` for **Approved** leave in the caller's org and **no `reason` column**.

### 5.4 Idempotent, authorised decisions — `FOR UPDATE`
`decide_leave`, `decide_comp_off` and `decide_regularization` all:
1. Resolve the caller from `auth.uid()` (must be an active `team_members` row).
2. `SELECT … FOR UPDATE` the request row (scoped to the caller's org) → concurrent double-clicks serialise.
3. Raise **`Request already decided`** if status ≠ Pending (so a retry or a race cannot double-deduct or double-credit).
4. Authorise: Admin tier always; otherwise the employee's **reporting manager**; or, if the employee has no reporting manager, any Manager-role user.
5. Self-approval block: raises **`You cannot decide your own request`** — except that an Admin may decide their own request only when they are the **sole active admin** in the org.
6. `decide_leave` additionally deducts the balance with a guarded `UPDATE … WHERE balance >= days` → **`Insufficient <type> balance`** if short; `Unpaid` deducts nothing; unknown types raise.
7. `decide_regularization` upserts the `attendance_logs` row (`ON CONFLICT (employee_id, work_date)`), recomputing `total_hours` and setting `status='Present'`.

### 5.5 Overlap and duplicate guards
- **Leave overlap** — `guard_leave_overlap()` takes `pg_advisory_xact_lock` per employee and rejects any new/changed Pending/Approved range that intersects another Pending/Approved range of the same employee (`errcode 23P01`: *"You already have a pending or approved leave request overlapping these dates"*). The client pre-checks the same rule (`findLeaveOverlap`) and greys out booked days in the date picker.
- **Check-in** — UNIQUE `(employee_id, work_date)`; `guard_attendance_write()` forces `check_in_at := now()` and `work_date := org_today(org)` on insert (client clock/date is never trusted), forbids changing identity/check-in after insert (except admins), and rejects check-out before check-in.
- **Regularization** — partial unique index allows one Pending request per employee per day.

### 5.6 `leave_balance_logs` audit trail
An `AFTER UPDATE` trigger on `team_members` writes one row **per changed balance column**, in the same transaction, for *every* writer (RPC, admin edit, service role). RPCs tag the change via transaction-local settings (`pulsepilot.balance_reason`, `pulsepilot.balance_ref`); untagged changes are recorded as `manual_adjustment`. The table is read-only to clients (employees see their own rows; Admin/`hr_manager` see the org's).

### 5.7 Known considerations (not changed by this task)
- **Groq key is server-side only.** The `ai-proxy` Edge Function (`supabase/functions/ai-proxy`) reads `GROQ_API_KEY` from Supabase secrets, verifies the caller's JWT and active `team_members` row, resolves the model and calls Groq. The browser never sees the key (no `VITE_GROQ_*` variable exists). Set it with `supabase secrets set GROQ_API_KEY=<key> --project-ref mjxzxoudehqnreblheda` and deploy with `supabase functions deploy ai-proxy --project-ref mjxzxoudehqnreblheda`.
- **Approval queues:** Leaves → Pending approvals, Attendance → Regularization approvals and the Dashboard attention counts are shown to Managers **and** Admin-tier roles (`isApproverRole` in `lib/roles.ts`), matching Comp-Off and the DB RLS policies.
- Regularization notifications (and their decisions) are inserted **client-side** by `lib/notify.ts` and are not routed to the reporting manager; leave/comp-off/attendance/announcement/appreciation notifications are server triggers.
- There is no UI to cancel a leave (the `Cancelled` status exists), to edit balances, or to assign a reporting manager; these are SQL/dashboard operations (see the User Manual, §14).

---

## 6. Timezone architecture

- **Source of truth:** `organizations.timezone` (IANA name, default `Asia/Kolkata`, validated on write).
- **Server "today":** `org_today(org)` returns `(now() AT TIME ZONE org.timezone)::date`; it is the column default for `attendance_logs.work_date` and is forced onto every client insert by `guard_attendance_write()`.
- **Client:** `AuthContext.loadProfile()` reads `organizations(name, timezone)` after login and calls `setOrgTz()` (`lib/dates.ts`). `todayYmd()` formats "today" with `Intl.DateTimeFormat('en-CA', { timeZone: orgTz })`. An empty or invalid zone falls back to `DEFAULT_ORG_TZ = 'Asia/Kolkata'`. Work dates are never derived from UTC.
- **Notification text:** `notify_attendance()` looks up the org's timezone (`coalesce(o.timezone,'Asia/Kolkata')`) and renders the check-in/out time with `to_char(… AT TIME ZONE tz, 'HH12:MI AM')` (previously hard-coded to Asia/Kolkata).
- **What is *not* org-zone:** clock times in tables (`fmtTime`) and the live timer use the browser's local zone; the Dashboard greeting date and the weekend "missing check-in" nudge use the browser date. The authoritative `work_date` is always the server's.

---

## 7. Edge Functions & CI/CD

### 7.1 Edge Functions (`supabase/functions`)
| Function | Purpose | Auth / rules |
|---|---|---|
| `invite-member` | Creates the auth user (`inviteUserByEmail`), sets a temp password (provided or generated, 12 chars + `#9`), upserts the `team_members` row with `must_reset_password = true`. Returns `{ member, tempPassword, emailSent, status }`. | Validates the caller's JWT; caller must be an Admin-tier, active member. Role must be one of `hr_admin, hr_manager, recruiter, admin, manager, employee, team_lead`. Rejects duplicate email (409). Rolls back the auth user if the profile upsert fails. Service-role client. |
| `complete-password-reset` | Sets a new password (min 8 chars) via `auth.admin.updateUserById` and clears `must_reset_password`. Shared with RecruPilot. | Validates the caller's JWT; acts only on that user. |
| `send-push` | Web Push delivery. Target of a Database Webhook on `INSERT` into `public.notifications`; looks up the recipient's `push_subscriptions` (`user_id`, `endpoint`, `p256dh`, `auth`), sends `{ title, body, url }` (from `title`, `message`, `link`) via `npm:web-push` (incl. `web.push.apple.com`), deletes subscriptions that return 404/410, logs status codes only. | Deployed `--no-verify-jwt` (webhook caller). Secrets: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`; optional `WEBHOOK_SECRET` checked against the `x-webhook-secret` header. Frontend needs `VITE_VAPID_PUBLIC_KEY`. |

Service worker: `apps/web/src/sw.ts` (vite-plugin-pwa `injectManifest`) handles precache, `push` (shows notification) and `notificationclick` (focus/open URL). On iOS, push only works from a Home Screen PWA after a user tap grants permission.

CORS helper: `_shared/cors.ts`. The Employees page maps tiers to stored roles via `INVITE_ROLE` (Employee→`recruiter`, Manager→`hr_manager`, Admin→`hr_admin`).

### 7.2 CI — `.github/workflows/smoke.yml`
- **Triggers:** `workflow_dispatch` (optional `grep` regex input) and `deployment_status` — runs only when a **Production** deployment reports `success`.
- **Job:** `ubuntu-latest`, 20-min timeout; Node 22 with npm cache; `npm ci`; removes the Microsoft apt source (it returns 403 and breaks `apt-get update`); installs Chromium with deps; runs `npx playwright test tests/smoke.spec.ts` against `https://pulsepilot-app.vercel.app`.
- **Secrets:** `EMP_EMAIL/PASSWORD`, `MGR_EMAIL/PASSWORD`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`; optional `ADMIN_EMAIL/PASSWORD` (otherwise a temporary `[SMOKE-TEST] Admin` is provisioned via service role and removed afterwards).
- On failure the Playwright HTML report is uploaded (14-day retention).

### 7.3 The 24-step smoke suite (`apps/web/tests/smoke.spec.ts`)
Each step is an **independent** test (one worker, no retries; a failure never skips later steps; prerequisites are seeded through the API; all `[SMOKE-TEST]` data is cleaned up and the worker state is persisted in a temp file because Playwright restarts workers after a failure).

| # | Step |
|---|---|
| 1–8 | Auth & Session · Apply Leave · Manager Notification · Approve Leave · Employee Notification & Balance · Team Calendar · Monthly CSV Export · Admin: Post Announcement (DB notification, Bell, Dashboard) |
| 9 | Manager: Apply Leave |
| 10–15 | Employee: Apply Comp-Off · High-Five · Check-In · Check-Out · Submit Regularization · Update Profile |
| 16–21 | Manager: the same six flows |
| 22–24 | Manager Bell → Approve Employee Leave · Comp-Off · Regularization |

**Unbooked-weekday fixtures.** Because the overlap guard rejects a second Pending/Approved leave on the same day, the suite never assumes a fixed date: `firstUnbookedWeekday(employeeId)` queries the person's existing Pending/Approved leaves and returns the first weekday in the next 120 weekdays with no booking (per person — the Manager's leave uses the *manager's own* first free day). The result is persisted so a worker restart reuses the same date. Every UI action also asserts its success toast.

---

## 8. How it was built & current status

**Migration history (15 files, applied in order):**
1. `…17100000_pulsepilot` — core tables, tier helpers, first RLS, first `decide_*` RPCs
2. `…17200000_attendance_regularization` — regularization table + `decide_regularization`
3. `…17300000_notifications_calendar` — `notifications`, `team_leaves_between`
4. `…18100000_push_subscriptions` — Web Push table + Realtime
5. `…18200000_leave_request_notifications` — first leave-request trigger
6. `…18300000_server_side_notification_triggers` — SECURITY DEFINER fan-out for every event
7. `…20100000_notifications_grants` — fixes 403 on `notifications`
8. `…20200000_manager_routing_notifications` — `reporting_manager_id`, routing rule, high-five trigger
9. `…20300000_leave_notification_days_format` — "1d" not "1.0d"
10. `…20400000_fix_decide_leave` — production-schema `decide_leave` with authz + idempotency
11. `…21100000_create_decide_comp_off_and_regularization` — same for comp-off/regularization
12. `…21110000_fix_appreciation_trigger_columns` — `sender_id/receiver_id`
13. `…22100000_prelaunch_rls_hardening` — per-command RLS, column guard, org timezone, overlap/attendance guards
14. `…22110000_leave_balance_logs` — audit trail
15. `…22200000_leave_privacy_org_tz_trigger` — reason privacy, org-timezone `notify_attendance()`

**Milestones**
- Lint and build run clean (`npm run lint`, `npm run build` — `tsc -b && vite build`).
- 15 migrations authored and synced to the Supabase project.
- Security-hardening pass: tenant isolation fix, privilege-escalation guard, immutable requests, reason privacy.
- 24/24 green post-deploy smoke suite with self-cleaning fixtures.

**Known manual-only scope**
- **User onboarding** — the Employees page can invite (Edge Function) but there is no bulk import, no deactivate/reactivate UI, no role-change UI.
- Balance adjustments, reporting-manager assignment, organization timezone changes, and audit-trail inspection are done in the Supabase SQL editor / dashboard.
- Web Push delivery to closed browsers requires a separate sender (not in this repo).

> The "0 errors" lint/build and "24/24 green" statements reflect the project's reported status; this documentation task did not re-run them.
