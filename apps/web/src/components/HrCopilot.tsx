import { useState, type FormEvent } from 'react';
import { findLeaveOverlap } from '../lib/leaveOverlap';
import { Button, ErrorNote, Field } from './ui';
import { inputCls } from '../lib/uiStyles';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { AI_MISSING_MSG, aiEnabled, askHrCopilot } from '../lib/ai';
import { AiError, applyLeaveShortcut, readOnlyIntent, resolveCompOff, startsNewRequest, type CopilotResult } from '../lib/copilot';
import { fmtDate, fmtShortDay, nextWorkingDay, parseYmd, todayYmd, workingDaysBetween, ymd, type HolidayMap } from '../lib/dates';
import { fetchHolidayMap } from '../lib/holidays';
import { isManagerRole, isAdminRole } from '../lib/roles';
import { EVENT_TYPES, fetchEventBalances } from '../lib/leaveLedger';
import type { Holiday } from '../lib/types';

const CHIPS = ['Apply sick leave tomorrow', 'Regularize yesterday 9:30 AM to 6:30 PM', 'Check my leave balance & next holiday'];
const BAL = { Casual: 'casual_leave_balance', Sick: 'sick_leave_balance', Earned: 'earned_leave_balance', 'Comp Off': 'comp_off_balance' } as const;

/** "Sun 13 Dec 2026" */
const fmtWorked = (s: string) => {
  const d = parseYmd(s);
  return `${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${d.getDate()} ${d.toLocaleDateString('en-GB', { month: 'short' })} ${d.getFullYear()}`;
};

