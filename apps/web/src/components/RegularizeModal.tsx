import { useState, type FormEvent } from 'react';
import { Button, ErrorNote, Field } from './ui';
import { inputCls } from '../lib/uiStyles';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useToast } from './Toast';
import { fmtDate, parseYmd, todayYmd, ymd } from '../lib/dates';
import { notifyApprovers } from '../lib/notify';
import type { Attendance } from '../lib/types';

const hhmm = (iso: string | null | undefined) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const toIso = (date: string, time: string) => {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  return new Date(y, m - 1, d, h, mi).toISOString();
};

/** `log` = regularize an existing row; otherwise a missed day (date picker, no existing log allowed). */
export default function RegularizeModal({ log, onClose, onSaved }: { log?: Attendance; onClose: () => void; onSaved: () => void }) {
  const { profile } = useAuth();
  const toast = useToast();
  const yesterday = (() => { const d = parseYmd(todayYmd()); d.setDate(d.getDate() - 1); return ymd(d); })();
  const [date, setDate] = useState(log?.work_date ?? yesterday);
  const [inT, setInT] = useState(hhmm(log?.check_in_at));
  const [outT, setOutT] = useState(hhmm(log?.check_out_at));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!inT) return setError('Check-in time is required.');
    if (!reason.trim()) return setError('Reason is required.');
    if (!outT) return setError('Check-out time is required.');
    if (outT < inT) return setError('Check-out must be after check-in.');
    setBusy(true);
    try {
      const logId = log?.id ?? null;
      if (!log) {
        if (date > yesterday) throw new Error('Pick a past date.');
        const ex = await supabase.from('attendance_logs').select('id').eq('employee_id', profile!.id).eq('work_date', date).maybeSingle();
        if (ex.error) throw new Error(ex.error.message);
        if (ex.data) throw new Error('A log already exists for that day — use "Regularize" on its row instead.');
      }
      const r = await supabase.from('attendance_regularization_requests').insert({
        organization_id: profile!.organization_id, employee_id: profile!.id, attendance_log_id: logId, work_date: date,
        requested_check_in_at: toIso(date, inT), requested_check_out_at: toIso(date, outT),
        reason: reason.trim(), status: 'Pending',
      });
      if (r.error) throw new Error(r.error.code === '23505' ? 'A pending request already exists for that day.' : r.error.message);
      void notifyApprovers(profile!, 'New regularization request', `${profile!.full_name} requested attendance regularization for ${fmtDate(date)}.`, '/attendance');
      toast.success('Regularization request submitted successfully');
      onSaved();
    } catch (err) { const m = err instanceof Error ? err.message : 'Failed'; setError(m); toast.error(`Couldn't submit regularization request: ${m}`); }
    finally { setBusy(false); }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <form onSubmit={submit} onClick={(e) => e.stopPropagation()} className="w-full max-w-md space-y-3 rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
        <h2 className="text-lg font-bold">{log ? `Regularize ${fmtDate(log.work_date)}` : 'Regularize a missed day'}</h2>
        {!log && <Field label="Date"><input className={inputCls} type="date" required max={yesterday} value={date} onChange={(e) => setDate(e.target.value)} /></Field>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Check-In Time"><input className={inputCls} type="time" required value={inT} onChange={(e) => setInT(e.target.value)} /></Field>
          <Field label="Check-Out Time"><input className={inputCls} type="time" required value={outT} onChange={(e) => setOutT(e.target.value)} /></Field>
        </div>
        <Field label="Reason"><textarea className={inputCls} rows={3} required value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <ErrorNote message={error} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>{busy ? 'Submitting…' : 'Submit request'}</Button></div>
      </form>
    </div>
  );
}
