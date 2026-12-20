import { supabase } from './supabase';
import { unwrap, useAsync } from './useAsync';

export interface TeamLeave { employee_id: string; full_name: string; leave_type: string; start_date: string; end_date: string }

/** Approved leaves overlapping [from, to] for the whole org (via security-definer RPC). */
export function useTeamLeaves(from: string, to: string) {
  // The RPC names the column employee_name; expose it as full_name for the UI.
  const q = useAsync(async () => {
    const rows = unwrap(await supabase.rpc('team_leaves_between', { p_from: from, p_to: to }), [] as (Omit<TeamLeave, 'full_name'> & { employee_name?: string; full_name?: string })[]);
    return rows.map((r) => ({ ...r, full_name: r.full_name ?? r.employee_name ?? 'Employee' })) as TeamLeave[];
  }, [] as TeamLeave[]);
  return q;
}
