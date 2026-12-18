import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

/**
 * PulsePilot E2E smoke test (Employee + Manager contexts) with guaranteed Supabase cleanup.
 * Required env: EMP_EMAIL EMP_PASSWORD MGR_EMAIL MGR_PASSWORD SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY
 * Optional env: BASE_URL (default https://pulsepilot-app.vercel.app)
 */
const REQUIRED = ['EMP_EMAIL', 'EMP_PASSWORD', 'MGR_EMAIL', 'MGR_PASSWORD', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] as const;
const env = Object.fromEntries(REQUIRED.map((k) => [k, process.env[k] ?? ''])) as Record<(typeof REQUIRED)[number], string>;
const TAG = '[SMOKE-TEST]';
const STEPS = ['Profile Self-Service', 'Apply Leave', 'Manager Notification', 'Approve Leave', 'Employee Notification & Balance', 'Team Calendar', 'Monthly CSV Export', 'Empty States'];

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
  return t ? (t === '9+' ? 10 : Number(t)) : 0;
};

test.beforeAll(async () => {
  const missing = REQUIRED.filter((k) => !env[k]);
  if (missing.length) throw new Error(`Missing environment variables: ${missing.join(', ')}`);
  db = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: emp, error } = await db.from('team_members').select('*').ilike('email', env.EMP_EMAIL).maybeSingle();
  if (error || !emp) throw new Error(`Employee row not found in team_members: ${error?.message ?? env.EMP_EMAIL}`);
  original = emp; // keep the full row; id, auth_user_id (if the column exists), phone, location, casual_leave_balance are restored from it
  console.log(`Snapshot: id=${emp.id} auth_user_id=${emp.auth_user_id ?? '(n/a)'} phone=${emp.phone} location=${emp.location} casual=${emp.casual_leave_balance}`);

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
    casual_leave_balance: original.casual_leave_balance, phone: original.phone, location: original.location,
  }).eq('id', original.id));
  if (errs.length) throw new Error(`Cleanup FAILED: ${errs.join('; ')}`);
  console.log('Cleanup complete');
});

test('PulsePilot smoke: profile → leave → approval → notifications → calendar → CSV → empty state', async ({ browser }) => {
  const emp = original!;
  const empName: string = emp.full_name;
  const reason = `${TAG} e2e ${Date.now()}`;
  const leaveDate = nextWeekday();
  const leaveKey = ymd(leaveDate);
  const phone = '+1 555 010 0199';
  const location = 'Smoke Test City';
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
  try {
    await login(ep, env.EMP_EMAIL, env.EMP_PASSWORD);
    await login(mp, env.MGR_EMAIL, env.MGR_PASSWORD);
    mgrBefore = await badgeCount(mp);
  } catch (e) { failed = true; issues.push(`login failed: ${e instanceof Error ? e.message : e}`); }

  // 1. Profile self-service
  await step(STEPS[0], async () => {
    await ep.goto('/profile');
    await ep.locator('input[type=tel]').fill(phone);
    await ep.getByPlaceholder('City, Country').fill(location);
    await ep.getByRole('button', { name: 'Save changes' }).click();
    await expect(ep.getByText('Profile updated.')).toBeVisible();
    await ep.reload();
    await expect(ep.locator('input[type=tel]')).toHaveValue(phone);
    await expect(ep.getByPlaceholder('City, Country')).toHaveValue(location);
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
    await expect.poll(() => badgeCount(mp), { timeout: 20_000 }).toBeGreaterThan(mgrBefore === 10 ? 0 : mgrBefore);
    const after = await badgeCount(mp);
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

  // 8. Empty states
  await step(STEPS[7], async () => {
    const before = issues.length;
    await ep.goto('/calendar');
    for (let i = 0; i < 24; i++) await ep.getByRole('button', { name: /Next/ }).click();
    await ep.getByRole('button', { name: /^15$/ }).click();
    await expect(ep.getByText('No one is out and no holiday on this day.')).toBeVisible();
    const fresh = issues.slice(before).filter((s) => s.includes('console error') || s.includes('uncaught'));
    expect(fresh, `console errors during empty state: ${fresh.join(' | ')}`).toHaveLength(0);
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

// ---- Latest-feature checks (read-only: create no data, so nothing extra to clean up) ----

test('Leave calendar: separate From/To pickers, weekends + holidays disabled, To auto-set', async ({ browser }) => {
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  await login(page, env.EMP_EMAIL, env.EMP_PASSWORD);
  await page.goto('/leaves');
  await expect(field(page, 'From Date')).toBeVisible();
  await expect(field(page, 'To Date')).toBeVisible();
  await expect(page.locator('input[type=date]')).toHaveCount(0);

  const xmas = new Date(2026, 11, 25); // company holiday (Friday)
  expect(await openDay(page, 'From Date', xmas)).toBeDisabled();
  const sat = new Date(2026, 11, 26);
  expect(await openDay(page, 'From Date', sat)).toBeDisabled();

  const wd = nextWeekday(); // may be a holiday in rare cases; fall through to next enabled weekday
  while (await (await openDay(page, 'From Date', wd)).isDisabled()) wd.setDate(wd.getDate() + 1);
  await (await openDay(page, 'From Date', wd)).click();
  await expect(field(page, 'From Date').getByRole('button')).not.toHaveText('Select date');
  await expect(field(page, 'To Date').getByRole('button')).toHaveText(await field(page, 'From Date').getByRole('button').textContent() as string);
  await ctx.close();
});

test('Comp-off calendar: weekdays disabled, weekends selectable', async ({ browser }) => {
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  await login(page, env.EMP_EMAIL, env.EMP_PASSWORD);
  await page.goto('/comp-off');
  const label = 'Date worked (weekend or holiday)';
  const past = (pred: (d: Date) => boolean) => { const d = new Date(); d.setDate(d.getDate() - 1); while (!pred(d)) d.setDate(d.getDate() - 1); return d; };
  const weekday = past((d) => d.getDay() === 3); // a Wednesday
  const weekend = past((d) => d.getDay() === 6); // a Saturday
  expect(await openDay(page, label, weekday, 'prev')).toBeDisabled();
  expect(await openDay(page, label, weekend, 'prev')).toBeEnabled();
  await ctx.close();
});

for (const [name, viewport] of [['desktop', { width: 1280, height: 800 }], ['mobile 390x844', { width: 390, height: 844 }]] as const) {
  test(`Notification bell popover stays within viewport (${name})`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport }); const page = await ctx.newPage();
    await login(page, env.EMP_EMAIL, env.EMP_PASSWORD);
    await page.getByRole('button', { name: 'Notifications' }).click();
    const popover = page.getByText('Mark all as read').locator('xpath=ancestor::div[contains(@class,"overflow-y-auto")][1]');
    await expect(popover).toBeVisible();
    const box = (await popover.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, 'horizontal page overflow').toBeLessThanOrEqual(0);
    await ctx.close();
  });
}

test('Profile shows the device notifications toggle', async ({ browser }) => {
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  await login(page, env.EMP_EMAIL, env.EMP_PASSWORD);
  await page.goto('/profile');
  await expect(page.getByText('Device notifications', { exact: true })).toBeVisible();
  // The button only renders while permission is undecided; otherwise the toggle shows its enabled/blocked/unsupported state.
  await expect(page.getByRole('button', { name: 'Enable Device Notifications' })
    .or(page.getByText(/Device notifications enabled|Notifications are blocked|aren't supported here/))).toBeVisible();
  await ctx.close();
});
