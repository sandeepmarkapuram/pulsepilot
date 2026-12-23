import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import CheckInCard from '../components/CheckInCard';
import { Badge, Card, Empty, ErrorNote, PageHeader, Spinner, Button } from '../components/ui';
import { statusTone, td, th } from '../lib/uiStyles';
import { supabase } from '../lib/supabase';
import { unwrap, useAsync } from '../lib/useAsync';
import { fmtDate, fmtHours, fmtTime, parseYmd, ymd } from '../lib/dates';
import RegularizeModal from '../components/RegularizeModal';
import RegularizationApprovals from '../components/RegularizationApprovals';
import ExportCsv from '../components/ExportCsv';
import { isApproverRole } from '../lib/roles';
import type { Attendance, RegularizationRequest } from '../lib/types';

export default function AttendancePage() {
  const { profile } = useAuth();
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const from = ymd(month);
  const to = ymd(new Date(month.getFullYear(), month.getMonth() + 1, 0));
  const q = useAsync(async () => unwrap(await supabase.from('attendance_logs').select('*').eq('employee_id', profile!.id).gte('work_date', from).lte('work_date', to).order('work_date', { ascending: false }), [] as Attendance[]), [] as Attendance[]);
  const [last, setLast] = useState(from);
  if (last !== from) { setLast(from); void q.reload(); }

  const regs = useAsync(async () => unwrap(await supabase.from('attendance_regularization_requests').select('*').eq('employee_id', profile!.id).order('created_at', { ascending: false }), [] as RegularizationRequest[]), [] as RegularizationRequest[]);
  const [modal, setModal] = useState<{ log?: Attendance } | null>(null);
  const pendingDates = new Set(regs.data.filter((r) => r.status === 'Pending').map((r) => r.work_date));
  const byDate = new Map(q.data.map((a) => [a.work_date, a]));
  const lead = (month.getDay() + 6) % 7; // Monday-first grid
  const daysIn = parseYmd(to).getDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: daysIn }, (_, i) => i + 1)];
  const shift = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  const total = q.data.reduce((s, a) => s + (a.total_hours ?? 0), 0);
  const approver = isApproverRole(profile?.role);

  return (
    <>
      <PageHeader title="Attendance" subtitle="Check in, check out and review your month." />
      <div className="space-y-6">
        <Card title="Daily log" action={<Button variant="ghost" onClick={() => setModal({})}>Regularize a Missed Day</Button>}>
          {q.loading ? <Spinner /> : q.data.length === 0 ? <Empty hint="Use the Check in button below to log your first day, or regularize a missed day.">No attendance recorded this month.</Empty> : (
            <div className="overflow-x-auto">
              <table className="w-full"><thead><tr><th className={th}>Date</th><th className={th}>Check in</th><th className={th}>Check out</th><th className={th}>Total hours</th><th className={th}>Status</th><th className={th}>Regularization</th></tr></thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {q.data.map((a) => (
                    <tr key={a.id}><td className={td}>{fmtDate(a.work_date, { weekday: 'short', day: 'numeric', month: 'short' })}</td><td className={td}>{fmtTime(a.check_in_at)}</td><td className={td}>{fmtTime(a.check_out_at)}</td><td className={td}>{fmtHours(a.total_hours)}</td><td className={td}><Badge tone={statusTone(a.status)}>{a.status}</Badge></td>
                      <td className={td}>{pendingDates.has(a.work_date) ? <Badge tone="amber">Pending Regularization</Badge> : <Button variant="ghost" onClick={() => setModal({ log: a })}>Regularize</Button>}</td></tr>
                  ))}
                </tbody></table>
            </div>
          )}
        </Card>
        <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-2">
          <div className="flex flex-col gap-6 [&>:last-child]:flex-1">
            <CheckInCard onChange={() => void q.reload()} />
            {approver && <ExportCsv />}
          </div>
          <Card title={month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
            action={<div className="flex gap-2"><Button variant="ghost" onClick={() => shift(-1)}>‹ Prev</Button><Button variant="ghost" onClick={() => shift(1)}>Next ›</Button></div>}>
            <ErrorNote message={q.error} />
            <div className="grid grid-cols-7 gap-1.5 text-center text-xs">
              {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="py-1 font-semibold text-slate-500">{d}</div>)}
              {cells.map((day, i) => {
                if (day === null) return <div key={`b${i}`} />;
                const key = ymd(new Date(month.getFullYear(), month.getMonth(), day));
                const a = byDate.get(key);
                const tone = a ? (a.status === 'Present' ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200' : a.status === 'Half Day' ? 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200' : 'bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200') : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400';
                return <div key={key} title={a ? `${a.status} · ${fmtHours(a.total_hours)}` : 'No record'} className={`rounded-lg py-2 font-medium ${tone}`}>{day}</div>;
              })}
            </div>
            <p className="mt-3 text-sm text-slate-600 dark:text-slate-400">{q.data.length} days recorded · {total.toFixed(1)} hours this month</p>
          </Card>
        </div>
        {(approver || regs.data.length > 0) && (
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
          {regs.data.length > 0 && (
            <Card title="My regularization requests" className={approver ? '' : 'lg:col-span-2'}>
              <ul className="space-y-1 text-sm">{regs.data.slice(0, 10).map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-2"><span>{fmtDate(r.work_date)} · {fmtTime(r.requested_check_in_at)} → {fmtTime(r.requested_check_out_at)}{r.reviewer_notes && ` · “${r.reviewer_notes}”`}</span><Badge tone={statusTone(r.status)}>{r.status}</Badge></li>
              ))}</ul>
            </Card>
          )}
            {approver && (
              <div className={regs.data.length > 0 ? '' : 'lg:col-span-2'}>
                <RegularizationApprovals />
              </div>
            )}
          </div>
        )}
      </div>
      {modal && <RegularizeModal log={modal.log} onClose={() => setModal(null)} onSaved={() => { setModal(null); void regs.reload(); }} />}
    </>
  );
}
