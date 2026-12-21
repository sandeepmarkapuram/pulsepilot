/* eslint-disable @typescript-eslint/no-explicit-any */
import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * PulsePilot transactional smoke suite (Employee + Manager): each step is an INDEPENDENT test (a failure never skips later steps; missing prerequisites are seeded through the API), with guaranteed Supabase cleanup.
 * Required env: EMP_EMAIL EMP_PASSWORD MGR_EMAIL MGR_PASSWORD SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY
 * Optional env: BASE_URL (default https://pulsepilot-app.vercel.app)
 *   ADMIN_EMAIL ADMIN_PASSWORD  -> use an existing Admin account (otherwise a temporary "[SMOKE-TEST] Admin" is provisioned via the service role and removed in afterAll)
 *   MAILSLURP_API_KEY  -> real invite-email check through a temporary MailSlurp inbox per invite (deleted in afterAll)
 *   If it is not set the real inbox check is skipped (the invite is still verified through the Supabase Admin API).
 */
const REQUIRED = ['EMP_EMAIL', 'EMP_PASSWORD', 'MGR_EMAIL', 'MGR_PASSWORD', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] as const;
const env = Object.fromEntries(REQUIRED.map((k) => [k, process.env[k] ?? ''])) as Record<(typeof REQUIRED)[number], string>;
const TAG = '[SMOKE-TEST]';

type Row = Record<string, any>;
const STATE_FILE = join(tmpdir(), 'pulsepilot-smoke-state.json');
// Playwright restarts the worker after any failed test (re-running beforeAll/afterAll), so the pre-test snapshot lives in a file.
interface State { original: Row; manager: Row | null; attendance: Row[]; runId: string; startedAt: string }
let db: SupabaseClient;
let state: State;
let managerId: string | null = null;
const issues: string[] = [];

function watch(page: Page, who: string) {
  page.on('console', (m) => { if (m.type() === 'error') issues.push(`[${who}] console error: ${m.text()}`); });
  page.on('pageerror', (e) => issues.push(`[${who}] uncaught exception: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400) issues.push(`[${who}] HTTP ${r.status()} ${r.request().method()} ${r.url().split('?')[0]}`); });
  page.on('requestfailed', (r) => issues.push(`[${who}] request failed ${r.method()} ${r.url().split('?')[0]}: ${r.failure()?.errorText}`));
}

async function login(page: Page, email: string, password: string) {
  await page.goto('/');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  // On mobile viewports the nav is a drawer, so accept the notification bell as proof of login too.
  await expect(page.getByRole('link', { name: 'My Profile' }).or(page.getByRole('button', { name: 'Notifications' })).first()).toBeVisible({ timeout: 30_000 });
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** The field wrapper (label + trigger button + popover) for a DatePickerField. */
const field = (page: Page, label: string) => page.getByText(label, { exact: true }).locator('xpath=..');
/** Open a DatePickerField, navigate to the month of `date`, and return that day's button. */
async function openDay(page: Page, label: string, date: Date, dir: 'next' | 'prev' = 'next') {
  const f = field(page, label);
  if (!(await f.getByRole('grid').isVisible())) await f.getByRole('button', { expanded: false }).click();
  const day = f.getByRole('button', { name: new RegExp(`${MONTHS[date.getMonth()]} ${date.getDate()}(st|nd|rd|th)?, ${date.getFullYear()}`) });
  for (let i = 0; i < 24 && !(await day.isVisible()); i++) await f.getByRole('button', { name: new RegExp(`${dir === 'prev' ? 'previous' : 'next'} month`, 'i') }).click();
  await expect(day).toBeVisible();
  return day;
}
const pickDay = async (page: Page, label: string, date: Date) => (await openDay(page, label, date)).click();

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function nextWeekday(): Date { const d = new Date(); while ([0, 6].includes(d.getDay())) d.setDate(d.getDate() + 1); return d; }
const badgeCount = async (page: Page) => {
  const t = (await page.getByRole('button', { name: 'Notifications' }).locator('span').textContent({ timeout: 2000 }).catch(() => null))?.trim();
  return t ? (t === '99+' ? 100 : Number(t)) : 0;
};


const reasonText = () => `${TAG} e2e ${state.runId}`;
const leaveDate = nextWeekday();
const leaveKey = ymd(leaveDate);

/** Employee-facing and manager-facing logged-in pages, created lazily once per worker; a login failure is reported by every step with the exact reason. */
let sessions: Promise<{ ep: Page; mp: Page; ctxs: BrowserContext[] }> | null = null;
function getSessions(browser: Browser) {
  sessions ??= (async () => {
    const ectx = await browser.newContext(); const mctx = await browser.newContext();
    const ep = await ectx.newPage(); const mp = await mctx.newPage();
    watch(ep, 'employee'); watch(mp, 'manager');
    await login(ep, env.EMP_EMAIL, env.EMP_PASSWORD);
    await login(mp, env.MGR_EMAIL, env.MGR_PASSWORD);
    return { ep, mp, ctxs: [ectx, mctx] };
  })();
  return sessions;
}

async function pendingLeaves() {
  const { data, error } = await db.from('leave_requests').select('id,status').eq('employee_id', state.original.id).like('reason', `%${TAG}%`);
  if (error) throw new Error(`leave_requests query failed: ${error.message}`);
  return data ?? [];
}
/** Prerequisite seeding: if the UI "Apply Leave" step failed, insert the leave through the API so later steps still run. */
async function ensureLeave() {
  const rows = await pendingLeaves();
  if (rows.length) return rows[0];
  const e = state.original;
  const { data, error } = await db.from('leave_requests').insert({ employee_id: e.id, organization_id: e.organization_id, leave_type: 'Casual', start_date: leaveKey, end_date: leaveKey, days_count: 1, reason: reasonText() }).select('id,status').single();
  if (error) throw new Error(`could not seed leave via API: ${error.message}`);
  return data;
}
/** Prerequisite seeding: mark the leave Approved through the API (status only; the balance is NOT touched so step 5 still reports the app's real behaviour). */
async function ensureApproved() {
  const l = await ensureLeave();
  if (l.status === 'Approved') return;
  const { error } = await db.from('leave_requests').update({ status: 'Approved', reviewed_at: new Date().toISOString() }).eq('id', l.id);
  if (error) throw new Error(`could not seed approval via API: ${error.message}`);
}

// ───────────────────────── Extended-flow helpers (Admin / Employee / Manager) ─────────────────────────
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const oneLine = (e: unknown) => String((e as Error)?.message ?? e).replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'), '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 2).join(' ').slice(0, 380);
/** Runs every step even when an earlier one failed, then throws ONE single-line error naming each failed step. */
function checker() {
  const fails: string[] = [];
  return {
    async step(name: string, fn: () => Promise<unknown>) { try { await fn(); } catch (e) { fails.push(`${name}: ${oneLine(e)}`); } },
    done() { if (fails.length) throw new Error(fails.join(' ;; ')); },
  };
}
const note = (description: string) => { test.info().annotations.push({ type: 'note', description }); console.log(`[note] ${description}`); };
/** Waits for a success toast; on failure reports every toast/alert that WAS on screen (e.g. the app's own error toast) as the exact reason. */
async function expectToast(page: Page, re: RegExp, label: string, timeout = 10_000) {
  const seen = new Set<string>(); const end = Date.now() + timeout;
  while (Date.now() < end) {
    const texts = await page.locator('[role=status],[role=alert]').allTextContents().catch(() => [] as string[]);
    for (const t of texts.map((x) => x.trim()).filter(Boolean)) { if (re.test(t)) return; seen.add(t); }
    await page.waitForTimeout(150);
  }
  throw new Error(`no ${label} toast; on screen: ${JSON.stringify([...seen]).slice(0, 300)}`);
}
const alertTexts = async (page: Page) => JSON.stringify((await page.locator('[role=alert]').allTextContents().catch(() => [] as string[])).map((x) => x.trim()).filter(Boolean)).slice(0, 300);
const SMOKE_PW = () => `Smk!${state.runId}aA1`;
const INBOX_DOMAIN = () => process.env.SMOKE_INBOX_EMAIL_DOMAIN || 'smoke.invalid'; // only for non-invite temp users; invite emails use a MailSlurp inbox
const smokeEmail = (label: string, domain = INBOX_DOMAIN()) => `smoke-test+${label}-${state.runId}@${domain}`;
const SKIP_INBOX_NOTE = 'Skipped real inbox check (RUN_EMAIL_SMOKE!=true or MAILSLURP_API_KEY not set) — verified via Supabase Admin API';

type Actor = { page: Page; row: Row; other: Row };
async function actor(browser: Browser, who: 'Employee' | 'Manager'): Promise<Actor> {
  const { ep, mp } = await getSessions(browser);
  if (!state.manager) throw new Error(`Manager row not found in team_members for ${env.MGR_EMAIL}`);
  return who === 'Employee' ? { page: ep, row: state.original, other: state.manager } : { page: mp, row: state.manager, other: state.original };
}

/** Admin session: ADMIN_EMAIL/ADMIN_PASSWORD when provided, otherwise a temporary "[SMOKE-TEST] Admin" provisioned through the service role. */
let adminSession: Promise<{ ap: Page; ctx: BrowserContext; id: string | null; provisioned: boolean }> | null = null;
function getAdmin(browser: Browser) {
  adminSession ??= (async () => {
    let email = process.env.ADMIN_EMAIL ?? ''; let pw = process.env.ADMIN_PASSWORD ?? ''; let id: string | null = null; let provisioned = false;
    if (!email || !pw) { pw = SMOKE_PW(); const u = await createTempUser('admin', 'Admin', 'hr_admin', pw); email = u.email; id = u.id; provisioned = true; }
    const ctx = await browser.newContext(); const ap = await ctx.newPage(); watch(ap, 'admin');
    await login(ap, email, pw);
    return { ap, ctx, id, provisioned };
  })();
  return adminSession;
}

/** Creates a confirmed auth user + team_members row (cloned from the smoke employee row so every NOT NULL column is satisfied). */
async function createTempUser(label: string, display: string, role: string, password: string, email = smokeEmail(label)): Promise<{ id: string; email: string }> {
  const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `${TAG} ${display} ${state.runId}` } });
  if (error || !data.user) throw new Error(`could not create temp user ${email}: ${error?.message}`);
  const id = data.user.id;
  const row: Row = { ...state.original, id, email, full_name: `${TAG} ${display} ${state.runId}`, role, designation: TAG, reporting_manager_id: null, must_reset_password: false, is_active: true, phone: null, location: null, bio: null };
  for (const k of ['user_id', 'auth_user_id', 'auth_id']) if (k in row) row[k] = id;
  const ins = await db.from('team_members').insert(row);
  if (ins.error) { await db.auth.admin.deleteUser(id); throw new Error(`could not insert team_members row for ${email}: ${ins.error.message}`); }
  return { id, email };
}
async function findAuthUser(email: string) {
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(`auth.admin.listUsers failed: ${error.message}`);
    const hit = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (hit) return hit;
    if (data.users.length < 1000) return null;
  }
  return null;
}
async function removeUserByEmail(email: string) {
  const { data } = await db.from('team_members').select('id').ilike('email', email);
  for (const m of data ?? []) {
    await db.from('notifications').delete().eq('user_id', m.id);
    const del = await db.from('team_members').delete().eq('id', m.id);
    if (del.error) throw new Error(`delete team_members ${email}: ${del.error.message}`);
  }
  const u = await findAuthUser(email);
  if (u) { const { error } = await db.auth.admin.deleteUser(u.id); if (error) throw new Error(`auth.admin.deleteUser ${email}: ${error.message}`); }
}
/** Every [SMOKE-TEST] user (by name) and smoke-test+ auth user, including leftovers from aborted runs. */
async function removeAllSmokeUsers() {
  const emails = new Set<string>();
  const { data } = await db.from('team_members').select('email').like('full_name', `${TAG}%`);
  for (const m of data ?? []) emails.add(m.email);
  for (let page = 1; page <= 20; page++) {
    const { data: l } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    for (const u of l?.users ?? []) if (u.email?.startsWith('smoke-test+')) emails.add(u.email);
    if ((l?.users.length ?? 0) < 1000) break;
  }
  for (const e of emails) await removeUserByEmail(e);
}

const MS_API = 'https://api.mailslurp.com';
const msHeaders = () => ({ 'x-api-key': process.env.MAILSLURP_API_KEY ?? '' });
const mailslurpInboxes: string[] = [];

/** Creates a temporary MailSlurp inbox only when RUN_EMAIL_SMOKE=true and MAILSLURP_API_KEY is set; otherwise returns null (with a skip note). */
async function createMailslurpInbox(): Promise<{ id: string; emailAddress: string } | null> {
  if (process.env.RUN_EMAIL_SMOKE !== 'true') { note('MailSlurp skipped: RUN_EMAIL_SMOKE != true — verifying via Supabase Admin API / tempPassword login'); return null; }
  if (!process.env.MAILSLURP_API_KEY) { note('MailSlurp skipped: MAILSLURP_API_KEY not set — falling back to Supabase Admin API check'); return null; }
  const r = await fetch(`${MS_API}/inboxes`, { method: 'POST', headers: msHeaders() });
  if (!r.ok) throw new Error(`MailSlurp create inbox failed: HTTP ${r.status}`);
  const j: any = await r.json();
  mailslurpInboxes.push(j.id);
  return { id: j.id, emailAddress: j.emailAddress };
}

type InviteMail = { subject: string; from: string; link: string };
const redact = (u: string) => { const x = new URL(u); return `${x.host}${x.pathname} (query params redacted: ${[...x.searchParams.keys()].join(',')})`; };

/** Waits for the invite email in the MailSlurp inbox; throws loudly (no fallback) on any MailSlurp problem. Logs inbox/subject/from/link milestones. */
async function checkInviteInbox(inboxId: string, email: string): Promise<InviteMail> {
  const r = await fetch(`${MS_API}/waitForLatestEmail?inboxId=${encodeURIComponent(inboxId)}&timeout=60000&unreadOnly=true`, { headers: msHeaders() });
  if (r.status === 401 || r.status === 403) throw new Error(`MailSlurp auth failed (${r.status}) — check MAILSLURP_API_KEY`);
  if (!r.ok) throw new Error(`no invite email arrived for ${email} within 60s (MailSlurp HTTP ${r.status})`);
  const m: any = await r.json();
  const subject = String(m.subject ?? ''); const from = String(m.from ?? '');
  if (!/invite/i.test(subject)) throw new Error(`invite email subject "${subject}" does not look like an invite`);
  const body = String(m.body ?? '').replace(/&amp;/g, '&').replace(/&#x3D;|&#61;/g, '=');
  const link = body.match(/https?:\/\/[^\s"'<>]*supabase\.co\/auth\/v1\/verify[^\s"'<>]*/i)?.[0];
  if (!link) throw new Error(`invite email "${subject}" has no https://<project>.supabase.co/auth/v1/verify link`);
  note(`MailSlurp inbox.emailAddress=${email}`); note(`MailSlurp email subject="${subject}"`); note(`MailSlurp email from=${from}`); note(`Invite link ${redact(link)}`);
  return { subject, from, link };
}

const compReason = (who: string) => `${TAG} comp-off ${who} ${state.runId}`;
const apprReason = (who: string) => `${TAG} high-five from ${who} ${state.runId}`;
const regReason = (who: string) => `${TAG} regularization ${who} ${state.runId}`;
const bellLeaveReason = () => `${TAG} bell leave ${state.runId}`;
/** nth weekday after `from` (n=1 → the next weekday strictly after it). */
function weekdayAfter(from: Date, n: number): Date { const d = new Date(from); for (let i = 0; i < n; i++) { do d.setDate(d.getDate() + 1); while ([0, 6].includes(d.getDay())); } return d; }

/** A past weekend day with no (non-rejected) comp-off request for the employee. */
async function freeCompOffDate(empId: string): Promise<Date> {
  const { data } = await db.from('comp_off_requests').select('worked_date,status').eq('employee_id', empId);
  const used = new Set((data ?? []).filter((r) => r.status !== 'Rejected').map((r) => String(r.worked_date).slice(0, 10)));
  for (let i = 1; i < 200; i++) { const d = new Date(); d.setDate(d.getDate() - i); if ([0, 6].includes(d.getDay()) && !used.has(ymd(d))) return d; }
  throw new Error('no free weekend day found for a comp-off request');
}
/** A past weekday (≥2 days back) with no attendance log and no regularization request for the employee. */
async function freeRegDate(empId: string): Promise<string> {
  const [logs, regs] = await Promise.all([db.from('attendance_logs').select('work_date').eq('employee_id', empId), db.from('attendance_regularization_requests').select('work_date').eq('employee_id', empId)]);
  const used = new Set([...(logs.data ?? []), ...(regs.data ?? [])].map((r) => String(r.work_date).slice(0, 10)));
  for (let i = 2; i < 120; i++) { const d = new Date(); d.setDate(d.getDate() - i); if (![0, 6].includes(d.getDay()) && !used.has(ymd(d))) return ymd(d); }
  throw new Error('no free past weekday found for a regularization request');
}

/** Prerequisite seeding (API/service role) so independent downstream checks still run when the UI step failed. */
async function ensureCompOff(who: 'Employee' | 'Manager', row: Row) {
  const { data } = await db.from('comp_off_requests').select('id,status').eq('employee_id', row.id).like('reason', `%${compReason(who)}%`);
  if (data?.length) { if (data[0].status !== 'Pending') await db.from('comp_off_requests').update({ status: 'Pending' }).eq('id', data[0].id); return data[0].id as string; }
  const ins = await db.from('comp_off_requests').insert({ employee_id: row.id, organization_id: row.organization_id, worked_date: ymd(await freeCompOffDate(row.id)), reason: compReason(who) }).select('id').single();
  if (ins.error) throw new Error(`could not seed comp-off via API: ${ins.error.message}`);
  return ins.data.id as string;
}
async function ensureReg(who: 'Employee' | 'Manager', row: Row) {
  const { data } = await db.from('attendance_regularization_requests').select('id,status').eq('employee_id', row.id).like('reason', `%${regReason(who)}%`);
  if (data?.length) { if (data[0].status !== 'Pending') await db.from('attendance_regularization_requests').update({ status: 'Pending' }).eq('id', data[0].id); return data[0].id as string; }
  const d = await freeRegDate(row.id);
  const ins = await db.from('attendance_regularization_requests').insert({ organization_id: row.organization_id, employee_id: row.id, work_date: d, requested_check_in_at: new Date(`${d}T09:30:00`).toISOString(), requested_check_out_at: new Date(`${d}T18:00:00`).toISOString(), reason: regReason(who), status: 'Pending' }).select('id').single();
  if (ins.error) throw new Error(`could not seed regularization via API: ${ins.error.message}`);
  return ins.data.id as string;
}
/** The app notifies approvers about regularizations client-side; if the UI step failed, mimic it so the bell → approve flow can still be checked. */
async function ensureRegNotification(row: Row) {
  const { count } = await db.from('notifications').select('id', { count: 'exact', head: true }).eq('user_id', state.manager!.id).eq('title', 'New regularization request').gte('created_at', state.startedAt).ilike('message', `%${row.full_name}%`);
  if (count) return;
  await db.from('notifications').insert({ organization_id: row.organization_id, user_id: state.manager!.id, title: 'New regularization request', message: `${row.full_name} requested attendance regularization.`, link: '/attendance' });
}
/** Open the bell on a fresh dashboard, click the newest notification matching `re`, and return after the redirect. */
async function clickBell(page: Page, re: RegExp, expectedPath: RegExp) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Notifications' }).click();
  const item = page.getByRole('button', { name: re }).first();
  await expect(item, `bell has no notification matching ${re}`).toBeVisible({ timeout: 20_000 });
  await item.click();
  await expect(page, `clicking the bell notification did not redirect to ${expectedPath}`).toHaveURL(expectedPath, { timeout: 10_000 });
}

test.beforeAll(async () => {
  const missing = REQUIRED.filter((k) => !env[k]);
  if (missing.length) throw new Error(`Missing environment variables: ${missing.join(', ')}`);
  db = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const today = ymd(new Date());
  const snapshotAttendance = async (ids: string[]) => ((await db.from('attendance_logs').select('*').in('employee_id', ids).eq('work_date', today)).data ?? []) as Row[];
  if (existsSync(STATE_FILE)) state = JSON.parse(readFileSync(STATE_FILE, 'utf8')); // worker restarted after a failed step
  else {
    const { data: emp, error } = await db.from('team_members').select('*').ilike('email', env.EMP_EMAIL).maybeSingle();
    if (error || !emp) throw new Error(`Employee row not found in team_members: ${error?.message ?? env.EMP_EMAIL}`);
    const { data: mgrRow } = await db.from('team_members').select('*').ilike('email', env.MGR_EMAIL).maybeSingle();
    state = { original: emp, manager: mgrRow ?? null, attendance: await snapshotAttendance([emp.id, ...(mgrRow ? [mgrRow.id] : [])]), runId: String(Date.now()), startedAt: new Date().toISOString() };
    writeFileSync(STATE_FILE, JSON.stringify(state)); // written BEFORE any data is created so cleanup always has the snapshot
  }
  console.log(`Snapshot: id=${state.original.id} casual=${state.original.casual_leave_balance} reporting_manager_id=${state.original.reporting_manager_id ?? '(none)'}`);
  const { data: mgr } = await db.from('team_members').select('id').ilike('email', env.MGR_EMAIL).maybeSingle();
  managerId = mgr?.id ?? null;
});

test.afterAll(async () => {
  for (const id of mailslurpInboxes) await fetch(`${MS_API}/inboxes/${id}`, { method: 'DELETE', headers: msHeaders() }).catch(() => {});
  if (sessions) { const s = await sessions.catch(() => null); await Promise.all((s?.ctxs ?? []).map((c) => c.close().catch(() => {}))); sessions = null; }
  if (adminSession) { const a = await adminSession.catch(() => null); await a?.ctx.close().catch(() => {}); adminSession = null; }
  if (!db || !state) return;
  const emp = state.original;
  const mgr = state.manager;
  const ids = [emp.id, ...(mgr ? [mgr.id] : [])];
  const errs: string[] = [];
  const run = async (label: string, p: PromiseLike<{ error: { message: string } | null }>) => { try { const { error } = await p; if (error) errs.push(`${label}: ${error.message}`); } catch (e) { errs.push(`${label}: ${e}`); } };
  await run('delete leave_requests', db.from('leave_requests').delete().in('employee_id', ids).like('reason', `%${TAG}%`));
  await run('delete comp_off_requests', db.from('comp_off_requests').delete().in('employee_id', ids).like('reason', `%${TAG}%`));
  await run('delete appreciations', db.from('appreciations').delete().like('message', `%${TAG}%`));
  await run('delete flash_news', db.from('flash_news').delete().like('title', `%${TAG}%`));
  // Regularizations: remove any attendance row an approval created for those dates, then the requests themselves.
  try {
    const { data: regs, error } = await db.from('attendance_regularization_requests').select('id,employee_id,work_date').in('employee_id', ids).like('reason', `%${TAG}%`);
    if (error) errs.push(`select regularizations: ${error.message}`);
    for (const r of regs ?? []) await run('delete regularization attendance row', db.from('attendance_logs').delete().eq('employee_id', r.employee_id).eq('work_date', r.work_date));
    await run('delete regularizations', db.from('attendance_regularization_requests').delete().in('employee_id', ids).like('reason', `%${TAG}%`));
  } catch (e) { errs.push(`regularization cleanup: ${e}`); }
  // Today's check-in rows: remove whatever the smoke run created, then put back what existed before the run.
  const today = ymd(new Date());
  await run('delete check-in rows', db.from('attendance_logs').delete().in('employee_id', ids).eq('work_date', today));
  if (state.attendance?.length) await run('restore attendance rows', db.from('attendance_logs').insert(state.attendance));
  await run('delete employee notifications', db.from('notifications').delete().eq('user_id', emp.id).gte('created_at', state.startedAt));
  // Managers (reporting manager or every manager under the fallback rule) received notifications that mention the employee.
  await run('delete approver notifications', db.from('notifications').delete().neq('user_id', emp.id).gte('created_at', state.startedAt).ilike('message', `%${emp.full_name}%`));
  await run('delete tagged notifications', db.from('notifications').delete().gte('created_at', state.startedAt).ilike('message', `%${TAG}%`));
  if (mgr) await run('delete manager-activity notifications', db.from('notifications').delete().neq('user_id', mgr.id).gte('created_at', state.startedAt).ilike('message', `%${mgr.full_name}%`));
  // Temporary users (invitees + provisioned admin), including leftovers from earlier aborted runs.
  try { await removeAllSmokeUsers(); } catch (e) { errs.push(`temp users: ${e}`); }
  for (const row of [emp, mgr]) {
    if (!row) continue;
    const keys = ['casual_leave_balance', 'sick_leave_balance', 'earned_leave_balance', 'comp_off_balance', 'phone', 'location', 'bio'].filter((k) => k in row);
    await run(`restore team_members ${row.email}`, db.from('team_members').update(Object.fromEntries(keys.map((k) => [k, row[k]]))).eq('id', row.id));
  }
  if (errs.length) throw new Error(`Cleanup FAILED (state file kept): ${errs.join('; ')}`);
  try { unlinkSync(STATE_FILE); } catch { /* already gone */ }
  console.log('Cleanup complete');
});

test('1. Auth & Session', async ({ browser }) => {
  const { ep, mp } = await getSessions(browser);
  await expect(ep.getByRole('button', { name: 'Notifications' })).toBeVisible();
  await expect(mp.getByRole('button', { name: 'Notifications' })).toBeVisible();
  expect(issues, `login produced errors: ${issues.join(' | ')}`).toHaveLength(0);
});

test('2. Apply Leave', async ({ browser }) => {
  const { ep } = await getSessions(browser);
  await ep.goto('/leaves');
  await ep.locator('select').selectOption('Casual');
  await pickDay(ep, 'From Date', leaveDate);
  await expect(field(ep, 'To Date').getByRole('button')).not.toHaveText('Select date');
  await expect(ep.getByText('1 working day(s)')).toBeVisible();
  await ep.locator('textarea').fill(reasonText());
  await ep.getByRole('button', { name: 'Submit request' }).click();
  await expect(ep.getByText('Leave applied successfully')).toBeVisible({ timeout: 10_000 });
  await expect(ep.getByRole('row', { name: /Casual.*Pending/ }).first()).toBeVisible({ timeout: 20_000 });
  await expect.poll(async () => (await pendingLeaves()).length, { timeout: 15_000 }).toBeGreaterThan(0);
});

test('3. Manager Notification', async ({ browser }) => {
  const { mp } = await getSessions(browser);
  await ensureLeave();
  const e = state.original;
  // Routing rule: reporting manager only, else every manager-role user.
  const expectedIds: string[] = e.reporting_manager_id ? [e.reporting_manager_id] : ((await db.from('team_members').select('id').eq('organization_id', e.organization_id).eq('is_active', true).in('role', ['manager', 'hr_manager', 'team_lead'])).data ?? []).map((m) => m.id);
  test.info().annotations.push({ type: 'routing', description: e.reporting_manager_id ? 'reporting manager only' : `fallback to all managers (${expectedIds.length})` });
  expect(managerId && expectedIds.includes(managerId), `test manager ${env.MGR_EMAIL} is not an expected recipient (expected ids: ${expectedIds.join(',') || 'none'})`).toBeTruthy();
  const { data: rows } = await db.from('notifications').select('id,user_id').eq('user_id', managerId!).eq('title', 'New leave request').gte('created_at', state.startedAt);
  expect(rows?.length ?? 0, 'DB: no "New leave request" notification row for the manager (trigger not firing / routing wrong)').toBeGreaterThan(0);
  await mp.goto('/');
  await expect.poll(() => badgeCount(mp), { timeout: 20_000, message: 'UI: unread badge on the manager bell did not show a count' }).toBeGreaterThanOrEqual(1);
  await mp.getByRole('button', { name: 'Notifications' }).click();
  await expect(mp.getByText('New leave request').first()).toBeVisible();
  await expect(mp.getByText(new RegExp(`${e.full_name}.*requested 1d Casual leave`)).first()).toBeVisible();
  await mp.getByRole('tab', { name: /Unread/ }).click();
  await expect(mp.getByText('New leave request').first()).toBeVisible();
  await mp.keyboard.press('Escape');
});

test('4. Approve Leave', async ({ browser }) => {
  const { mp } = await getSessions(browser);
  await ensureLeave();
  await mp.goto('/leaves'); // direct navigation: independent of the notification click
  const item = mp.getByRole('listitem').filter({ hasText: reasonText() });
  await expect(item).toBeVisible({ timeout: 20_000 });
  await item.getByRole('button', { name: 'Approve' }).click();
  await expect(mp.getByText('Leave approved successfully')).toBeVisible({ timeout: 10_000 });
  await expect(item).toHaveCount(0, { timeout: 20_000 });
  expect((await pendingLeaves())[0]?.status).toBe('Approved');
});

test('5. Employee Notification & Balance', async ({ browser }) => {
  const { ep } = await getSessions(browser);
  await ensureApproved();
  const expected = Number(state.original.casual_leave_balance) - 1;
  const { data } = await db.from('team_members').select('casual_leave_balance').eq('id', state.original.id).single();
  expect.soft(Number(data?.casual_leave_balance), 'DB casual balance after approval').toBe(expected);
  await ep.goto('/leaves');
  await ep.getByRole('button', { name: 'Notifications' }).click();
  await expect.soft(ep.getByText('Leave request approved').first(), 'employee bell shows approval').toBeVisible({ timeout: 20_000 });
  await ep.keyboard.press('Escape');
  await expect.soft(ep.locator('select option', { hasText: `Casual (${expected} left)` }), 'UI balance in leave type select').toHaveCount(1);
});

test('6. Team Calendar', async ({ browser }) => {
  const { ep } = await getSessions(browser);
  await ensureApproved();
  await ep.goto('/calendar');
  await ep.getByRole('button', { name: new RegExp(`^${leaveDate.getDate()}(\\s|$)`) }).click();
  await expect(ep.getByRole('listitem').filter({ hasText: state.original.full_name }).filter({ hasText: 'Casual' })).toBeVisible();
});

test('7. Monthly CSV Export', async ({ browser }) => {
  const { mp } = await getSessions(browser);
  await ensureApproved();
  await mp.goto('/attendance');
  const exportBtn = mp.getByRole('button', { name: 'Export Monthly CSV' });
  await expect(exportBtn).toBeEnabled({ timeout: 15_000 }); // enabled once the member directory has loaded
  const [dl] = await Promise.all([mp.waitForEvent('download'), exportBtn.click()]);
  expect(dl.suggestedFilename()).toMatch(/\.csv$/);
  const csv = readFileSync(await dl.path(), 'utf8');
  const line = csv.split(/\r?\n/).find((l) => l.includes(state.original.full_name) && l.includes('Leave: Casual') && l.includes(leaveKey));
  expect(line, `CSV has no approved Casual leave row for ${state.original.full_name} on ${leaveKey}. Leave rows present: ${JSON.stringify(csv.split(/\r?\n/).filter((l) => l.includes('Leave:')).slice(0, 5))}; ${csv.split(/\r?\n/).length} lines`).toBeTruthy();
  expect(line).toContain('Approved');
});

// ───────────────────────── Admin flows ─────────────────────────
test('8. Admin: Post Announcement', async ({ browser }) => {
  const title = `${TAG} Announcement ${state.runId}`;
  const c = checker();
  await c.step('admin posts announcement in UI + success toast', async () => {
    const { ap } = await getAdmin(browser);
    await ap.goto('/');
    await ap.getByPlaceholder('Headline').fill(title);
    await ap.getByPlaceholder('Details (optional)').fill('Automated smoke announcement - safe to ignore.');
    await ap.getByRole('button', { name: 'Post', exact: true }).click();
    await expectToast(ap, /Announcement posted successfully/, 'Announcement posted successfully');
  });
  // Fallback: if the UI post failed, insert through the API (DB trigger still notifies) so the recipient checks can run.
  const found = async () => ((await db.from('flash_news').select('id').eq('title', title)).data ?? []).length;
  await c.step('announcement row exists in flash_news', async () => { await expect.poll(found, { timeout: 15_000 }).toBeGreaterThan(0); });
  if (!(await found())) {
    // Production's flash_news columns differ from the migrations (no `body`, NOT NULL `content`), so try the known shapes.
    const org = state.original.organization_id; let lastErr = '';
    for (const extra of [{}, { content: title }, { body: title }]) { const ins = await db.from('flash_news').insert({ title, organization_id: org, ...extra }); if (!ins.error) { lastErr = ''; break; } lastErr = ins.error.message; }
    if (lastErr) await c.step('fallback seed of announcement via API', async () => { throw new Error(lastErr); });
  }
  const mgr = state.manager;
  await c.step('DB: "New announcement" notification created for the manager', async () => {
    expect(mgr, 'manager row missing').toBeTruthy();
    await expect.poll(async () => ((await db.from('notifications').select('id').eq('user_id', mgr!.id).eq('title', 'New announcement').eq('message', title)).data ?? []).length, { timeout: 15_000 }).toBeGreaterThan(0);
  });
  await c.step('manager Bell panel shows the announcement', async () => {
    const { mp } = await getSessions(browser);
    await mp.goto('/');
    await mp.getByRole('button', { name: 'Notifications' }).click();
    await expect(mp.getByRole('button', { name: new RegExp(`New announcement.*${esc(title)}`) }).first()).toBeVisible({ timeout: 20_000 });
  });
  await c.step('manager Dashboard announcements section shows the announcement', async () => {
    const { mp } = await getSessions(browser);
    await mp.goto('/'); // fresh load → bell closed, so only the dashboard card can match
    await expect(mp.locator('li').filter({ hasText: title }).first()).toBeVisible({ timeout: 20_000 });
  });
  c.done();
});

function inviteTest(n: number, label: 'Employee' | 'Recruiter') {
  test(`${n}. Admin: Invite ${label} → Verify Invite → Login → Delete`, async ({ browser }) => {
    const c = checker();
    const full = `${TAG} ${label} ${state.runId}`;
    let email = smokeEmail(label.toLowerCase());
    const inbox = await createMailslurpInbox();
    if (inbox) email = inbox.emailAddress;
    const role = 'recruiter'; // the app's "Employee" tier is stored as the RecruPilot "recruiter" role
    let mail: InviteMail | null = null; let temp: string | null = null; let emailSent: boolean | null = null; let viaUi = false;
    try {
      await c.step('admin creates user in UI (Employees → Add employee)', async () => {
        const { ap } = await getAdmin(browser);
        await ap.goto('/employees');
        await ap.getByRole('button', { name: '+ Add employee' }).click();
        await ap.getByLabel('Full name').fill(full);
        await ap.getByLabel('Work email').fill(email);
        await ap.getByLabel('Designation').fill(TAG);
        await ap.getByRole('button', { name: 'Create & send welcome email' }).click();
        const code = ap.locator('code').first();
        await expect(code.or(ap.getByRole('alert').first())).toBeVisible({ timeout: 45_000 });
        if (!(await code.isVisible())) {
          const msg = (await ap.getByRole('alert').first().textContent())?.trim() ?? '';
          // Email delivery (Resend domain not yet verified) is not required unless RUN_EMAIL_SMOKE=true; fall back to service-role provisioning below.
          if (process.env.RUN_EMAIL_SMOKE !== 'true' && /error sending invite email/i.test(msg)) { note(`${label}: UI reported "${msg}" — tolerated (RUN_EMAIL_SMOKE != true); using Admin API fallback`); return; }
          throw new Error(`invite failed in UI: ${msg}`);
        }
        temp = (await code.textContent())?.trim() ?? null;
        emailSent = ((await ap.locator('p', { hasText: `Invite email sent to ${email}` }).count()) > 0);
        viaUi = true;
      });
      // Fallback: provision through the service role so login/delete checks still run.
      let { data: tm } = await db.from('team_members').select('id,role,organization_id,full_name,must_reset_password').ilike('email', email).maybeSingle();
      if (!tm) {
        try { await createTempUser(label.toLowerCase(), label, role, SMOKE_PW(), email); temp = null; ({ data: tm } = await db.from('team_members').select('id,role,organization_id,full_name,must_reset_password').ilike('email', email).maybeSingle()); }
        catch (e) { await c.step('fallback provisioning', async () => { throw e; }); }
      }
      await c.step('Supabase Admin API: invite/user record exists with the right role', async () => {
        const u = await findAuthUser(email);
        expect(u, `auth.admin.listUsers has no user ${email}`).toBeTruthy();
        expect(tm, `team_members has no row for ${email}`).toBeTruthy();
        expect(tm!.role, 'stored role').toBe(role);
        expect(tm!.full_name).toBe(full);
        note(`${label}: auth user ${u!.id} invited_at=${u!.invited_at ?? 'null'} created_at=${u!.created_at}; UI welcome-email flag=${viaUi ? emailSent : 'n/a (API fallback)'}`);
      });
      await c.step('invited_at is set (Supabase Admin API)', async () => {
        const u = await findAuthUser(email);
        if (viaUi) expect(u?.invited_at, 'auth user invited_at').toBeTruthy();
      });
      await c.step('invite email received (MailSlurp)', async () => {
        if (!inbox) { note(`${label}: ${SKIP_INBOX_NOTE}`); return; }
        mail = await checkInviteInbox(inbox.id, email);
      });
      let loginPw = temp ?? SMOKE_PW();
      if (inbox) await c.step('invite link opens password-setup, sets password, then normal login works', async () => {
        if (!mail) throw new Error('no invite link captured (previous step failed)');
        const ctx = await browser.newContext(); const pg = await ctx.newPage();
        try {
          await pg.goto(mail.link);
          const pwInput = pg.getByLabel('New password');
          const ok = pg.getByRole('button', { name: 'Notifications' }).or(pg.getByRole('link', { name: 'My Profile' })).first();
          await expect(pwInput, `invite link did not land on the password-setup screen (url ${redact(pg.url().split('#')[0] + '?x')} ; alerts ${await alertTexts(pg)})`).toBeVisible({ timeout: 45_000 });
          const newPw = SMOKE_PW();
          await pg.getByLabel('New password').fill(newPw); await pg.getByLabel('Confirm password').fill(newPw);
          await pg.getByRole('button', { name: 'Save password' }).click();
          await expect(ok, `password setup did not complete; alerts ${await alertTexts(pg)}`).toBeVisible({ timeout: 30_000 });
          note(`${label}: invited_at=${(await findAuthUser(email))?.invited_at ?? 'null'}`);
          note(`${label}: password-setup result=SUCCESS`);
          await pg.getByRole('button', { name: /sign out|log out/i }).first().click({ timeout: 5000 }).catch(async () => { await ctx.clearCookies(); await pg.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }); });
          await pg.goto('/');
          await pg.getByLabel('Email').fill(email); await pg.getByLabel('Password').fill(newPw);
          await pg.getByRole('button', { name: 'Sign in' }).click();
          await expect(ok, `login with newly set password failed: ${await alertTexts(pg)}`).toBeVisible({ timeout: 30_000 });
          loginPw = newPw;
          note(`${label}: final login result=SUCCESS (dashboard loaded)`);
        } finally { await ctx.close(); }
      });
      else await c.step('invited user can log in with their password', async () => {
        const ctx = await browser.newContext(); const pg = await ctx.newPage();
        try {
          await pg.goto('/');
          await pg.getByLabel('Email').fill(email); await pg.getByLabel('Password').fill(loginPw);
          await pg.getByRole('button', { name: 'Sign in' }).click();
          const forced = pg.getByRole('heading', { name: 'Choose a new password' });
          const ok = pg.getByRole('button', { name: 'Notifications' }).or(pg.getByRole('link', { name: 'My Profile' })).first();
          await expect(forced.or(ok).first(), `login with ${temp ? 'the emailed temporary' : 'the known'} password failed: ${(await pg.getByRole('alert').first().textContent({ timeout: 1000 }).catch(() => ''))?.trim()}`).toBeVisible({ timeout: 30_000 });
          if (await forced.isVisible()) { // temp password → app forces a reset; complete it with a known password
            loginPw = SMOKE_PW();
            await pg.getByLabel('New password').fill(loginPw); await pg.getByLabel('Confirm password').fill(loginPw);
            await pg.getByRole('button', { name: 'Save password' }).click();
            await expect(ok, 'after the forced password reset the app did not load').toBeVisible({ timeout: 30_000 });
          }
        } finally { await ctx.close(); }
      });
      await c.step('admin deletes the user and it is removed', async () => {
        await removeUserByEmail(email);
        expect(await findAuthUser(email), 'auth user still exists after delete').toBeNull();
        expect(((await db.from('team_members').select('id').ilike('email', email)).data ?? []).length, 'team_members row still exists after delete').toBe(0);
      });
      await c.step('deleted user can no longer log in', async () => {
        const ctx = await browser.newContext(); const pg = await ctx.newPage();
        try {
          await pg.goto('/');
          await pg.getByLabel('Email').fill(email); await pg.getByLabel('Password').fill(loginPw);
          await pg.getByRole('button', { name: 'Sign in' }).click();
          await expect(pg.getByRole('alert').first(), 'no login error shown for a deleted user').toBeVisible({ timeout: 20_000 });
          await expect(pg.getByRole('button', { name: 'Notifications' })).toHaveCount(0);
        } finally { await ctx.close(); }
      });
    } finally { await removeUserByEmail(email).catch(() => {}); }
    c.done();
  });
}
inviteTest(9, 'Employee');
inviteTest(10, 'Recruiter');

