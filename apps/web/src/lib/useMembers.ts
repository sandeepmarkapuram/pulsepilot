import { supabase } from './supabase';
import { unwrap, useAsync } from './useAsync';
import type { Member } from './types';

const COLS = 'id, full_name, email, role, designation, is_active, date_of_birth, joining_date, reporting_manager_id';

/** Directory of the caller's organization (RLS-scoped). */
export function useMembers() {
  const q = useAsync(async () => unwrap(await supabase.from('team_members').select(COLS).order('full_name'), [] as Member[]), [] as Member[]);
  const byId = new Map(q.data.map((m) => [m.id, m]));
  const name = (id: string) => byId.get(id)?.full_name ?? 'Former member';
  return { ...q, members: q.data, byId, name };
}
