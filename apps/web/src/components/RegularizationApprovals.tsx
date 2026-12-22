import { useState } from 'react';
import { Button, Card, Empty, ErrorNote, Spinner } from './ui';
import { supabase } from '../lib/supabase';
import { unwrap, useAsync } from '../lib/useAsync';
import { useMembers } from '../lib/useMembers';
import { useAuth } from '../context/AuthContext';
import { isApproverRole } from '../lib/roles';
import { fmtDate, fmtTime } from '../lib/dates';
import type { RegularizationRequest } from '../lib/types';
import { BriefBar, InsightChips } from './AiBrief';
import { useAiBrief } from '../lib/useAiBrief';
import { notifyDecision } from '../lib/notify';
import { regularizationInsights, type InsightMap } from '../lib/insights';

/** Pending regularization queue; renders nothing unless the user has the Manager role. */
export default function RegularizationApprovals({ onDecided }: { onDecided?: () => void }) {
  const { profile } = useAuth();
  const { name } = useMembers();
  const allowed = isApproverRole(profile?.role);
  const q = useAsync(async () => allowed
    ? unwrap(await supabase.from('attendance_regularization_requests').select('*').eq('status', 'Pending').neq('employee_id', profile!.id).order('created_at'), [] as RegularizationRequest[])
    : [], [] as RegularizationRequest[]);
  const ins = useAsync<InsightMap>(async () => regularizationInsights(q.data), new Map());
  const [lastKey, setLastKey] = useState('');
  const key = q.data.map((r) => r.id).join(',');
  if (lastKey !== key) { setLastKey(key); void ins.reload(); }
  const ai = useAiBrief(q.data.map((r) => ({ id: r.id, kind: 'regularization' as const, employee: name(r.employee_id), detail: `Regularize ${r.work_date} ${fmtTime(r.requested_check_in_at)}-${fmtTime(r.requested_check_out_at)}: ${r.reason}`, flags: (ins.data.get(r.id) ?? []).map((i) => i.text) })));
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  if (!allowed) return null;

  async function decide(id: string, approve: boolean) {
    setError(null);
    const { error: err } = await supabase.rpc('decide_regularization', { p_id: id, p_approve: approve, p_notes: notes[id]?.trim() || null });
    if (err) setError(err.message);
    else { const r = q.data.find((x) => x.id === id); if (r) void notifyDecision(profile!.organization_id, r.employee_id, 'Attendance regularization', approve, '/attendance'); }
    await q.reload();
    onDecided?.();
  }

  return (
    <Card title={`Regularization approvals (${q.data.length})`}>
      {q.data.length > 0 && <BriefBar ai={ai} />}
      {q.loading ? <Spinner /> : q.data.length === 0 ? <Empty>No regularization requests waiting.</Empty> : (
        <ul className="divide-y divide-slate-200 dark:divide-slate-800">
          {q.data.map((r) => (
            <li key={r.id} className="space-y-2 py-3 text-sm">
              <div className="font-semibold">{name(r.employee_id)} · {fmtDate(r.work_date, { weekday: 'short', day: 'numeric', month: 'short' })}</div>
              <div className="text-slate-600 dark:text-slate-400">In {fmtTime(r.requested_check_in_at)} → Out {fmtTime(r.requested_check_out_at)} · {r.reason}</div>
              <InsightChips insights={ins.data.get(r.id)} tag={ai.tagFor(r.id)} />
              <div className="flex flex-wrap gap-2">
                <input className="min-w-40 flex-1 rounded-lg border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700" placeholder="Notes (optional)" value={notes[r.id] ?? ''} onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} />
                <Button variant="success" onClick={() => void decide(r.id, true)}>Approve</Button>
                <Button variant="danger" onClick={() => void decide(r.id, false)}>Reject</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2"><ErrorNote message={error ?? q.error} /></div>
    </Card>
  );
}
