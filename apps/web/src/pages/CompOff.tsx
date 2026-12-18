import { useEffect, useState, type FormEvent } from 'react';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { Badge, Button, Card, Empty, ErrorNote, Field, PageHeader, Spinner, inputCls, statusTone, td, th } from '../components/ui';
import { supabase } from '../lib/supabase';
import { unwrap, useAsync } from '../lib/useAsync';
import { useMembers } from '../lib/useMembers';
import { fmtDate, isWeekend, parseYmd, ymd, type HolidayMap } from '../lib/dates';
import type { CompOffRequest, Holiday } from '../lib/types';
import DatePickerField from '../components/DatePickerField';
import { fetchHolidayMap } from '../lib/holidays';
import { BriefBar, InsightChips, useAiBrief } from '../components/AiBrief';
import { notifyApprovers, notifyDecision } from '../lib/notify';
import { compOffInsights, type InsightMap } from '../lib/insights';

export default function CompOff() {
  const { profile, isManager, refreshProfile } = useAuth();
  const toast = useToast();
  const { name } = useMembers();
  const q = useAsync(async () => unwrap(await supabase.from('comp_off_requests').select('*').order('created_at', { ascending: false }), [] as CompOffRequest[]), [] as CompOffRequest[]);
  const hol = useAsync(async () => unwrap(await supabase.from('holiday_calendar').select('*'), [] as Holiday[]), [] as Holiday[]);
  const [hmap, setHmap] = useState<HolidayMap>(new Map());
  useEffect(() => { void fetchHolidayMap().then(setHmap); }, []);
  const [date, setDate] = useState('');
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function apply(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!reason.trim()) return setReasonError('Please enter a reason for your comp-off request.');
    setReasonError(null);
    if (!date) return setError('Please select the date you worked.');
    const d = parseYmd(date);
    const isHoliday = hmap.has(date) || hol.data.some((h) => h.holiday_date.slice(0, 10) === date);
    if (d > new Date()) return setError('You can only claim comp-off for a day you have already worked.');
    if (!isWeekend(d) && !isHoliday) return setError('Comp-Off can only be applied for work done on a weekend or company holiday.');
    if (q.data.some((r) => r.employee_id === profile!.id && r.worked_date === date && r.status !== 'Rejected')) return setError('You already have a request for that date.');
    setBusy(true);
    try {
      unwrap(await supabase.from('comp_off_requests').insert({ employee_id: profile!.id, organization_id: profile!.organization_id, worked_date: date, reason: reason.trim() }).select().single(), null);
      void notifyApprovers(profile!, 'New comp-off request', `${profile!.full_name} requested comp-off for ${fmtDate(date)}.`, '/comp-off');
      setDate(''); setReason('');
      await q.reload();
    } catch (err) { const m = err instanceof Error ? err.message : 'Failed'; setError(m); toast.error(`Couldn't submit comp-off request: ${m}`); }
    finally { setBusy(false); }
  }
  async function decide(id: string, approve: boolean) {
    setError(null);
    const { error: err } = await supabase.rpc('decide_comp_off', { p_id: id, p_approve: approve });
    if (err) { setError(err.message); toast.error(`Couldn't update the request: ${err.message}`); }
    else { const r = q.data.find((x) => x.id === id); if (r) void notifyDecision(profile!.organization_id, r.employee_id, 'Comp-off request', approve, '/comp-off'); }
    await q.reload();
    await refreshProfile();
  }
  const mine = q.data.filter((r) => r.employee_id === profile!.id);
  const pending = q.data.filter((r) => r.status === 'Pending' && r.employee_id !== profile!.id);
  const pendingKey = pending.map((r) => r.id).join(',') + hol.data.length;
  const ins = useAsync<InsightMap>(async () => (isManager ? compOffInsights(pending, hol.data) : new Map()), new Map());
  const [lastKey, setLastKey] = useState(pendingKey);
  if (lastKey !== pendingKey) { setLastKey(pendingKey); void ins.reload(); }
  const ai = useAiBrief(pending.map((r) => ({ id: r.id, kind: 'comp_off' as const, employee: name(r.employee_id), detail: `Comp-off for ${r.worked_date}${r.reason ? `: ${r.reason}` : ''}`, flags: (ins.data.get(r.id) ?? []).map((i) => i.text) })));

  return (
    <>
      <PageHeader title="Comp-Off" subtitle={`Balance: ${Number(profile!.comp_off_balance)} day(s). Claim a day for working a weekend or holiday.`} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Apply for comp-off">
          <form onSubmit={apply} className="space-y-3">
            <DatePickerField label="Date worked (weekend or holiday)" mode="non_working_days" holidays={hmap} value={date} maxDate={ymd(new Date())} onChange={setDate} />
            <p className="text-xs text-slate-500 dark:text-slate-400">Only weekends and company holidays can be selected for Comp-Off.</p>
            <Field label="Reason / work done *" error={reasonError}><textarea className={`${inputCls}${reasonError ? ' border-red-500 focus:border-red-500' : ''}`} rows={3} required aria-invalid={!!reasonError} value={reason} onChange={(e) => { setReason(e.target.value); if (reasonError) setReasonError(null); }} /></Field>
            <ErrorNote message={error} />
            <Button type="submit" disabled={busy} className="w-full">{busy ? 'Submitting…' : 'Submit request'}</Button>
          </form>
        </Card>
        <div className="space-y-6 lg:col-span-2">
          {isManager && (
            <Card title={`Pending approvals (${pending.length})`}>
              {pending.length > 0 && <BriefBar ai={ai} />}
              {pending.length === 0 ? <Empty hint="New requests from your team will appear here.">Nothing waiting for approval.</Empty> : (
                <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                  {pending.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <div className="text-sm"><div className="font-semibold">{name(r.employee_id)} · {fmtDate(r.worked_date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</div>{r.reason && <div className="text-slate-600 dark:text-slate-400">{r.reason}</div>}<InsightChips insights={ins.data.get(r.id)} tag={ai.tagFor(r.id)} /></div>
                      <div className="flex gap-2"><Button variant="success" onClick={() => void decide(r.id, true)}>Approve</Button><Button variant="danger" onClick={() => void decide(r.id, false)}>Reject</Button></div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
          <Card title="My requests">
            {q.loading ? <Spinner /> : mine.length === 0 ? <Empty hint="Worked a weekend or holiday? Submit a request with the form.">No comp-off requests yet.</Empty> : (
              <table className="w-full"><thead><tr><th className={th}>Date worked</th><th className={th}>Reason</th><th className={th}>Status</th></tr></thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {mine.map((r) => <tr key={r.id}><td className={td}>{fmtDate(r.worked_date)}</td><td className={td}>{r.reason ?? '—'}</td><td className={td}><Badge tone={statusTone(r.status)}>{r.status}</Badge></td></tr>)}
                </tbody></table>
            )}
            <div className="mt-2"><ErrorNote message={q.error} /></div>
          </Card>
        </div>
      </div>
    </>
  );
}