export default function HrCopilot({ holiday }: { holiday: Holiday | null }) {
  const { profile, refreshProfile } = useAuth();
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CopilotResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [hmap, setHmap] = useState<HolidayMap>(new Map());
  /** The request so far, while the copilot is waiting for a missing detail. */
  const [pending, setPending] = useState<string | null>(null);

  const [bulk, setBulk] = useState<{ leaves: string[]; compOffs: string[]; regs: string[] } | null>(null);
  const bulkTotal = bulk ? bulk.leaves.length + bulk.compOffs.length + bulk.regs.length : 0;

  async function answerReadOnly(want: { balance: boolean; holiday: boolean }): Promise<string> {
    const parts: string[] = [];
    if (want.balance) {
      const events = await fetchEventBalances(profile!.id).catch((e: unknown) => { console.error('[hr-copilot] event balances failed', e); return []; });
      const list = [
        ...Object.entries(BAL).map(([label, col]) => `${label} ${Number(profile![col])}`),
        ...events.map((b) => `${EVENT_TYPES.find((t) => t.key === b.key)!.label} ${b.remaining}`),
      ];
      parts.push(`Leave balance (days): ${list.join(', ')}.`);
    }
    if (want.holiday) {
      const r = await supabase.from('holiday_calendar').select('*').gte('holiday_date', todayYmd()).order('holiday_date').limit(1);
      if (r.error) console.error('[hr-copilot] holiday lookup failed', r.error);
      const next = (r.data?.[0] as Holiday | undefined) ?? holiday;
      parts.push(next ? `Next holiday: ${next.name} on ${fmtDate(next.holiday_date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.`
        : r.error ? 'I could not load the holiday calendar.' : 'There are no upcoming holidays on the calendar.');
    }
    return parts.join(' ');
  }

  async function ask(text: string) {
    if (!text.trim()) return;
    setBusy(true); setError(null); setResult(null); setDone(null); setReasonError(null); setBulk(null); setInfo(null);
    const earlier = pending && !startsNewRequest(text) ? pending : null;
    const request = earlier ? `${earlier}\nEmployee then added: ${text}` : text;
    setPending(null);
    try {
      if (!earlier && /^\s*(cancel|never ?mind)\W*$/i.test(text)) { setPrompt(''); return; }
      if (/\bapprove\b.*\b(all|every|pending)\b|\b(all|pending)\b.*\bapprov/i.test(text)) {
        if (!(isManagerRole(profile?.role) || isAdminRole(profile?.role))) {
          setResult({ action: 'answer_question', answer: 'Only Managers and Admins can approve requests.' });
          return;
        }
        const org = profile!.organization_id, me = profile!.id;
        const [l, c, r] = await Promise.all(['leave_requests', 'comp_off_requests', 'attendance_regularization_requests'].map((t) =>
          supabase.from(t).select('id').eq('organization_id', org).eq('status', 'Pending').neq('employee_id', me)));
        const err = l.error || c.error || r.error;
        if (err) throw new Error(err.message);
        const ids = (d: { id: string }[] | null) => (d ?? []).map((x) => x.id);
        const b = { leaves: ids(l.data), compOffs: ids(c.data), regs: ids(r.data) };
        if (!b.leaves.length && !b.compOffs.length && !b.regs.length) setResult({ action: 'answer_question', answer: 'There are no pending requests to approve.' });
        else setBulk(b);
        return;
      }
      const readOnly = earlier ? null : readOnlyIntent(text);
      if (readOnly) {
        setResult({ action: 'answer_question', answer: await answerReadOnly(readOnly) });
        return;
      }
      const now = new Date();
      const att = await supabase.from('attendance_logs').select('status, check_in_at, check_out_at').eq('employee_id', profile!.id).eq('work_date', ymd(now)).maybeSingle();
      const todayAttendance = att.data
        ? `${att.data.status}, checked in ${new Date(att.data.check_in_at as string).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${att.data.check_out_at ? ', checked out' : ', not checked out'}`
        : 'No check-in yet today';
      const events = await fetchEventBalances(profile!.id);
      const eventLeft = Object.fromEntries(events.map((b) => [b.key, b.remaining]));
      let res = (earlier ? null : applyLeaveShortcut(text, eventLeft)) ?? await askHrCopilot(request, {
        today: ymd(now), weekday: now.toLocaleDateString('en-US', { weekday: 'long' }), name: profile!.full_name,
        balances: { casual: Number(profile!.casual_leave_balance), sick: Number(profile!.sick_leave_balance), earned: Number(profile!.earned_leave_balance), compOff: Number(profile!.comp_off_balance), ...eventLeft },
        nextHoliday: holiday ? { name: holiday.name, date: holiday.holiday_date } : null,
        todayAttendance,
      });
      const hm = await fetchHolidayMap();
      setHmap(hm);
      res = resolveCompOff(request, res, hm, todayYmd());
      // Only leave moves off weekends and holidays; comp-off credit is claimed for exactly those days.
      if (res.action === 'apply_leave') {
        const next = nextWorkingDay(res.start_date, hm);
        if (next.reason) {
          const tmr = new Date(now); tmr.setDate(tmr.getDate() + 1);
          const label = res.start_date === ymd(now) ? 'Today' : res.start_date === ymd(tmr) ? 'Tomorrow' : fmtShortDay(res.start_date);
          const orig = label === fmtShortDay(res.start_date) ? label : `${label} (${fmtShortDay(res.start_date)})`;
          const why = next.reason === 'weekend' ? 'a weekend' : `a holiday (${next.reason})`;
          setInfo(`${orig} is ${why}, so the next working day (${fmtShortDay(next.date)}) has been selected.`);
          res.start_date = next.date;
          if (res.end_date < next.date) res.end_date = next.date;
        }
      }
      if (res.action === 'ask_follow_up') {
        setPending(`${request}\nYou asked: ${res.question}`);
        setPrompt('');
      }
      setResult(res);
    } catch (e) {
      console.error('[hr-copilot] request failed', e);
      setPending(earlier);
      const why = e instanceof Error ? e.message : 'Unknown error';
      const raw = import.meta.env.DEV && e instanceof AiError && e.detail ? ` Raw reply: ${e.detail.slice(0, 300)}` : '';
      setError(e instanceof AiError ? `The AI service failed (${why}). Leave balance and next holiday questions still work.${raw}` : `Copilot failed: ${why}`);
    }
    finally { setBusy(false); }
  }

  async function approveAll() {
    if (!bulk) return;
    setBusy(true); setError(null);
    try {
      const jobs: [string, Promise<{ error: { message: string } | null }>][] = [
        ...bulk.leaves.map((id) => ['leave', supabase.rpc('decide_leave', { p_id: id, p_approve: true }) as never] as [string, Promise<{ error: { message: string } | null }>]),
        ...bulk.compOffs.map((id) => ['comp-off', supabase.rpc('decide_comp_off', { p_id: id, p_approve: true }) as never] as [string, Promise<{ error: { message: string } | null }>]),
        ...bulk.regs.map((id) => ['regularization', supabase.rpc('decide_regularization', { p_id: id, p_approve: true, p_notes: null }) as never] as [string, Promise<{ error: { message: string } | null }>]),
      ];
      const res = await Promise.all(jobs.map(([, p]) => p));
      const failed = res.filter((x) => x.error).length;
      const ok = res.length - failed;
      setDone(`Approved ${ok} request(s): ${bulk.leaves.length} leave, ${bulk.compOffs.length} comp-off, ${bulk.regs.length} regularization${failed ? `. ${failed} could not be approved.` : '.'}`);
      setBulk(null); setPrompt('');
    } catch (e) { setError(e instanceof Error ? e.message : 'Approval failed'); }
    finally { setBusy(false); }
  }

  async function confirm() {
    if (!result || (result.action === 'answer_question' || result.action === 'ask_follow_up')) return;
    if (result.action === 'apply_leave' && !(result.reason ?? '').trim()) return setReasonError('Please enter a reason for your leave request.');
    if (result.action === 'request_comp_off' && !(result.reason ?? '').trim()) return setReasonError('Please enter a reason for your comp-off request.');
    if (result.action === 'regularize_attendance' && !(result.reason ?? '').trim()) return setReasonError('Please enter a reason for your regularization request.');
    setReasonError(null);
    setBusy(true); setError(null);
    try {
      if (result.action === 'apply_leave') {
        const days = workingDaysBetween(result.start_date, result.end_date, hmap);
        if (days <= 0) throw new Error('That range has no working days.');
        const event = EVENT_TYPES.find((t) => t.value === result.leave_type);
        const col = BAL[result.leave_type as keyof typeof BAL];
        const available = event ? ((await fetchEventBalances(profile!.id)).find((b) => b.key === event.key)?.remaining ?? 0) : col ? Number(profile![col]) : null;
        if (available !== null && days > available) throw new Error(`You only have ${available} ${result.leave_type.toLowerCase()} day(s) available.`);
        const overlap = await findLeaveOverlap(profile!.id, result.start_date, result.end_date);
        if (overlap) throw new Error(overlap);
        const r = await supabase.from('leave_requests').insert({ employee_id: profile!.id, organization_id: profile!.organization_id, leave_type: result.leave_type, start_date: result.start_date, end_date: result.end_date, days_count: days, reason: result.reason.trim(), status: 'Pending' });
        if (r.error) throw new Error(r.error.message);
        setDone(`Leave request submitted (${days} day${days > 1 ? 's' : ''}, Pending approval).`);
      } else if (result.action === 'request_comp_off') {
        const existing = await supabase.from('comp_off_requests').select('worked_date').eq('employee_id', profile!.id).in('worked_date', result.dates).neq('status', 'Rejected');
        if (existing.error) throw new Error(existing.error.message);
        if (existing.data.length) throw new Error(`You already have a comp-off request for ${existing.data.map((x) => fmtWorked(x.worked_date as string)).join(', ')}.`);
        const r = await supabase.from('comp_off_requests').insert(result.dates.map((worked_date) => ({ employee_id: profile!.id, organization_id: profile!.organization_id, worked_date, reason: result.reason.trim() })));
        if (r.error) throw new Error(r.error.message);
        setDone(`Comp-off request submitted for ${result.dates.map(fmtWorked).join(', ')} (Pending approval).`);
      } else {
        const inAt = new Date(`${result.work_date}T${result.check_in}:00`);
        const outAt = result.check_out ? new Date(`${result.work_date}T${result.check_out}:00`) : null;
        if (outAt && outAt < inAt) throw new Error('Check-out must be after check-in.');
        const r = await supabase.from('attendance_regularization_requests').insert({ employee_id: profile!.id, organization_id: profile!.organization_id, work_date: result.work_date, requested_check_in_at: inAt.toISOString(), requested_check_out_at: outAt?.toISOString() ?? null, reason: result.reason.trim(), status: 'Pending' });
        if (r.error) throw new Error(r.error.code === '23505' ? 'You already have a pending regularization for that date.' : r.error.message);
        setDone('Regularization request submitted (Pending approval).');
      }
      setResult(null); setPrompt('');
      await refreshProfile();
    } catch (e) { setError(e instanceof Error ? e.message : 'Submit failed'); }
    finally { setBusy(false); }
  }

  const submit = (e: FormEvent) => { e.preventDefault(); void ask(prompt); };
  return (
    <section className="mb-6 rounded-xl border border-violet-300 bg-gradient-to-r from-violet-50 to-indigo-50 p-4 shadow-sm dark:border-violet-800 dark:from-violet-950/50 dark:to-indigo-950/50">
      <form onSubmit={submit} className="flex flex-wrap gap-2">
        <span className="self-center text-lg" aria-hidden>✨</span>
        <input className={`${inputCls} min-w-60 flex-1`} aria-label="HR Copilot command" placeholder={pending ? 'Type your reply, e.g. “from 5 Jan for 10 days”' : 'Ask HR Copilot… e.g. “Apply casual leave next Monday and Tuesday”'} value={prompt} onChange={(e) => setPrompt(e.target.value)} disabled={!aiEnabled} />
        <Button type="submit" disabled={busy || !prompt.trim() || !aiEnabled}>{busy && !result ? 'Thinking…' : 'Ask'}</Button>
      </form>
      <div className="mt-2 flex flex-wrap gap-2">
        {CHIPS.map((c) => <button key={c} type="button" disabled={busy || !aiEnabled} onClick={() => { setPrompt(c); void ask(c); }} className="rounded-full border border-violet-400 bg-white px-3 py-1 text-xs font-medium text-violet-900 hover:bg-violet-100 disabled:opacity-50 dark:border-violet-700 dark:bg-slate-900 dark:text-violet-200">{c}</button>)}
      </div>
      {!aiEnabled && <p className="mt-2 text-sm text-slate-700 dark:text-slate-300">{AI_MISSING_MSG}</p>}
      <div className="mt-2"><ErrorNote message={error} /></div>
      {done && <p role="status" className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">{done}</p>}
      {bulk && (
        <div className="mt-3 rounded-lg border border-slate-300 bg-white p-4 text-sm dark:border-slate-700 dark:bg-slate-900">
          <p className="font-semibold">Approve all {bulkTotal} pending request(s)?</p>
          <p className="mt-1">{bulk.leaves.length} leave · {bulk.compOffs.length} comp-off · {bulk.regs.length} attendance regularization</p>
          <div className="mt-3 flex gap-2"><Button variant="success" disabled={busy} onClick={() => void approveAll()}>{busy ? 'Approving…' : 'Confirm & Approve All'}</Button><Button variant="ghost" onClick={() => setBulk(null)}>Cancel</Button></div>
        </div>
      )}
      {result?.action === 'answer_question' && <p className="mt-3 rounded-lg bg-white p-3 text-sm dark:bg-slate-900">{result.answer}</p>}
      {result?.action === 'ask_follow_up' && <p role="status" className="mt-3 rounded-lg bg-white p-3 text-sm dark:bg-slate-900">{result.question}</p>}
      {(result?.action === 'apply_leave' || result?.action === 'regularize_attendance') && info && <p role="status" className="mt-3 rounded-lg border border-sky-300 bg-sky-50 px-3 py-2 text-sm text-sky-900 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-200">{info}</p>}
      {(result?.action === 'apply_leave' || result?.action === 'regularize_attendance' || result?.action === 'request_comp_off') && (
        <div className="mt-3 rounded-lg border border-slate-300 bg-white p-4 text-sm dark:border-slate-700 dark:bg-slate-900">
          {result.action === 'apply_leave' ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              <dt className="font-semibold">Request</dt><dd>{result.leave_type} leave</dd>
              <dt className="font-semibold">Dates</dt><dd>{fmtDate(result.start_date)} → {fmtDate(result.end_date)} ({workingDaysBetween(result.start_date, result.end_date, hmap)} working day(s))</dd>
              <dt className="font-semibold">Reason *</dt><dd><Field label="" error={reasonError}><textarea className={`${inputCls}${reasonError ? ' border-red-500 focus:border-red-500' : ''}`} rows={2} required aria-label="Reason" aria-invalid={!!reasonError} value={result.reason ?? ''} onChange={(e) => { setResult({ ...result, reason: e.target.value }); if (reasonError) setReasonError(null); }} /></Field></dd>
            </dl>
          ) : result.action === 'request_comp_off' ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              <dt className="font-semibold">Request</dt><dd>Comp-Off credit (days worked)</dd>
              <dt className="font-semibold">Dates</dt><dd>{result.dates.map(fmtWorked).join(', ')} ({result.dates.length} day(s))</dd>
              <dt className="font-semibold">Reason *</dt><dd><Field label="" error={reasonError}><textarea className={`${inputCls}${reasonError ? ' border-red-500 focus:border-red-500' : ''}`} rows={2} required aria-label="Reason" aria-invalid={!!reasonError} value={result.reason} onChange={(e) => { setResult({ ...result, reason: e.target.value }); if (reasonError) setReasonError(null); }} /></Field></dd>
            </dl>
          ) : (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              <dt className="font-semibold">Request</dt><dd>Attendance regularization</dd>
              <dt className="font-semibold">Date</dt><dd>{fmtDate(result.work_date)} ({parseYmd(result.work_date).toLocaleDateString(undefined, { weekday: 'long' })})</dd>
              <dt className="font-semibold">Time</dt><dd>{result.check_in} → {result.check_out || 'not specified'}</dd>
              <dt className="font-semibold">Reason *</dt><dd><Field label="" error={reasonError}><textarea className={`${inputCls}${reasonError ? ' border-red-500 focus:border-red-500' : ''}`} rows={2} required aria-label="Reason" aria-invalid={!!reasonError} value={result.reason ?? ''} onChange={(e) => { setResult({ ...result, reason: e.target.value }); if (reasonError) setReasonError(null); }} /></Field></dd>
            </dl>
          )}
          <div className="mt-3 flex gap-2"><Button variant="success" disabled={busy} onClick={() => void confirm()}>{busy ? 'Submitting…' : 'Confirm & Submit'}</Button><Button variant="ghost" onClick={() => { setResult(null); setInfo(null); setReasonError(null); }}>Cancel</Button></div>
        </div>
      )}
    </section>
  );
}
