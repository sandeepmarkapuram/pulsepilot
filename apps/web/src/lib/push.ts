import { supabase } from './supabase';

export const pushSupported = () => typeof window !== 'undefined' && 'Notification' in window;

export async function requestDevicePermission(): Promise<NotificationPermission> {
  if (!pushSupported()) return 'denied';
  const p = await Notification.requestPermission();
  if (p === 'granted') void subscribePush();
  return p;
}

/** Fire a local notification (service worker first, then Notification fallback). */
export async function showDeviceNotification(title: string, body: string) {
  if (!pushSupported() || Notification.permission !== 'granted') return;
  const opts = { body, icon: '/pwa-192x192.png' };
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
    if (reg) { await reg.showNotification(title, opts); return; }
  } catch { /* fall through */ }
  try { new Notification(title, opts); } catch { /* unsupported */ }
}

function b64ToBytes(s: string) {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/**
 * Save a Web Push subscription (requires VITE_VAPID_PUBLIC_KEY; no-op otherwise).
 * iOS needs a Home Screen (standalone) PWA and permission granted from a user tap (see requestDevicePermission).
 */
export async function subscribePush() {
  try {
    const key = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;
    if (!key) { console.warn('[push] VITE_VAPID_PUBLIC_KEY not set; skipping subscription'); return; }
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) { console.warn('[push] Push not supported in this browser/mode'); return; }
    if (Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
    const j = sub.toJSON();
    const { data } = await supabase.auth.getUser();
    if (!data.user || !j.endpoint || !j.keys) return;
    const { error } = await supabase.from('push_subscriptions').upsert({ user_id: data.user.id, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }, { onConflict: 'endpoint' });
    if (error) console.error('[push] could not save subscription', error.message);
  } catch (e) {
    console.error('[push] subscribe failed', e);
  }
}
