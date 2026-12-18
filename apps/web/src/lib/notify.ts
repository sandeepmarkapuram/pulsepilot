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

/** Notify approvers (all managers and admins) of a new request. */
export async function notifyApprovers(p: { id: string; organization_id: string; full_name: string }, title: string, message: string, link: string) {
  try {
    const { data } = await supabase.from('team_members').select('id, role').eq('organization_id', p.organization_id).eq('is_active', true).neq('id', p.id);
    const people = data ?? [];
    const to = people.filter((m) => tierOf(m.role) !== 'employee');
    await send(p.organization_id, to.map((m) => ({ user_id: m.id, title, message, link })));
  } catch { /* fail silently */ }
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
