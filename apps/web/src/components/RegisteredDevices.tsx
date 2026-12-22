import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useToast } from './Toast';
import { Button, Empty, Spinner } from './ui';
import { supabase } from '../lib/supabase';
import { useAsync } from '../lib/useAsync';
import { currentEndpoint, deviceLabel, removeDevice } from '../lib/push';
import { fmtDate } from '../lib/dates';

interface Device { id: string; endpoint: string; created_at: string }

export default function RegisteredDevices() {
  const { session } = useAuth();
  const toast = useToast();
  const uid = session!.user.id;
  const q = useAsync(async () => {
    const { data, error } = await supabase.from('push_subscriptions').select('id, endpoint, created_at').eq('user_id', uid).order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []) as Device[];
  }, [] as Device[]);
  const [mine, setMine] = useState<string | null>(null);
  useEffect(() => { void currentEndpoint().then(setMine); }, []);
  if (q.loading) return <Spinner />;
  if (q.data.length === 0) return <Empty hint="Tap “Enable Device Notifications” on a device to register it.">No devices registered.</Empty>;

  async function remove(d: Device) {
    if (!window.confirm(`Remove ${deviceLabel(d.endpoint)}? It will stop receiving push notifications.`)) return;
    try { await removeDevice(d.id, d.endpoint); toast.success('Device removed'); }
    catch (e) { toast.error(`Couldn't remove device: ${e instanceof Error ? e.message : e}`); }
    await q.reload();
  }

  return (
    <ul className="divide-y divide-slate-200 dark:divide-slate-800" aria-label="Registered devices">
      {q.data.map((d) => (
        <li key={d.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
          <div>
            <div className="font-medium">{deviceLabel(d.endpoint)}{d.endpoint === mine && <span className="ml-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">This device</span>}</div>
            <div className="text-xs text-slate-500">Added {fmtDate(d.created_at)}</div>
          </div>
          <Button variant="danger" onClick={() => void remove(d)}>Remove</Button>
        </li>
      ))}
    </ul>
  );
}