// ───────────────────────── Employee + Manager self-service flows (toast asserted for every action) ─────────────────────────
let n = 11;
const TIME_RE = '\\d{1,2}:\\d{2}\\s*[AP]M';
for (const who of ['Employee', 'Manager'] as const) {
  if (who === 'Manager') {
    test(`${n++}. Manager: Apply Leave`, async ({ browser }) => {
      const { page, row } = await actor(browser, who);
      const date = weekdayAfter(leaveDate, 3);
      const reason = `${TAG} manager leave ${state.runId}`;
      const c = checker();
      await c.step('UI apply leave + success toast', async () => {
        await page.goto('/leaves');
        await page.locator('select').first().selectOption('Casual');
        await pickDay(page, 'From Date', date);
        await expect(field(page, 'To Date').getByRole('button')).not.toHaveText('Select date');
        await page.locator('textarea').first().fill(reason);
        await page.getByRole('button', { name: 'Submit request' }).click();
        await expectToast(page, /Leave applied successfully/, 'Leave applied successfully');
      });
      await c.step('leave row stored', async () => { await expect.poll(async () => ((await db.from('leave_requests').select('id').eq('employee_id', row.id).like('reason', `%${reason}%`)).data ?? []).length, { timeout: 15_000 }).toBeGreaterThan(0); });
      c.done();
    });
  }

  test(`${n++}. ${who}: Apply Comp-Off`, async ({ browser }) => {
    const { page, row } = await actor(browser, who);
    const c = checker();
    await c.step('UI apply comp-off + success toast', async () => {
      const d = await freeCompOffDate(row.id);
      await page.goto('/comp-off');
      await (await openDay(page, 'Date worked (weekend or holiday)', d, 'prev')).click();
      await page.locator('textarea').first().fill(compReason(who));
      await page.getByRole('button', { name: 'Submit request' }).click();
      await expectToast(page, /Comp-off applied successfully/, 'Comp-off applied successfully');
    });
    await c.step('comp-off row stored', async () => { await expect.poll(async () => ((await db.from('comp_off_requests').select('id').eq('employee_id', row.id).like('reason', `%${compReason(who)}%`)).data ?? []).length, { timeout: 15_000 }).toBeGreaterThan(0); });
    c.done();
  });

  test(`${n++}. ${who}: Give Appreciation (High-Five)`, async ({ browser }) => {
    const { page, row, other } = await actor(browser, who);
    const c = checker();
    await c.step('UI send high-five + success toast', async () => {
      await page.goto('/appreciations');
      await page.getByLabel('Who?').selectOption(other.id, { timeout: 20_000 });
      await page.getByLabel('Message').fill(apprReason(who));
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await expectToast(page, /High-five sent to/, 'High-five sent to …');
    });
    await c.step('appreciation row stored', async () => { await expect.poll(async () => ((await db.from('appreciations').select('id').eq('sender_id', row.id).like('message', `%${apprReason(who)}%`)).data ?? []).length, { timeout: 15_000 }).toBeGreaterThan(0); });
    c.done();
  });

  test(`${n++}. ${who}: Check-In`, async ({ browser }) => {
    const { page, row } = await actor(browser, who);
    const today = ymd(new Date());
    await db.from('attendance_logs').delete().eq('employee_id', row.id).eq('work_date', today); // pre-run row is snapshotted and restored in afterAll
    const c = checker();
    await c.step('UI check-in + success toast with timestamp', async () => {
      await page.goto('/attendance');
      await page.getByRole('button', { name: 'Check In' }).click();
      await expectToast(page, new RegExp(`Checked in successfully at ${TIME_RE}`, 'i'), 'Checked in successfully at <time>');
    });
    await c.step('check-in row stored', async () => { await expect.poll(async () => ((await db.from('attendance_logs').select('check_in_at').eq('employee_id', row.id).eq('work_date', today)).data ?? []).length, { timeout: 15_000 }).toBeGreaterThan(0); });
    c.done();
  });

  test(`${n++}. ${who}: Check-Out`, async ({ browser }) => {
    const { page, row } = await actor(browser, who);
    const today = ymd(new Date());
    // Independent prerequisite: guarantee an open check-in for today through the API.
    await db.from('attendance_logs').delete().eq('employee_id', row.id).eq('work_date', today);
    const seed = await db.from('attendance_logs').insert({ employee_id: row.id, organization_id: row.organization_id, work_date: today, check_in_at: new Date(Date.now() - 5 * 60_000).toISOString(), status: 'Present' });
    if (seed.error) throw new Error(`could not seed check-in via API: ${seed.error.message}`);
    const c = checker();
    await c.step('UI check-out + success toast with timestamp', async () => {
      await page.goto('/attendance');
      await page.getByRole('button', { name: 'Check Out' }).click();
      await expectToast(page, new RegExp(`Checked out successfully at ${TIME_RE}`, 'i'), 'Checked out successfully at <time>');
    });
    await c.step('check-out stored', async () => { await expect.poll(async () => ((await db.from('attendance_logs').select('check_out_at').eq('employee_id', row.id).eq('work_date', today).not('check_out_at', 'is', null)).data ?? []).length, { timeout: 15_000 }).toBeGreaterThan(0); });
    c.done();
  });

  test(`${n++}. ${who}: Submit Attendance Regularization`, async ({ browser }) => {
    const { page, row } = await actor(browser, who);
    const reason = regReason(who);
    const c = checker();
    await c.step('UI submit regularization + success toast', async () => {
      const date = await freeRegDate(row.id);
      await page.goto('/attendance');
      await page.getByRole('button', { name: 'Regularize a Missed Day' }).click();
      await page.getByLabel('Date', { exact: true }).fill(date);
      await page.getByLabel('Check-In Time').fill('09:30');
      await page.getByLabel('Check-Out Time').fill('18:00');
      await page.getByLabel('Reason').fill(reason);
      await page.getByRole('button', { name: 'Submit request' }).click();
      await expectToast(page, /submitted|successfully|request (sent|created)/i, 'in-app success (the app closes the dialog silently after submit)');
    });
    await c.step('regularization row stored', async () => { await expect.poll(async () => ((await db.from('attendance_regularization_requests').select('id').eq('employee_id', row.id).like('reason', `%${reason}%`)).data ?? []).length, { timeout: 15_000 }).toBeGreaterThan(0); });
    c.done();
  });

  test(`${n++}. ${who}: Update Profile`, async ({ browser }) => {
    const { page, row } = await actor(browser, who);
    const original = row.location ?? '';
    const next = `${TAG} ${state.runId}`;
    const c = checker();
    try {
      await c.step('UI edit location + success toast', async () => {
        await page.goto('/profile');
        const loc = page.getByLabel('Location', { exact: true });
        await expect(loc).toBeVisible({ timeout: 15_000 });
        await loc.fill(next);
        await page.getByRole('button', { name: 'Save changes' }).click();
        await expectToast(page, /Profile updated/, 'Profile updated.');
      });
      await c.step('profile change stored', async () => { await expect.poll(async () => (await db.from('team_members').select('location').eq('id', row.id).single()).data?.location, { timeout: 15_000 }).toBe(next); });
    } finally {
      await db.from('team_members').update({ location: original || null }).eq('id', row.id); // restore the exact original value
    }
    await c.step('original location restored', async () => { expect((await db.from('team_members').select('location').eq('id', row.id).single()).data?.location ?? '').toBe(original); });
    c.done();
  });
}

