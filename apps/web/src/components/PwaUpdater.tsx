import { useEffect } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';

/** Keeps the (iOS Home Screen) PWA fresh: re-checks for a new build on focus and reloads once when one is ready. */
export default function PwaUpdater() {
  const { needRefresh: [needRefresh], updateServiceWorker } = useRegisterSW({
    onRegisteredSW(_url, reg) {
      if (!reg) return;
      const check = () => { if (document.visibilityState === 'visible') void reg.update().catch(() => {}); };
      document.addEventListener('visibilitychange', check);
      window.addEventListener('focus', check);
      window.addEventListener('pageshow', check);
      setInterval(check, 5 * 60_000);
      check();
    },
  });
  useEffect(() => {
    if (!needRefresh) return;
    if (sessionStorage.getItem('pp-reloaded') === '1') { sessionStorage.removeItem('pp-reloaded'); return; }
    sessionStorage.setItem('pp-reloaded', '1');
    void updateServiceWorker(true);
  }, [needRefresh, updateServiceWorker]);
  return null;
}
