import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import CheckInCard from '../components/CheckInCard';
import { Badge, Button, Card, Empty, ErrorNote, PageHeader } from '../components/ui';
import { inputCls } from '../lib/uiStyles';
import { RECRUPILOT_URL, supabase } from '../lib/supabase';
import { unwrap, useAsync } from '../lib/useAsync';
import { useMembers } from '../lib/useMembers';
import { hasAppAccess, isAdminRole, isApproverRole } from '../lib/roles';
import { daysUntilAnnual, fmtDate, isWeekend, nextAnnualYear, todayYmd } from '../lib/dates';
import type { FlashNews, Holiday } from '../lib/types';
import { useTeamLeaves } from '../lib/useTeamLeaves';
import HrCopilot from '../components/HrCopilot';
import DailyDigest from '../components/DailyDigest';
import { AI_MISSING_MSG, aiEnabled, polishText } from '../lib/ai';

const count = async (table: string, userId: string, mine: boolean, extra?: (q: ReturnType<typeof base>) => ReturnType<typeof base>) => {
  let q = base(table);
  q = mine ? q.eq('employee_id', userId) : q.neq('employee_id', userId);
  if (extra) q = extra(q);
  const { count: c, error } = await q;
  if (error) throw new Error(error.message);
  return c ?? 0;
};
const base = (table: string) => supabase.from(table).select('id', { count: 'exact', head: true }).eq('status', 'Pending');

const when = (d: number) => (d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : `In ${d} days`);

