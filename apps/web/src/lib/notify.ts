import { supabase } from './supabase';
import { tierOf } from './roles';

interface Target { user_id: string; title: string; message: string; link: string }

/** Insert notifications; never throws so core actions are not blocked. */
async function send(orgId: string, rows: Target[]) {
  try {
    if (rows.length === 0) return;
    await supabase.from('notifications').insert(rows.map((r) => ({ ...r, organization_id: orgId })));
  } catch { /* fail silently */ }
}

/** Notify approvers (managers, or org admins when the org has no manager) of a new request. */
export async function notifyApprovers(p: { id: string; organization_id: string; full_name: string }, title: string, message: string, link: string) {
  try {
    const { data } = await supabase.from('team_members').select('id, role').eq('organization_id', p.organization_id).eq('is_active', true).neq('id', p.id);
    const people = data ?? [];
    let to = people.filter((m) => tierOf(m.role) === 'manager');
    if (to.length === 0) to = people.filter((m) => tierOf(m.role) === 'admin');
    await send(p.organization_id, to.map((m) => ({ user_id: m.id, title, message, link })));
  } catch { /* fail silently */ }
}

/** Notify the requester of an approve/reject decision. */
export async function notifyDecision(orgId: string, employeeId: string, what: string, approved: boolean, link: string) {
  await send(orgId, [{ user_id: employeeId, title: `${what} ${approved ? 'approved' : 'rejected'}`, message: `Your ${what.toLowerCase()} was ${approved ? 'approved' : 'rejected'}.`, link }]);
}
