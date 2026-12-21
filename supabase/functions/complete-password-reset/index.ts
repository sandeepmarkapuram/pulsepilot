import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/cors.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: u, error } = await admin.auth.getUser(token);
    if (error || !u.user) return json({ error: 'Invalid session' }, 401);
    const { newPassword } = await req.json().catch(() => ({}));
    if (typeof newPassword !== 'string' || newPassword.length < 8) return json({ error: 'Password must be at least 8 characters' }, 400);
    const { error: pErr } = await admin.auth.admin.updateUserById(u.user.id, { password: newPassword });
    if (pErr) return json({ error: pErr.message }, 400);
    const { error: mErr } = await admin.from('team_members').update({ must_reset_password: false }).eq('id', u.user.id);
    if (mErr) return json({ error: mErr.message }, 400);
    return json({ ok: true });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : 'Unexpected error' }, 500);
  }
});
