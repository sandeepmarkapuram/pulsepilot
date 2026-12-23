import { useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { useAsync } from '../lib/useAsync';
import type { Profile } from '../lib/types';
import { EVENT_TYPES, fetchEventBalances, type EventBalance } from '../lib/leaveLedger';

interface LedgerRow { leave_type: string; year: number; allocated: number; carried_forward: number; expired_days: number }

const ROWS = [
  ['casual', 'Casual', 'casual_leave_balance'],
  ['sick', 'Sick', 'sick_leave_balance'],
  ['earned', 'Earned', 'earned_leave_balance'],
] as const;

/** Live balances (source of truth) plus this year's carried-forward and last year's expired days from the ledger. */
export default function LeaveBalances({ member, refreshKey = 0 }: { member: Profile; refreshKey?: number }) {
  const year = new Date().getFullYear();
  const q = useAsync(async () => {
    const { data } = await supabase.from('leave_year_balances').select('leave_type,year,allocated,carried_forward,expired_days')
      .eq('team_member_id', member.id).in('year', [year - 1, year]);
    return (data ?? []) as LedgerRow[];
  }, [] as LedgerRow[]);
  const ev = useAsync(() => fetchEventBalances(member.id), [] as EventBalance[]);
  const { reload: reloadLedger } = q;
  const { reload: reloadEvents } = ev;
  // Bumped by the parent after a decision or cancellation; 0 is the initial mount, already loaded above.
  useEffect(() => {
    if (refreshKey) { void reloadLedger(); void reloadEvents(); }
  }, [refreshKey, reloadLedger, reloadEvents]);
  const get = (t: string, y: number) => q.data.find((r) => r.leave_type === t && r.year === y);

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {ROWS.map(([t, label, col]) => {
        const cur = get(t, year); const prev = get(t, year - 1);
        const cf = Number(cur?.carried_forward ?? 0); const exp = Number(prev?.expired_days ?? 0);
        return (
          <div key={t} className="rounded-lg bg-slate-100 p-3 text-center dark:bg-slate-800">
            <div className="text-2xl font-bold tabular-nums">{Number(member[col] ?? 0)}</div>
            <div className="text-xs font-medium text-slate-600 dark:text-slate-400">{label}</div>
            {cur && <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">of {Number(cur.allocated) + cf} ({Number(cur.allocated)} + {cf} carried)</div>}
            {exp > 0 && <div className="text-[11px] text-rose-600 dark:text-rose-400">{exp} expired in {year - 1}</div>}
          </div>
        );
      })}
      {ev.data.map((b) => (
        <div key={b.key} className="rounded-lg bg-slate-100 p-3 text-center dark:bg-slate-800">
          <div className="text-2xl font-bold tabular-nums">{b.remaining}</div>
          <div className="text-xs font-medium text-slate-600 dark:text-slate-400">{EVENT_TYPES.find((t) => t.key === b.key)?.label}</div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">of {b.allocated + b.carried} · {b.used} used</div>
          {b.expiredPrev > 0 && <div className="text-[11px] text-rose-600 dark:text-rose-400">{b.expiredPrev} expired in {year - 1}</div>}
        </div>
      ))}
      <div className="rounded-lg bg-slate-100 p-3 text-center dark:bg-slate-800">
        <div className="text-2xl font-bold tabular-nums">{Number(member.comp_off_balance ?? 0)}</div>
        <div className="text-xs font-medium text-slate-600 dark:text-slate-400">Comp-Off</div>
      </div>
    </div>
  );
}
