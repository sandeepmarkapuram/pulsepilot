import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { Badge, Button, Card, Empty, ErrorNote, Field, PageHeader, Spinner } from '../components/ui';
import { inputCls, statusTone, td, th } from '../lib/uiStyles';
import { supabase } from '../lib/supabase';
import { unwrap, useAsync } from '../lib/useAsync';
import { useMembers } from '../lib/useMembers';
import { isApproverRole } from '../lib/roles';
import { fmtDate, nonWorkingReason, workingDaysBetween, type HolidayMap } from '../lib/dates';
import DatePickerField from '../components/DatePickerField';
import { fetchHolidayMap } from '../lib/holidays';
import type { LeaveRequest, LeaveType } from '../lib/types';
import { BriefBar, InsightChips } from '../components/AiBrief';
import { useAiBrief } from '../lib/useAiBrief';
import { findLeaveOverlap, bookedDates } from '../lib/leaveOverlap';
import LeaveBalances from '../components/LeaveBalances';
import { leaveInsights } from '../lib/insights';
import { fetchEventBalances, type EventBalance } from '../lib/leaveLedger';

const TYPES: { value: LeaveType; label: string; balance?: 'casual_leave_balance' | 'sick_leave_balance' | 'earned_leave_balance' | 'comp_off_balance' }[] = [
  { value: 'Casual', label: 'Casual', balance: 'casual_leave_balance' },
  { value: 'Sick', label: 'Sick', balance: 'sick_leave_balance' },
  { value: 'Earned', label: 'Earned', balance: 'earned_leave_balance' },
  { value: 'Comp Off', label: 'Comp Off', balance: 'comp_off_balance' },
  { value: 'Unpaid', label: 'Unpaid' },
  { value: 'Maternity', label: 'Maternity Leave' },
  { value: 'Paternity', label: 'Paternity Leave' },
  { value: 'Bereavement', label: 'Bereavement Leave' },
];
const EVENT_VALUES = ['Maternity', 'Paternity', 'Bereavement'];
const label = (t: string) => TYPES.find((x) => x.value === t)?.label ?? t;

