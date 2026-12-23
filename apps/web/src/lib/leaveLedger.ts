import { supabase } from './supabase';

export const EVENT_TYPES = [
  { key: 'maternity', value: 'Maternity', label: 'Maternity' },
  { key: 'paternity', value: 'Paternity', label: 'Paternity' },
  { key: 'bereavement', value: 'Bereavement', label: 'Bereavement' },
] as const;

export interface EventBalance { key: string; allocated: number; carried: number; used: number; remaining: number; expiredPrev: number }

/** Active event-leave balances for a member (policy-gated: inactive policies are omitted). */
export async function fetchEventBalances(memberId: string): Promise<EventBalance[]> {
  const year = new Date().getFullYear();
  const [pol, led, used] = await Promise.all([
    supabase.from('leave_policies').select('leave_type,is_active'),
    supabase.from('leave_year_balances').select('leave_type,year,allocated,carried_forward,expired_days').eq('team_member_id', memberId).in('year', [year - 1, year]),
    supabase.from('leave_requests').select('leave_type,days_count').eq('employee_id', memberId).eq('status', 'Approved')
      .gte('start_date', `${year}-01-01`).lte('start_date', `${year}-12-31`),
  ]);
  const active = new Set((pol.data ?? []).filter((p) => p.is_active).map((p) => p.leave_type as string));
  const rows = (led.data ?? []) as { leave_type: string; year: number; allocated: number; carried_forward: number; expired_days: number }[];
  return EVENT_TYPES.filter((t) => active.has(t.key)).flatMap((t) => {
    const cur = rows.find((r) => r.leave_type === t.key && r.year === year);
    if (!cur) return [];
    const prev = rows.find((r) => r.leave_type === t.key && r.year === year - 1);
    const u = (used.data ?? []).filter((r) => String(r.leave_type).toLowerCase() === t.key).reduce((s, r) => s + Number(r.days_count), 0);
    const allocated = Number(cur.allocated); const carried = Number(cur.carried_forward);
    return [{ key: t.key, allocated, carried, used: u, remaining: Math.max(0, allocated + carried - u), expiredPrev: Number(prev?.expired_days ?? 0) }];
  });
}
