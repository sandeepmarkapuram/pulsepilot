import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { showDeviceNotification } from '../lib/push';
import { useToast } from './Toast';
import { DeviceNotifToggle } from './DeviceNotifToggle';

interface Notif { id: string; title: string; message: string | null; link: string | null; is_read: boolean; created_at: string }

const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

export default function NotificationBell() {
  const { profile } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<Notif[]>([]);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const ref = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const uid = profile?.id;

  const fetchAll = useCallback(async () => {
    if (!uid) return null;
    const { data, error } = await supabase.from('notifications').select('id, title, message, link, is_read, created_at')
      .eq('user_id', uid).order('created_at', { ascending: false }).limit(30);
    const c = await supabase.from('notifications').select('id', { count: 'exact', head: true }).eq('user_id', uid).eq('is_read', false);
    return { items: error ? null : ((data ?? []) as Notif[]), unread: !c.error && c.count !== null ? c.count : null };
  }, [uid]);

  const load = useCallback(async () => {
    const r = await fetchAll();
    if (!r) return;
    if (r.items) setItems(r.items);
    if (r.unread !== null) setUnread(r.unread);
  }, [fetchAll]);

  useEffect(() => {
    let cancelled = false;
    const tick = () => void fetchAll().then((r) => {
      if (cancelled || !r) return;
      if (r.items) setItems(r.items);
      if (r.unread !== null) setUnread(r.unread);
    });
    tick();
    const t = setInterval(tick, 60_000);
    return () => { cancelled = true; clearInterval(t); };
  }, [fetchAll]);

  useEffect(() => {
    if (!uid) return;
    const ch = supabase.channel(`notif-${uid}`).on('postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${uid}` },
      (payload) => {
        const n = payload.new as Notif;
        setItems((l) => [n, ...l.filter((x) => x.id !== n.id)].slice(0, 30));
        if (!n.is_read) setUnread((c) => c + 1);
        toast.notify(n.title, n.message, n.link ? () => nav(n.link!) : undefined);
        void showDeviceNotification(n.title, n.message ?? '');
      }).subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [uid, toast, nav]);

  // Popover is portaled to <body> (the sidebar clips/contains fixed children), anchored to the bell's rect.
  const place = useCallback(() => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || window.innerWidth < 768) { setPos(null); return; } // mobile: full-width sheet via CSS
    const w = 320;
    setPos({ left: Math.max(12, Math.min(r.right + 8, window.innerWidth - w - 12)), top: Math.max(12, Math.min(r.top, window.innerHeight - 200)) });
  }, []);

  useEffect(() => {
    if (!open) return;
    place();
    const h = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || panelRef.current?.contains(t)) return;
      setOpen(false);
    };
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', h);
    document.addEventListener('keydown', k);
    window.addEventListener('resize', place);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); window.removeEventListener('resize', place); };
  }, [open, place]);

  const shown = filter === 'unread' ? items.filter((n) => !n.is_read) : items;

  async function click(n: Notif) {
    setOpen(false);
    if (!n.is_read) {
      setItems((l) => l.map((x) => (x.id === n.id ? { ...x, is_read: true } : x)));
      setUnread((c) => Math.max(0, c - 1));
      await supabase.from('notifications').update({ is_read: true }).eq('id', n.id);
    }
    if (n.link) nav(n.link);
  }
  async function markAll() {
    setItems((l) => l.map((x) => ({ ...x, is_read: true })));
    setUnread(0);
    await supabase.from('notifications').update({ is_read: true }).eq('user_id', uid!).eq('is_read', false);
  }

  return (
    <div ref={ref} className="relative">
      <button onClick={() => { setOpen((o) => !o); if (!open) void load(); }} aria-label="Notifications"
        className="relative grid h-9 w-9 place-items-center rounded-lg text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 0 1-3.4 0" /></svg>
        {unread > 0 && <span className="absolute -right-0.5 -top-0.5 grid min-w-4 place-items-center rounded-full bg-rose-600 px-1 text-[10px] font-bold leading-4 text-white">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && createPortal(
        <div ref={panelRef} style={pos ? { left: pos.left, top: pos.top } : undefined}
          className="fixed left-3 right-3 top-16 z-[60] max-h-[75dvh] overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl md:right-auto md:w-80 md:max-h-[70vh] dark:border-slate-700 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5 dark:border-slate-800">
            <span className="text-sm font-bold">Notifications</span>
            <button onClick={() => void markAll()} disabled={unread === 0} className="text-xs font-medium text-indigo-700 hover:underline disabled:opacity-40 dark:text-indigo-400">Mark all as read</button>
          </div>
          <div role="tablist" aria-label="Filter notifications" className="flex gap-1 border-b border-slate-200 px-4 py-2 dark:border-slate-800">
            {(['all', 'unread'] as const).map((f) => (
              <button key={f} role="tab" aria-selected={filter === f} onClick={() => setFilter(f)}
                className={`rounded-full px-3 py-1 text-xs font-semibold ${filter === f ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'}`}>
                {f === 'all' ? 'All' : `Unread${unread > 0 ? ` (${unread})` : ''}`}
              </button>
            ))}
          </div>
          <div className="border-b border-slate-200 px-4 py-2 dark:border-slate-800"><DeviceNotifToggle compact /></div>
          <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
            {shown.length === 0 && <li className="p-6 text-center text-sm text-slate-500"><div className="font-medium">{filter === 'unread' ? 'No unread notifications.' : "You're all caught up."}</div><div className="text-xs">Approvals and updates will show up here.</div></li>}
            {shown.map((n) => (
              <li key={n.id}>
                <button onClick={() => void click(n)} className={`block w-full px-4 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800 ${n.is_read ? '' : 'border-l-4 border-indigo-600 bg-indigo-50 dark:bg-indigo-950/40'}`}>
                  <div className="flex items-start justify-between gap-2">
                    <span className={`text-sm ${n.is_read ? 'font-medium' : 'font-bold'}`}>{!n.is_read && <span aria-hidden className="mr-1.5 inline-block h-2 w-2 rounded-full bg-indigo-600" />}{n.title}</span>
                    <span className="shrink-0 text-xs text-slate-500">{ago(n.created_at)}</span>
                  </div>
                  {n.message && <p className="text-xs text-slate-600 dark:text-slate-400">{n.message}</p>}
                </button>
              </li>
            ))}
          </ul>
        </div>,
        document.body,
      )}
    </div>
  );
}
