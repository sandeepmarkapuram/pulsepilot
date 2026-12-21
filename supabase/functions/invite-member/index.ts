import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/cors.ts';

const ADMIN_ROLES = ['admin', 'hr_admin', 'org_admin', 'super_admin'];
const ALLOWED_ROLES = ['hr_admin', 'hr_manager', 'recruiter', 'admin', 'manager', 'employee', 'team_lead'];

function tempPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const b = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(b, (x) => chars[x % chars.length]).join('') + '#9';
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (!token) return json({ error: 'Not signed in' }, 401);
    const { data: u, error: uErr } = await admin.auth.getUser(token);
    if (uErr || !u.user) return json({ error: 'Invalid session' }, 401);

    const { data: caller } = await admin.from('team_members')
      .select('organization_id, role, is_active').eq('id', u.user.id).maybeSingle();
    if (!caller || caller.is_active === false || !ADMIN_ROLES.includes(caller.role))
      return json({ error: 'Only organization admins can invite members' }, 403);

    const b = await req.json().catch(() => ({}));
    const email = String(b.email ?? '').trim().toLowerCase();
    const fullName = String(b.fullName ?? '').trim();
    const role = String(b.role ?? 'recruiter');
    if (!email || !fullName) return json({ error: 'Full name and email are required' }, 400);
    if (!ALLOWED_ROLES.includes(role)) return json({ error: `Invalid role: ${role}` }, 400);

    const { data: dup } = await admin.from('team_members').select('id').ilike('email', email).maybeSingle();
    if (dup) return json({ error: 'A member with this email already exists' }, 409);

    const password = typeof b.password === 'string' && b.password.length >= 8 ? b.password : tempPassword();
    // Sends Supabase's invite email; the user is created with invited_at set.
    const { data: created, error: cErr } = await admin.auth.admin.inviteUserByEmail(email, {
      data: { full_name: fullName },
    });
    // Also set a known temporary password so the invitee can sign in directly (app forces a reset at first login).
    if (!cErr && created?.user) {
      const { error: pErr } = await admin.auth.admin.updateUserById(created.user.id, { password, email_confirm: true });
      if (pErr) { await admin.auth.admin.deleteUser(created.user.id); return json({ error: `Could not set password: ${pErr.message}` }, 400); }
    }
    if (cErr || !created.user) {
      const dupAuth = /already|registered|exists/i.test(cErr?.message ?? '');
      return json({ error: dupAuth ? 'A user with this email already exists' : (cErr?.message ?? 'Could not create user') }, dupAuth ? 409 : 400);
    }

    const row: Record<string, unknown> = {
      id: created.user.id, organization_id: caller.organization_id, email, full_name: fullName,
      role, designation: b.designation ? String(b.designation).trim() : null,
      is_active: true, must_reset_password: true,
    };
    if (b.reporting_manager_id) row.reporting_manager_id = b.reporting_manager_id;
    const { error: mErr } = await admin.from('team_members').upsert(row, { onConflict: 'id' });
    if (mErr) {
      await admin.auth.admin.deleteUser(created.user.id);
      return json({ error: `Could not create team member: ${mErr.message}` }, 400);
    }
    return json({ member: { id: created.user.id, email, role }, tempPassword: password, emailSent: true, status: 'invited' });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : 'Unexpected error' }, 500);
  }
});
