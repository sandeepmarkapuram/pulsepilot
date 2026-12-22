import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useToast } from './Toast';
import { Spinner } from './ui';
import { supabase } from '../lib/supabase';
import { useAsync } from '../lib/useAsync';

const EVENTS = [
  { key: 'leave_requests', label: 'Leave requests', hint: 'New requests from your team' },
  { key: 'attendance_regularization', label: 'Attendance regularization', hint: 'Regularization requests' },
  { key: 'announcements', label: 'Announcements', hint: 'Company announcements' },
] as const;
type Channel = 'push' | 'in_app';
type Prefs = Record<string, boolean>;

export default function NotificationPreferences() {
  const { session } = useAuth();
  const toast = useToast();
  const uid = session!.user.id;
  const q = useAsync(async () => {
    const { data, error } = await supabase.from('notification_preferences').select('*').eq('user_id', uid).maybeSingle();
    if (error) throw new Error(error.message);
    return (data ?? {}) as Prefs; // no row yet => everything enabled
  }, {} as Prefs);
  const [over, setOver] = useState<Prefs>({});
  const [busy, setBusy] = useState(false);
  if (q.loading) return <Spinner />;

  const val = (col: string) => over[col] ?? q.data[col] ?? true;
  async function toggle(ev: string, ch: Channel) {
    const col = `${ev}_${ch}`;
    const next = !val(col);
    setOver((o) => ({ ...o, [col]: next }));
    setBusy(true);
    const { error } = await supabase.from('notification_preferences').upsert({ user_id: uid, [col]: next, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
    setBusy(false);
    if (error) { setOver((o) => ({ ...o, [col]: !next })); toast.error(`Couldn't save preference: ${error.message}`); }
  }

  return (
    <table className="w-full text-sm" aria-label="Notification preferences">
      <thead>
        <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          <th className="pb-2">Event</th><th className="pb-2 text-center">Push</th><th className="pb-2 text-center">In-app</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
        {EVENTS.map((e) => (
          <tr key={e.key}>
            <td className="py-2.5"><div className="font-medium">{e.label}</div><div className="text-xs text-slate-500">{e.hint}</div></td>
            {(['push', 'in_app'] as const).map((ch) => (
              <td key={ch} className="py-2.5 text-center">
                <input type="checkbox" className="h-4 w-4 accent-indigo-600" disabled={busy} checked={val(`${e.key}_${ch}`)} onChange={() => void toggle(e.key, ch)} aria-label={`${e.label} ${ch === 'push' ? 'push' : 'in-app'}`} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
