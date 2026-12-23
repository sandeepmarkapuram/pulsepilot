import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';
import { corsHeaders, json } from '../_shared/cors.ts';

// Database Webhook target: INSERT on public.notifications -> Web Push to all of the user's devices.
// Secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (+ built-in SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY).
// Deploy with --no-verify-jwt; protect with the optional WEBHOOK_SECRET header check below.

// notification.type -> notification_preferences column.
const PUSH_PREF_COLUMN: Record<string, string> = {
  leave_request: 'leave_requests_push',
  regularization: 'attendance_regularization_push',
  attendance_regularization: 'attendance_regularization_push',
  announcement: 'announcements_push',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  try {
    const secret = Deno.env.get('WEBHOOK_SECRET');
    if (secret && req.headers.get('x-webhook-secret') !== secret) return json({ error: 'Unauthorized' }, 401);

    const pub = Deno.env.get('VAPID_PUBLIC_KEY');
    const priv = Deno.env.get('VAPID_PRIVATE_KEY');
    const subject = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:admin@pulsepilot.app';
    if (!pub || !priv) return json({ error: 'VAPID keys not configured' }, 500);
    webpush.setVapidDetails(subject, pub, priv);

    const payload = await req.json();
    if (payload?.type !== 'INSERT' || payload?.table !== 'notifications' || !payload?.record?.user_id) {
      return json({ skipped: true });
    }
    const rec = payload.record as { user_id: string; title?: string; message?: string; link?: string; type?: string | null; entity_id?: string | null };

    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    // Respect the recipient's push preference for this event type (no row / unknown type => enabled).
    const prefCol = PUSH_PREF_COLUMN[rec.type ?? ''];
    if (prefCol) {
      const { data: pref, error: prefErr } = await db.from('notification_preferences').select(prefCol).eq('user_id', rec.user_id).maybeSingle();
      if (prefErr) console.error('[send-push] preference lookup failed, sending anyway', prefErr.message);
      else if (pref && (pref as Record<string, boolean>)[prefCol] === false) return json({ skipped: true, reason: 'push disabled by user preference' });
    }
    const { data: subs, error } = await db.from('push_subscriptions').select('id, endpoint, p256dh, auth').eq('user_id', rec.user_id);
    if (error) throw error;

    const body = JSON.stringify({ title: rec.title || 'PulsePilot', body: rec.message ?? '', type: rec.type ?? null, entity_id: rec.entity_id ?? null, link: rec.link || '/', url: rec.link || '/' });
    let sent = 0, removed = 0, failed = 0;
    await Promise.all((subs ?? []).map(async (s) => {
      let host = 'unknown';
      try { host = new URL(s.endpoint).host; } catch { /* keep default */ }
      try {
        const r = await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, { TTL: 86400 });
        sent++;
        console.log(`[send-push] ${r.statusCode} ${host}`);
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) {
          removed++;
          await db.from('push_subscriptions').delete().eq('id', s.id);
          console.log(`[send-push] ${code} ${host} stale subscription removed`);
        } else {
          failed++;
          console.error(`[send-push] ${code ?? 'error'} ${host}`, (e as Error).message);
        }
      }
    }));
    return json({ sent, removed, failed });
  } catch (e) {
    console.error('[send-push] error', (e as Error).message);
    return json({ error: (e as Error).message }, 500);
  }
});
