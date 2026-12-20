import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * PulsePilot transactional smoke suite (Employee + Manager): each step is an INDEPENDENT test (a failure never skips later steps; missing prerequisites are seeded through the API), with guaranteed Supabase cleanup.
 * Required env: EMP_EMAIL EMP_PASSWORD MGR_EMAIL MGR_PASSWORD SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY
 * Optional env: BASE_URL (default https://pulsepilot-app.vercel.app)
 */
const REQUIRED = ['EMP_EMAIL', 'EMP_PASSWORD', 'MGR_EMAIL', 'MGR_PASSWORD', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] as const;
const env = Object.fromEntries(REQUIRED.map((k) => [k, process.env[k] ?? ''])) as Record<(typeof REQUIRED)[number], string>;
const TAG = '[SMOKE-TEST]';

type Row = Record<string, any>;
const STATE_FILE = join(tmpdir(), 'pulsepilot-smoke-state.json');
// Playwright restarts the worker after any failed test (re-running beforeAll/afterAll), so the pre-test snapshot lives in a file.
interface State { original: Row; runId: string; startedAt: string }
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
  for (let i = 0; i < 24 && !(await day.isVisible()); i++) await f.getByRole('button', { name: new RegExp(`${dir} month`, 'i') }).click();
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

test.beforeAll(async () => {
  const missing = REQUIRED.filter((k) => !env[k]);
  if (missing.length) throw new Error(`Missing environment variables: ${missing.join(', ')}`);
  db = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  if (existsSync(STATE_FILE)) state = JSON.parse(readFileSync(STATE_FILE, 'utf8')); // worker restarted after a failed step
  else {
    const { data: emp, error } = await db.from('team_members').select('*').ilike('email', env.EMP_EMAIL).maybeSingle();
    if (error || !emp) throw new Error(`Employee row not found in team_members: ${error?.message ?? env.EMP_EMAIL}`);
    state = { original: emp, runId: String(Date.now()), startedAt: new Date().toISOString() };
    writeFileSync(STATE_FILE, JSON.stringify(state)); // written BEFORE any data is created so cleanup always has the snapshot
  }
  console.log(`Snapshot: id=${state.original.id} casual=${state.original.casual_leave_balance} reporting_manager_id=${state.original.reporting_manager_id ?? '(none)'}`);
  const { data: mgr } = await db.from('team_members').select('id').ilike('email', env.MGR_EMAIL).maybeSingle();
  managerId = mgr?.id ?? null;
});

test.afterAll(async () => {
  if (sessions) { const s = await sessions.catch(() => null); await Promise.all((s?.ctxs ?? []).map((c) => c.close().catch(() => {}))); sessions = null; }
  if (!db || !state) return;
  const emp = state.original;
  const errs: string[] = [];
  const run = async (label: string, p: PromiseLike<{ error: { message: string } | null }>) => { try { const { error } = await p; if (error) errs.push(`${label}: ${error.message}`); } catch (e) { errs.push(`${label}: ${e}`); } };
  await run('delete leave_requests', db.from('leave_requests').delete().eq('employee_id', emp.id).like('reason', `%${TAG}%`));
  await run('delete employee notifications', db.from('notifications').delete().eq('user_id', emp.id).gte('created_at', state.startedAt));
  // Managers (reporting manager or every manager under the fallback rule) received notifications that mention the employee.
  await run('delete approver notifications', db.from('notifications').delete().neq('user_id', emp.id).gte('created_at', state.startedAt).ilike('message', `%${emp.full_name}%`));
  await run('restore team_members', db.from('team_members').update({ casual_leave_balance: emp.casual_leave_balance }).eq('id', emp.id));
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
  await ep.getByRole('button', { name: new RegExp(`^${leaveDate.getDate()}$`) }).click();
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