export default function Leaves() {
  const { profile, refreshProfile } = useAuth();
  const toast = useToast();
  const { name } = useMembers();
  const q = useAsync(async () => unwrap(await supabase.from('leave_requests').select('*').order('created_at', { ascending: false }), [] as LeaveRequest[]), [] as LeaveRequest[]);
  const ev = useAsync(() => fetchEventBalances(profile!.id), [] as EventBalance[]);
  const evLeft = (v: string) => ev.data.find((b) => b.key === v.toLowerCase())?.remaining;
  const visibleTypes = TYPES.filter((t) => !EVENT_VALUES.includes(t.value) || ev.data.some((b) => b.key === t.value.toLowerCase()));
  const [type, setType] = useState<LeaveType>('Casual');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [balanceKey, setBalanceKey] = useState(0);
  const [hmap, setHmap] = useState<HolidayMap>(new Map());
  useEffect(() => { void fetchHolidayMap().then(setHmap); }, []);
  const days = start && end && end >= start ? workingDaysBetween(start, end, hmap) : 0;
  let zeroMsg: string | null = null;
  if (start && end && end >= start && days === 0) {
    const r = start === end ? nonWorkingReason(start, hmap) : null;
    zeroMsg = r === 'weekend' ? 'Selected date falls on a weekend. Leaves cannot be applied on weekends.'
      : r ? `Selected date is a company holiday (${r}). Leaves cannot be applied on holidays.`
      : 'Selected range only includes weekends/holidays. Please choose working days.';
  }
  const booked = bookedDates(q.data.filter((r) => r.employee_id === profile!.id));
  const meta = TYPES.find((t) => t.value === type)!;
  const available = meta.balance ? Number(profile![meta.balance]) : EVENT_VALUES.includes(type) ? (evLeft(type) ?? 0) : null;

  async function apply(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!reason.trim()) return setReasonError('Please enter a reason for your leave request.');
    setReasonError(null);
    if (!start || !end) return setError('Please select both From and To dates.');
    if (end < start) return setError('End date cannot be before start date.');
    if (start === end && nonWorkingReason(start, hmap)) return setError(zeroMsg ?? 'Leaves cannot be applied on weekends or company holidays.');
    if (days <= 0) return setError(zeroMsg ?? 'Pick a range that includes at least one working day.');
    if (available !== null && days > available) return setError(`You only have ${available} ${meta.label.toLowerCase()} day(s) available.`);
    setBusy(true);
    try {
      const overlap = await findLeaveOverlap(profile!.id, start, end);
      if (overlap) { setError(overlap); toast.error(overlap); return; }
      unwrap(await supabase.from('leave_requests').insert({ employee_id: profile!.id, organization_id: profile!.organization_id, leave_type: type, start_date: start, end_date: end, days_count: days, reason: reason.trim() }).select().single(), null);
      // Approver notifications are created by the notify_leave_request DB trigger.
      setReason(''); setStart(''); setEnd('');
      toast.success('Leave applied successfully');
      await q.reload();
    } catch (err) { const m = err instanceof Error ? err.message : 'Failed'; setError(m); toast.error(`Couldn't submit leave request: ${m}`); }
    finally { setBusy(false); }
  }

  async function decide(id: string, approve: boolean) {
    setError(null);
    const { error: err } = await supabase.rpc('decide_leave', { p_id: id, p_approve: approve });
    if (err) { setError(err.message); toast.error(`Couldn't update the request: ${err.message}`); }
    else toast.success(`Leave ${approve ? 'approved' : 'rejected'} successfully`);
    await q.reload();
    await refreshProfile(); await ev.reload();
    setBalanceKey((k) => k + 1);
  }

  async function cancel(r: LeaveRequest) {
    const extra = r.status === 'Approved' ? ' Your leave balance will be restored immediately.' : '';
    if (!window.confirm(`Cancel your ${label(r.leave_type)} leave (${fmtDate(r.start_date)} → ${fmtDate(r.end_date)})?${extra}`)) return;
    setError(null);
    const { error: err } = await supabase.rpc('cancel_leave', { p_leave_id: r.id });
    if (err) { setError(err.message); toast.error(`Couldn't cancel leave: ${err.message}`); }
    else toast.success('Leave cancelled');
    await q.reload();
    await refreshProfile(); await ev.reload();
    setBalanceKey((k) => k + 1);
  }

  // Deep link from a push/bell notification: /leaves?leave=<id>[&action=approve|reject]. Never decides without confirmation.
  const [params, setParams] = useSearchParams();
  const focusId = params.get('leave');
  const focusAction = params.get('action');
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!focusId || q.loading || handled.current === focusId + focusAction) return;
    handled.current = focusId + focusAction;
    const clear = () => setParams((p) => { p.delete('action'); return p; }, { replace: true });
    const r = q.data.find((x) => x.id === focusId);
    document.getElementById(`leave-${focusId}`)?.scrollIntoView({ block: 'center' });
    if (!focusAction) return;
    clear();
    if (!r) { toast.error('That leave request is no longer available.'); return; }
    if (r.status !== 'Pending') { toast.error(`That request was already ${r.status.toLowerCase()}.`); return; }
    if (focusAction !== 'approve' && focusAction !== 'reject') return;
    const approve = focusAction === 'approve';
    // Deferred so the blocking confirm runs after the page has painted.
    setTimeout(() => { if (window.confirm(`${approve ? 'Approve' : 'Reject'} ${name(r.employee_id)}'s ${label(r.leave_type)} leave (${fmtDate(r.start_date)} → ${fmtDate(r.end_date)})?`)) void decide(r.id, approve); }, 300);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId, focusAction, q.loading]);

  const isManager = isApproverRole(profile!.role);
  const mine = q.data.filter((r) => r.employee_id === profile!.id);
  const pending = q.data.filter((r) => r.status === 'Pending' && (r.employee_id !== profile!.id));

  const insights = leaveInsights(q.data, pending);
  const ai = useAiBrief(pending.map((r) => ({ id: r.id, kind: 'leave' as const, employee: name(r.employee_id), detail: `${r.leave_type} leave ${r.start_date} to ${r.end_date} (${r.days_count}d)${r.reason ? `: ${r.reason}` : ''}`, flags: (insights.get(r.id) ?? []).map((i) => i.text) })));

  return (
    <>
      <PageHeader title="Leaves" subtitle="Apply for time off and track approvals." />
      <Card title="My leave balances" className="mb-6"><LeaveBalances member={profile!} refreshKey={balanceKey} /></Card>
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Apply for leave" className="lg:col-span-1">
          <form onSubmit={apply} className="space-y-3">
            <Field label="Leave type">
              <select className={inputCls} value={type} onChange={(e) => setType(e.target.value as LeaveType)}>
                {visibleTypes.map((t) => <option key={t.value} value={t.value}>{t.label}{t.balance ? ` (${Number(profile![t.balance])} left)` : evLeft(t.value) !== undefined ? ` (${evLeft(t.value)} left)` : ''}</option>)}
              </select>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              <DatePickerField label="From Date" mode="working_days" holidays={hmap} disabledDates={booked} value={start} onChange={(v) => { setStart(v); if (!end || end < v) setEnd(v); }} />
              <DatePickerField label="To Date" mode="working_days" holidays={hmap} disabledDates={booked} value={end} minDate={start || undefined} onChange={setEnd} />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Weekends and company holidays are disabled.</p>
            <p className="text-sm text-slate-600 dark:text-slate-400">{days} working day(s) (weekends &amp; holidays excluded)</p>
            {zeroMsg && <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-400">{zeroMsg}</p>}
            <Field label="Reason *" error={reasonError}><textarea className={`${inputCls}${reasonError ? ' border-red-500 focus:border-red-500' : ''}`} rows={3} required aria-invalid={!!reasonError} value={reason} onChange={(e) => { setReason(e.target.value); if (reasonError) setReasonError(null); }} /></Field>
            <ErrorNote message={error} />
            <Button type="submit" disabled={busy || days === 0} className="w-full">{busy ? 'Submitting…' : 'Submit request'}</Button>
          </form>
        </Card>
        <div className="space-y-6 lg:col-span-2">
          {isManager && (
            <Card title={`Pending approvals (${pending.length})`}>
              {pending.length > 0 && <BriefBar ai={ai} />}
              {pending.length === 0 ? <Empty hint="New requests from your team will appear here.">Nothing waiting for approval.</Empty> : (
                <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                  {pending.map((r) => (
                    <li key={r.id} id={`leave-${r.id}`} className={`flex flex-wrap items-center justify-between gap-3 py-3${focusId === r.id ? ' rounded-lg bg-indigo-50 px-2 dark:bg-indigo-950/40' : ''}`}>
                      <div className="text-sm">
                        <div className="font-semibold">{name(r.employee_id)} · {label(r.leave_type)} · {r.days_count}d</div>
                        <div className="text-slate-600 dark:text-slate-400">{fmtDate(r.start_date)} → {fmtDate(r.end_date)}{r.reason && ` · ${r.reason}`}</div>
                        <InsightChips insights={insights.get(r.id)} tag={ai.tagFor(r.id)} />
                      </div>
                      <div className="flex gap-2"><Button variant="success" onClick={() => void decide(r.id, true)}>Approve</Button><Button variant="danger" onClick={() => void decide(r.id, false)}>Reject</Button></div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
          <Card title="My requests">
            {q.loading ? <Spinner /> : mine.length === 0 ? <Empty hint="Use the form to apply for time off — your requests will show up here.">You haven't applied for any leave.</Empty> : (
              <div className="overflow-x-auto"><table className="w-full"><thead><tr><th className={th}>Type</th><th className={th}>Dates</th><th className={th}>Days</th><th className={th}>Status</th><th className={th}></th></tr></thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {mine.map((r) => <tr key={r.id}><td className={td}>{label(r.leave_type)}</td><td className={td}>{fmtDate(r.start_date)} → {fmtDate(r.end_date)}</td><td className={td}>{r.days_count}</td><td className={td}><Badge tone={statusTone(r.status)}>{r.status}</Badge></td><td className={td}>{(r.status === 'Pending' || r.status === 'Approved') && <Button variant="danger" onClick={() => void cancel(r)}>Cancel</Button>}</td></tr>)}
                </tbody></table></div>
            )}
            <div className="mt-2"><ErrorNote message={q.error} /></div>
          </Card>
        </div>
      </div>
    </>
  );
}