// ───────────────────────── Manager: Bell → Redirect → Approve ─────────────────────────
test(`${n++}. Manager Bell → Approve Employee Leave`, async ({ browser }) => {
  const { mp } = await getSessions(browser);
  const e = state.original; const reason = bellLeaveReason(); const d = ymd(weekdayAfter(leaveDate, 1));
  const c = checker();
  // Prerequisite via API (the trigger creates the manager notification), independent of the UI "Apply Leave" step.
  const existing = (await db.from('leave_requests').select('id,status').eq('employee_id', e.id).eq('reason', reason)).data ?? [];
  if (!existing.length) { const ins = await db.from('leave_requests').insert({ employee_id: e.id, organization_id: e.organization_id, leave_type: 'Casual', start_date: d, end_date: d, days_count: 1, reason }); if (ins.error) throw new Error(`could not seed leave: ${ins.error.message}`); }
  await c.step('DB: manager notification for the new leave', async () => { await expect.poll(async () => ((await db.from('notifications').select('id').eq('user_id', managerId ?? '').eq('title', 'New leave request').gte('created_at', state.startedAt)).data ?? []).length, { timeout: 15_000, message: 'no "New leave request" row for the manager' }).toBeGreaterThan(0); });
  await c.step('Bell → click → redirected to /leaves', async () => { await clickBell(mp, /New leave request/, /\/leaves$/); });
  await c.step('approve on the approval view + success toast', async () => {
    const item = mp.getByRole('listitem').filter({ hasText: reason });
    await expect(item).toBeVisible({ timeout: 20_000 });
    await item.getByRole('button', { name: 'Approve' }).click();
    await expectToast(mp, /Leave approved successfully/, 'Leave approved successfully');
    await expect.poll(async () => (await db.from('leave_requests').select('status').eq('employee_id', e.id).eq('reason', reason).single()).data?.status, { timeout: 15_000 }).toBe('Approved');
  });
  c.done();
});

