import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

/**
 * PulsePilot transactional smoke suite (Employee + Manager): login → apply → notify → approve → balance → calendar → CSV, with guaranteed Supabase cleanup.
 * Required env: EMP_EMAIL EMP_PASSWORD MGR_EMAIL MGR_PASSWORD SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY
 * Optional env: BASE_URL (default https://pulsepilot-app.vercel.app)
 */
const REQUIRED = ['EMP_EMAIL', 'EMP_PASSWORD', 'MGR_EMAIL', 'MGR_PASSWORD', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] as const;
const env = Object.fromEntries(REQUIRED.map((k) => [k, process.env[k] ?? ''])) as Record<(typeof REQUIRED)[number], string>;
const TAG = '[SMOKE-TEST]';
const STEPS = ['Auth & Session', 'Apply Leave', 'Manager Notification', 'Approve Leave', 'Employee Notification & Balance', 'Team Calendar', 'Monthly CSV Export'];

type Row = Record<string, any>;
let db: SupabaseClient;
let original: Row | null = null; // pre-test snapshot of the employee's team_members row
let managerId: string | null = null;
let startedAt = '';
let created = false; // whether any test data may exist (guards teardown)

const results = new Map<string, { ok: boolean; note?: string }>();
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

test.beforeAll(async () => {
  const missing = REQUIRED.filter((k) => !env[k]);
  if (missing.length) throw new Error(`Missing environment variables: ${missing.join(', ')}`);
  db = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: emp, error } = await db.from('team_members').select('*').ilike('email', env.EMP_EMAIL).maybeSingle();
  if (error || !emp) throw new Error(`Employee row not found in team_members: ${error?.message ?? env.EMP_EMAIL}`);
  original = emp; // keep the full row; casual_leave_balance is restored from it
  console.log(`Snapshot: id=${emp.id} auth_user_id=${emp.auth_user_id ?? '(n/a)'} casual=${emp.casual_leave_balance}`);

  const { data: mgr } = await db.from('team_members').select('id').ilike('email', env.MGR_EMAIL).maybeSingle();
  managerId = mgr?.id ?? null;
  startedAt = new Date().toISOString();
});

test.afterAll(async () => {
  if (!db || !original || !created) { console.log('Nothing to clean up.'); return; }
  const errs: string[] = [];
  const run = async (label: string, p: PromiseLike<{ error: { message: string } | null }>) => { const { error } = await p; if (error) errs.push(`${label}: ${error.message}`); };
  await run('delete leave_requests', db.from('leave_requests').delete().eq('employee_id', original.id).like('reason', `%${TAG}%`));
  const users = [original.id, managerId].filter(Boolean) as string[];
  await run('delete notifications', db.from('notifications').delete().in('user_id', users).gte('created_at', startedAt));
  await run('restore team_members', db.from('team_members').update({
    casual_leave_balance: original.casual_leave_balance,
  }).eq('id', original.id));
  if (errs.length) throw new Error(`Cleanup FAILED: ${errs.join('; ')}`);
  console.log('Cleanup complete');
});