export default function Dashboard() {
  const { profile } = useAuth();
  const toast = useToast();
  const isAdminOrMgr = isAdminRole(profile?.role);
  const isManager = isApproverRole(profile!.role);
  const { members } = useMembers();
  const today = todayYmd();

  const holiday = useAsync(async () => {
    const r = await supabase.from('holiday_calendar').select('*').gte('holiday_date', today).order('holiday_date').limit(1);
    return unwrap(r, [] as Holiday[])[0] ?? null;
  }, null as Holiday | null);

  const attention = useAsync(async () => {
    const id = profile!.id;
    if (isManager) {
      const [leaves, comp, reg] = await Promise.all([count('leave_requests', id, false), count('comp_off_requests', id, false), count('attendance_regularization_requests', id, false)]);
      return { leaves, comp, reg, missing: false };
    }
    const [leaves, comp, reg, att] = await Promise.all([
      count('leave_requests', id, true), count('comp_off_requests', id, true), count('attendance_regularization_requests', id, true),
      supabase.from('attendance_logs').select('id', { count: 'exact', head: true }).eq('employee_id', id).eq('work_date', today),
    ]);
    if (att.error) throw new Error(att.error.message);
    return { leaves, comp, reg, missing: !isWeekend(new Date()) && (att.count ?? 0) === 0 };
  }, { leaves: 0, comp: 0, reg: 0, missing: false });

  const out = useTeamLeaves(today, today);
  const news = useAsync(async () => unwrap(await supabase.from('flash_news').select('*').eq('is_active', true).order('created_at', { ascending: false }).limit(10), [] as FlashNews[]), [] as FlashNews[]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [newsErr, setNewsErr] = useState<string | null>(null);

  async function post(e: FormEvent) {
    e.preventDefault();
    setNewsErr(null);
    const r = await supabase.from('flash_news').insert({ title: title.trim(), content: body.trim() || title.trim(), organization_id: profile!.organization_id, created_by: profile!.id });
    if (r.error) { setNewsErr(r.error.message); toast.error(`Couldn't post announcement: ${r.error.message}`); return; }
    setTitle(''); setBody('');
    toast.success('Announcement posted successfully');
    await news.reload();
  }
  const [drafting, setDrafting] = useState(false);
  async function draft() {
    setDrafting(true); setNewsErr(null);
    try {
      const r = await polishText('flash_news', [title, body].filter(Boolean).join(' - '));
      if (r.title) setTitle(r.title);
      setBody(r.text);
    } catch (e) { const m = e instanceof Error ? e.message : 'AI failed'; setNewsErr(m); toast.error(m); }
    finally { setDrafting(false); }
  }
  async function archive(id: string) {
    const r = await supabase.from('flash_news').update({ is_active: false }).eq('id', id);
    if (r.error) { setNewsErr(r.error.message); toast.error(`Couldn't archive announcement: ${r.error.message}`); }
    await news.reload();
  }

  const events = members.filter((m) => m.is_active).flatMap((m) => {
    const out: { key: string; name: string; kind: 'birthday' | 'anniversary'; days: number; date: string; years?: number }[] = [];
    if (m.date_of_birth) { const d = daysUntilAnnual(m.date_of_birth); if (d <= 30) out.push({ key: `b${m.id}`, name: m.full_name, kind: 'birthday', days: d, date: m.date_of_birth }); }
    if (m.joining_date) {
      const d = daysUntilAnnual(m.joining_date);
      const nextYear = nextAnnualYear(m.joining_date);
      const years = nextYear - Number(m.joining_date.slice(0, 4));
      if (d <= 30 && years > 0) out.push({ key: `a${m.id}`, name: m.full_name, kind: 'anniversary', days: d, date: m.joining_date, years });
    }
    return out;
  }).sort((a, b) => a.days - b.days);

  const a = attention.data;
  const bal = [['Casual', profile!.casual_leave_balance], ['Sick', profile!.sick_leave_balance], ['Earned', profile!.earned_leave_balance], ['Comp-Off', profile!.comp_off_balance]] as const;
  const links: [string, string, string?][] = [['Apply Leave', '/leaves'], ['Apply Comp-Off', '/comp-off'], ['Give High-Five', '/appreciations'], ['Holiday Calendar', '/holidays'], ...(hasAppAccess(profile, 'recrupilot') ? [['RecruPilot', RECRUPILOT_URL, 'ext'] as [string, string, string]] : [])];

  return (
    <>
      <PageHeader title={`Hello, ${profile!.full_name.split(' ')[0]}`} subtitle={new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} />
      <HrCopilot holiday={holiday.data} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2"><CheckInCard onChange={() => void attention.reload()} /></div>

        <Card title="Next holiday">
          {holiday.data ? (
            <><div className="text-xl font-bold">{holiday.data.name}</div>
              <div className="text-sm text-slate-600 dark:text-slate-400">{fmtDate(holiday.data.holiday_date, { weekday: 'long', day: 'numeric', month: 'long' })}</div>
              <div className="mt-2"><Badge tone="indigo">{when(daysUntilAnnualExact(holiday.data.holiday_date))}</Badge></div></>
          ) : <Empty hint="Add holidays from the Holidays page.">No upcoming holidays.</Empty>}
          <ErrorNote message={holiday.error} />
        </Card>

        <Card title="Leave balance" className="lg:col-span-2">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {bal.map(([l, v]) => (
              <div key={l} className="rounded-lg bg-slate-100 p-3 text-center dark:bg-slate-800">
                <div className="text-2xl font-bold tabular-nums">{Number(v)}</div>
                <div className="text-xs font-medium text-slate-600 dark:text-slate-400">{l}</div>
              </div>
            ))}
          </div>
        </Card>

        <Card title="Immediate attention">
          <ErrorNote message={attention.error} />
          {isManager && <DailyDigest total={a.leaves + a.comp + a.reg} />}
          {isManager ? (
            <ul className="space-y-2 text-sm">
              <li className="flex items-center justify-between"><Link className="hover:underline" to="/leaves">Pending leave approvals</Link><Badge tone={a.leaves ? 'amber' : 'green'}>{a.leaves}</Badge></li>
              <li className="flex items-center justify-between"><Link className="hover:underline" to="/comp-off">Pending comp-off approvals</Link><Badge tone={a.comp ? 'amber' : 'green'}>{a.comp}</Badge></li>
              <li className="flex items-center justify-between"><Link className="hover:underline" to="/attendance">Pending attendance regularizations</Link><Badge tone={a.reg ? 'amber' : 'green'}>{a.reg}</Badge></li>
            </ul>
          ) : (
            <ul className="space-y-2 text-sm">
              {a.missing && <li className="rounded-lg bg-amber-50 px-3 py-2 font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200">You haven't checked in today.</li>}
              <li className="flex items-center justify-between"><Link className="hover:underline" to="/leaves">Pending leave requests</Link><Badge tone={a.leaves ? 'amber' : 'green'}>{a.leaves}</Badge></li>
              <li className="flex items-center justify-between"><Link className="hover:underline" to="/comp-off">Pending comp-off requests</Link><Badge tone={a.comp ? 'amber' : 'green'}>{a.comp}</Badge></li>
              {a.reg > 0 && <li className="flex items-center justify-between"><Link className="hover:underline" to="/attendance">Pending regularization requests</Link><Badge tone="amber">{a.reg}</Badge></li>}
            </ul>
          )}
        </Card>

        <Card title="Who's out today" className="lg:col-span-1">
          {out.data.length === 0 ? <p className="text-sm text-slate-600 dark:text-slate-400">Everyone is in today 🎉</p> : (
            <ul className="space-y-1 text-sm">{out.data.map((l) => <li key={l.employee_id + l.start_date} className="flex justify-between gap-2"><span className="font-medium">{l.full_name}</span><span className="text-slate-500">{l.leave_type} · till {fmtDate(l.end_date, { day: 'numeric', month: 'short' })}</span></li>)}</ul>
          )}
          <Link to="/calendar" className="mt-3 inline-block text-sm font-medium text-indigo-700 hover:underline dark:text-indigo-400">Open team calendar →</Link>
        </Card>
        <Card title="Quick links" className="lg:col-span-1">
          <div className="grid gap-2">
            {links.map(([label, to, ext]) => ext
              ? <a key={label} href={to} target="_blank" rel="noreferrer" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800">{label} ↗</a>
              : <Link key={label} to={to} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800">{label}</Link>)}
          </div>
        </Card>

        <Card title="Flash news & announcements">
          {isAdminOrMgr && (
            <form onSubmit={post} className="mb-4 space-y-2">
              <input className={inputCls} required placeholder="Headline" value={title} onChange={(e) => setTitle(e.target.value)} />
              <input className={inputCls} placeholder="Details (optional)" value={body} onChange={(e) => setBody(e.target.value)} />
              <div className="flex gap-2"><Button type="submit" disabled={!title.trim()}>Post</Button><Button type="button" variant="ghost" disabled={drafting || !title.trim() || !aiEnabled} title={aiEnabled ? undefined : AI_MISSING_MSG} onClick={() => void draft()}>{drafting ? 'Drafting…' : '✨ Draft with AI'}</Button></div>
            </form>
          )}
          {news.data.length === 0 ? <Empty hint={isAdminOrMgr ? 'Post the first announcement using the form above.' : 'Announcements from your admins will show up here.'}>No announcements.</Empty> : (
            <ul className="space-y-3">
              {news.data.map((n) => (
                <li key={n.id} className="rounded-lg border-l-4 border-indigo-500 bg-slate-50 p-3 dark:bg-slate-800/60">
                  <div className="flex items-start justify-between gap-2"><div className="font-semibold">{n.title}</div>
                    {isAdminOrMgr && <button className="text-xs font-medium text-slate-500 hover:text-rose-600" onClick={() => void archive(n.id)}>Archive</button>}</div>
                  {n.content && n.content !== n.title && <p className="text-sm text-slate-600 dark:text-slate-400">{n.content}</p>}
                  <p className="mt-1 text-xs text-slate-500">{new Date(n.created_at).toLocaleDateString()}</p>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-2"><ErrorNote message={newsErr ?? news.error} /></div>
        </Card>

        <Card title="Birthdays & anniversaries (30 days)">
          {events.length === 0 ? <Empty hint="Add birthdays and joining dates on the Employees page.">Nothing in the next 30 days.</Empty> : (
            <ul className="space-y-2 text-sm">
              {events.map((e) => (
                <li key={e.key} className="flex items-center justify-between gap-2">
                  <span>{e.kind === 'birthday' ? '🎂' : '🎉'} <b>{e.name}</b>{e.kind === 'anniversary' && ` · ${e.years} yr${e.years === 1 ? '' : 's'}`}</span>
                  <span className="text-slate-600 dark:text-slate-400">{fmtDate(e.date, { day: 'numeric', month: 'short' })} · {when(e.days)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

/** Whole days from today to a concrete (non-recurring) date. */
function daysUntilAnnualExact(s: string) {
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(); t.setHours(0, 0, 0, 0);
  return Math.round((new Date(y, m - 1, d).getTime() - t.getTime()) / 86_400_000);
}
