import { supabase } from './supabase';
import { unwrap, useAsync } from './useAsync';

export interface TeamLeave { employee_id: string; full_name: string; leave_type: string; start_date: string; end_date: string }

/** Approved leaves overlapping [from, to] for the whole org (via security-definer RPC). */
export function useTeamLeaves(from: string, to: string) {
  const q = useAsync(async () => unwrap(await supabase.rpc('team_leaves_between', { p_from: from, p_to: to }), [] as TeamLeave[]), [] as TeamLeave[]);
  return q;
}
