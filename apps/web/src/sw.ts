/// <reference lib="webworker" />
// Custom service worker (vite-plugin-pwa injectManifest): precache + runtime caching + Web Push.
import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { NetworkFirst } from 'workbox-strategies';

declare const self: { __WB_MANIFEST: Array<string | { url: string; revision: string | null }> };

const sw = globalThis as unknown as ServiceWorkerGlobalScope;

sw.skipWaiting();
sw.addEventListener('activate', (e) => e.waitUntil(sw.clients.claim()));

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);
registerRoute(({ request }) => request.mode === 'navigate', new NetworkFirst({ cacheName: 'html', networkTimeoutSeconds: 4 }));
registerRoute(({ url }) => url.pathname.startsWith('/api') || url.hostname.endsWith('supabase.co'), new NetworkFirst({ cacheName: 'api', networkTimeoutSeconds: 4 }));

interface PushPayload { title?: string; body?: string; url?: string; link?: string; type?: string | null; entity_id?: string | null }

sw.addEventListener('push', (event) => {
  let d: PushPayload;
  try { d = event.data ? (event.data.json() as PushPayload) : {}; } catch { d = { body: event.data?.text() }; }
  const title = d.title || 'PulsePilot';
  event.waitUntil(sw.registration.showNotification(title, {
    body: d.body ?? '',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    data: { url: d.link || d.url || '/', type: d.type ?? null, entityId: d.entity_id ?? null },
    // Leave requests are only pushed to approvers, so offer quick actions.
    ...(d.type === 'leave_request' && d.entity_id ? { actions: [{ action: 'approve', title: 'Approve' }, { action: 'reject', title: 'Reject' }] } : {}),
  } as NotificationOptions));
});

sw.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = (event.notification.data as { url?: string; type?: string | null; entityId?: string | null } | undefined) ?? {};
  // Security: a service worker can't safely read the Supabase session, so Approve/Reject never call the API from here.
  // They open the exact request with ?action=…; the signed-in app asks for explicit confirmation before calling decide_leave
  // (which re-checks the caller's role/RLS server-side). Body click deep-links to the request without an action.
  const url = new URL(data.url || '/', sw.location.origin);
  if (data.type === 'leave_request' && data.entityId) {
    url.pathname = '/leaves';
    url.searchParams.set('leave', data.entityId);
    if (event.action === 'approve' || event.action === 'reject') url.searchParams.set('action', event.action);
  }
  const target = url.href;
  event.waitUntil((async () => {
    const wins = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (new URL(w.url).origin === sw.location.origin) {
        await w.focus();
        if ('navigate' in w) { try { await w.navigate(target); } catch { /* ignore */ } }
        return;
      }
    }
    await sw.clients.openWindow(target);
  })());
});
