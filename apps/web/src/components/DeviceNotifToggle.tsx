import { useState } from 'react';
import { pushSupported, requestDevicePermission } from '../lib/push';

export function DeviceNotifToggle({ compact = false }: { compact?: boolean }) {
  const [perm, setPerm] = useState<NotificationPermission>(pushSupported() ? Notification.permission : 'denied');
  if (!pushSupported()) return <p className="text-xs text-slate-500">Device notifications aren't supported here. On iPhone, add the app to your Home Screen first.</p>;
  if (perm === 'granted') return <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">✓ Device notifications enabled</p>;
  if (perm === 'denied') return <p className="text-xs text-slate-500">Notifications are blocked. Enable them in your browser/device settings.</p>;
  return (
    <div className={compact ? '' : 'space-y-2'}>
      {!compact && <p className="text-sm text-slate-600 dark:text-slate-400">Get alerts for approvals and announcements on this device.</p>}
      <button onClick={() => void requestDevicePermission().then(setPerm)} className="text-xs font-semibold text-indigo-700 hover:underline dark:text-indigo-400">Enable Device Notifications</button>
    </div>
  );
}