test('PulsePilot smoke: login → apply leave → manager notified → approve → balance → calendar → CSV', async ({ browser }) => {
  const emp = original!;
  const empName: string = emp.full_name;
  const reason = `${TAG} e2e ${Date.now()}`;
  const leaveDate = nextWeekday();
  const leaveKey = ymd(leaveDate);
  created = true;

  const ectx: BrowserContext = await browser.newContext();
  const mctx: BrowserContext = await browser.newContext();
  const ep = await ectx.newPage();
  const mp = await mctx.newPage();
  watch(ep, 'employee'); watch(mp, 'manager');

  let failed = false;
  const step = async (name: string, fn: () => Promise<string | void>) => {
    if (failed) { results.set(name, { ok: false, note: 'skipped (earlier step failed)' }); return; }
    try { results.set(name, { ok: true, note: (await fn()) || undefined }); }
    catch (e) { failed = true; results.set(name, { ok: false, note: (e instanceof Error ? e.message : String(e)).split('\n')[0] }); }
  };

  let mgrBefore = 0;
  let loginError = '';
  try {
    await login(ep, env.EMP_EMAIL, env.EMP_PASSWORD);
    await login(mp, env.MGR_EMAIL, env.MGR_PASSWORD);
    mgrBefore = await badgeCount(mp);
  } catch (e) { loginError = `login failed: ${e instanceof Error ? e.message : e}`; }

  // 1. Auth & session: both logins succeeded (above) and produced no >= 400 responses or console errors
  await step(STEPS[0], async () => {
    if (loginError) throw new Error(loginError);
    await expect(ep.getByRole('button', { name: 'Notifications' })).toBeVisible();
    await expect(mp.getByRole('button', { name: 'Notifications' })).toBeVisible();
    expect(issues, `login produced errors: ${issues.join(' | ')}`).toHaveLength(0);
  });

  // 2. Apply leave
  await step(STEPS[1], async () => {
    await ep.goto('/leaves');
    await ep.locator('select').selectOption('Casual');
    await pickDay(ep, 'From Date', leaveDate);
    await expect(field(ep, 'To Date').getByRole('button')).not.toHaveText('Select date'); // To Date auto-set from From Date
    await expect(ep.getByText('1 working day(s)')).toBeVisible();
    await ep.locator('textarea').fill(reason);
    await ep.getByRole('button', { name: 'Submit request' }).click();
    await expect(ep.getByRole('row', { name: /Casual.*Pending/ }).first()).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => (await db.from('leave_requests').select('id').eq('employee_id', emp.id).like('reason', `%${TAG}%`)).data?.length, { timeout: 15_000 }).toBeGreaterThan(0);
  });

  // 3. Manager notification
  await step(STEPS[2], async () => {
    await mp.reload();
    await expect.poll(() => badgeCount(mp), { timeout: 20_000 }).toBeGreaterThan(mgrBefore);
    const after = await badgeCount(mp);
    expect(after, 'manager numeric badge must show a count >= 1').toBeGreaterThanOrEqual(1);
    await expect(mp.getByRole('button', { name: 'Notifications' }).locator('span')).toBeVisible();
    await mp.getByRole('button', { name: 'Notifications' }).click();
    await expect(mp.getByText('New leave request').first()).toBeVisible();
    await expect(mp.getByText(new RegExp(`${empName}.*requested 1d Casual leave`)).first()).toBeVisible();
    await mp.keyboard.press('Escape');
    return `badge ${mgrBefore} → ${after}`;
  });

  // 4. Approve leave
  await step(STEPS[3], async () => {
    await mp.goto('/leaves');
    const item = mp.getByRole('listitem').filter({ hasText: reason });
    await expect(item).toBeVisible({ timeout: 20_000 });
    await item.getByRole('button', { name: 'Approve' }).click();
    await expect(item).toHaveCount(0, { timeout: 20_000 });
    const { data } = await db.from('leave_requests').select('status').eq('employee_id', emp.id).like('reason', `%${TAG}%`);
    expect(data?.[0]?.status).toBe('Approved');
  });

  // 5. Employee notification & balance
  await step(STEPS[4], async () => {
    await ep.goto('/leaves');
    await ep.getByRole('button', { name: 'Notifications' }).click();
    await expect(ep.getByText('Leave request approved').first()).toBeVisible({ timeout: 20_000 });
    await ep.keyboard.press('Escape');
    const expected = Number(emp.casual_leave_balance) - 1;
    const { data } = await db.from('team_members').select('casual_leave_balance').eq('id', emp.id).single();
    expect(Number(data?.casual_leave_balance)).toBe(expected);
    await expect(ep.locator('select option', { hasText: `Casual (${expected} left)` })).toHaveCount(1);
    return `casual balance ${emp.casual_leave_balance} → ${expected}`;
  });

  // 6. Team calendar
  await step(STEPS[5], async () => {
    await ep.goto('/calendar');
    await ep.getByRole('button', { name: new RegExp(`^${leaveDate.getDate()}$`) }).click();
    await expect(ep.getByRole('listitem').filter({ hasText: empName }).filter({ hasText: 'Casual' })).toBeVisible();
  });

  // 7. Monthly CSV export (manager)
  await step(STEPS[6], async () => {
    await mp.goto('/attendance');
    const [dl] = await Promise.all([mp.waitForEvent('download'), mp.getByRole('button', { name: 'Export Monthly CSV' }).click()]);
    expect(dl.suggestedFilename()).toMatch(/\.csv$/);
    const csv = readFileSync(await dl.path(), 'utf8');
    const line = csv.split(/\r?\n/).find((l) => l.includes(empName) && l.includes('Leave: Casual') && l.includes(leaveKey));
    expect(line, `CSV has no approved Casual leave row for ${empName} on ${leaveKey}`).toBeTruthy();
    expect(line).toContain('Approved');
    return dl.suggestedFilename();
  });

  await ectx.close(); await mctx.close();

  // Summary report
  const lines = ['', '=========== PulsePilot smoke summary ==========='];
  STEPS.forEach((s, i) => { const r = results.get(s)!; lines.push(`${r.ok ? 'PASS' : 'FAIL'}  ${i + 1}. ${s}${r.note ? ` — ${r.note}` : ''}`); });
  const uniq = [...new Set(issues)];
  lines.push(uniq.length ? `\nFlagged console/network issues (${uniq.length}):` : '\nNo console errors or failed network requests (status >= 400).');
  uniq.forEach((s) => lines.push(`  ! ${s}`));
  lines.push('=================================================');
  console.log(lines.join('\n'));

  const bad = STEPS.filter((s) => !results.get(s)?.ok);
  expect(bad, `Failed steps: ${bad.join(', ')}`).toEqual([]);
});
