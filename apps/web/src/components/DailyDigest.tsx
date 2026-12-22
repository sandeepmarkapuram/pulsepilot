import { useEffect, useState } from 'react';
import { Button } from './ui';
import { supabase } from '../lib/supabase';
import { AI_MISSING_MSG, aiEnabled, generateManagerBriefing, type PendingItem } from '../lib/ai';
import { recruPilotConflicts } from '../lib/insights';
import { useMembers } from '../lib/useMembers';
import { useAuth } from '../context/AuthContext';
import type { CompOffRequest, LeaveRequest, RegularizationRequest } from '../lib/types';
import { todayYmd } from '../lib/dates';

/** Manager-only: AI summary of pending approvals + RecruPilot coverage alert. Never throws. */
export default function DailyDigest({ total }: { total: number }) {
  const { profile } = useAuth();
  const { name } = useMembers();
  const [summary, setSummary] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [alerts, setAlerts] = useState<{ employee_id: string; candidates: number }[]>([]);

  useEffect(() => {
    let off = false;
    void (async () => {
      // Colleague leave comes from the reason-free RPC, never straight from leave_requests.
      const r = await supabase.rpc('team_leaves_between', { p_from: todayYmd(), p_to: '2099-12-31' });
      if (off || r.error) return;
      const rows = ((r.data ?? []) as Pick<LeaveRequest, 'employee_id' | 'status' | 'end_date'>[]).filter((x) => x.employee_id !== profile!.id);
      setAlerts(await recruPilotConflicts(rows));
    })();
    return () => { off = true; };
  }, [profile]);

  async function generate() {
    setBusy(true); setError(null);
    try {
      const me = profile!.id;
      const [l, c, g] = await Promise.all([
        supabase.from('leave_requests').select('*').eq('status', 'Pending').neq('employee_id', me).limit(10),
        supabase.from('comp_off_requests').select('*').eq('status', 'Pending').neq('employee_id', me).limit(10),
        supabase.from('attendance_regularization_requests').select('*').eq('status', 'Pending').neq('employee_id', me).limit(10),
      ]);
      const items: PendingItem[] = [
        ...((l.data ?? []) as LeaveRequest[]).map((r) => ({ id: r.id, kind: 'leave' as const, employee: name(r.employee_id), detail: `${r.leave_type} ${r.start_date}→${r.end_date}`, flags: [] })),
        ...((c.data ?? []) as CompOffRequest[]).map((r) => ({ id: r.id, kind: 'comp_off' as const, employee: name(r.employee_id), detail: `Comp-off for ${r.worked_date}`, flags: [] })),
        ...((g.data ?? []) as RegularizationRequest[]).map((r) => ({ id: r.id, kind: 'regularization' as const, employee: name(r.employee_id), detail: `Regularize ${r.work_date}`, flags: [] })),
      ];
      setSummary((await generateManagerBriefing(items)).summary);
    } catch (e) { setError(e instanceof Error ? e.message : 'Digest failed'); }
    finally { setBusy(false); }
  }

  return (
    <div className="mb-3 space-y-2">
      <div className="rounded-lg border border-violet-300 bg-violet-50 p-3 text-sm dark:border-violet-800 dark:bg-violet-950/40">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-violet-900 dark:text-violet-200">✨ AI Daily Digest</span>
          <Button variant="ghost" disabled={busy || !aiEnabled || total === 0} title={aiEnabled ? undefined : AI_MISSING_MSG} onClick={() => void generate()}>{busy ? 'Thinking…' : summary ? 'Refresh' : 'Summarize'}</Button>
        </div>
        <p className="mt-1.5 text-slate-900 dark:text-slate-100">
          {!aiEnabled ? AI_MISSING_MSG : total === 0 ? 'Nothing is waiting for your approval.' : summary ?? 'Click Summarize for a 2-sentence digest of what is pending.'}
        </p>
        {error && <p role="alert" className="mt-1 text-rose-700 dark:text-rose-300">{error}</p>}
      </div>
      {alerts.length > 0 && (
        <div role="alert" className="rounded-lg border border-amber-500 bg-amber-100 p-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">
          <b>RecruPilot coverage:</b> {alerts.map((a) => `${name(a.employee_id)} has ${a.candidates} active candidate${a.candidates > 1 ? 's' : ''}`).join('; ')} and an approved/pending leave.
        </div>
      )}
    </div>
  );
}