test(`${n++}. Manager Bell → Approve Employee Comp-Off`, async ({ browser }) => {
  const { mp } = await getSessions(browser);
  const e = state.original; const c = checker();
  await ensureCompOff('Employee', e); // API prerequisite (trigger notifies the manager)
  await c.step('Bell → click → redirected to /comp-off', async () => { await clickBell(mp, /New comp-off request/, /\/comp-off$/); });
  await c.step('approve on the approval view + success toast', async () => {
    const item = mp.getByRole('listitem').filter({ hasText: compReason('Employee') });
    await expect(item).toBeVisible({ timeout: 20_000 });
    await item.getByRole('button', { name: 'Approve' }).click();
    await expectToast(mp, /Comp-off approved successfully/, 'Comp-off approved successfully');
    await expect.poll(async () => (await db.from('comp_off_requests').select('status').eq('employee_id', e.id).like('reason', `%${compReason('Employee')}%`).single()).data?.status, { timeout: 15_000 }).toBe('Approved');
  });
  c.done();
});

test(`${n}. Manager Bell → Approve Employee Regularization`, async ({ browser }) => {
  const { mp } = await getSessions(browser);
  const e = state.original; const c = checker();
  await ensureReg('Employee', e); // API prerequisite
  await ensureRegNotification(e);
  await c.step('Bell → click → redirected to /attendance', async () => { await clickBell(mp, /New regularization request/, /\/attendance$/); });
  await c.step('approve on the approval view', async () => {
    const item = mp.getByRole('listitem').filter({ hasText: regReason('Employee') });
    await expect(item).toBeVisible({ timeout: 20_000 });
    const [resp] = await Promise.all([mp.waitForResponse((r) => r.url().includes('/rpc/decide_regularization'), { timeout: 15_000 }).catch(() => null), item.getByRole('button', { name: 'Approve' }).click()]);
    if (!resp) throw new Error(`Approve click sent no decide_regularization RPC; alerts on screen: ${await alertTexts(mp)}`);
    if (!resp.ok()) throw new Error(`decide_regularization RPC HTTP ${resp.status()}: ${(await resp.text()).slice(0, 200)}`);
    await expect(item, `RPC ok but request still listed; DB status=${(await db.from('attendance_regularization_requests').select('status').eq('employee_id', e.id).like('reason', `%${regReason('Employee')}%`).single()).data?.status}; alerts: ${await alertTexts(mp)}`).toHaveCount(0, { timeout: 20_000 });
    await expect.poll(async () => (await db.from('attendance_regularization_requests').select('status').eq('employee_id', e.id).like('reason', `%${regReason('Employee')}%`).single()).data?.status, { timeout: 15_000 }).toBe('Approved');
  });
  c.done();
});
