import { supabase } from './supabase';
import { tierOf } from './roles';

interface Target { user_id: string; title: string; message: string; link: string }

/** Insert notifications; logs (never throws) so core actions are not blocked. */
async function send(orgId: string, rows: Target[]) {
  if (rows.length === 0) return;
  const { error } = await supabase.from('notifications').insert(rows.map((r) => ({ ...r, organization_id: orgId })));
  if (error) console.error('Failed to insert notifications:', error.message);
}

/** Notify approvers (all managers and admins) of a new request. */
export async function notifyApprovers(p: { id: string; organization_id: string; full_name: string }, title: string, message: string, link: string) {
  try {
    const { data, error } = await supabase.from('team_members').select('id, role').eq('organization_id', p.organization_id).eq('is_active', true).neq('id', p.id);
    if (error) { console.error('Failed to load approvers:', error.message); return; }
    const people = data ?? [];
    const to = people.filter((m) => tierOf(m.role) !== 'employee');
    await send(p.organization_id, to.map((m) => ({ user_id: m.id, title, message, link })));
  } catch (e) { console.error('notifyApprovers failed:', e); }
}

/** Notify the requester of an approve/reject decision. */
export async function notifyDecision(orgId: string, employeeId: string, what: string, approved: boolean, link: string) {
  await send(orgId, [{ user_id: employeeId, title: `${what} ${approved ? 'approved' : 'rejected'}`, message: `Your ${what.toLowerCase()} was ${approved ? 'approved' : 'rejected'}.`, link }]);
}

/** Notify managers/admins that someone checked in or out. */
export async function notifyAttendance(p: { id: string; organization_id: string; full_name: string }, kind: 'in' | 'out') {
  await notifyApprovers(p, `Check-${kind}`, `${p.full_name} checked ${kind} at ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`, '/attendance');
}

/** Notify everyone in the org (except the author) of a new announcement. */
export async function notifyAnnouncement(p: { id: string; organization_id: string }, title: string) {
  try {
    const { data } = await supabase.from('team_members').select('id').eq('organization_id', p.organization_id).eq('is_active', true).neq('id', p.id);
    await send(p.organization_id, (data ?? []).map((m) => ({ user_id: m.id, title: 'New announcement', message: title, link: '/' })));
  } catch { /* fail silently */ }
}
