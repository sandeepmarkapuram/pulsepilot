import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../components/Toast';

/** Runs `fn` on mount and whenever `reload()` is called. Errors are surfaced, not thrown. */
export function useAsync<T>(fn: () => Promise<T>, initial: T) {
  const [data, setData] = useState<T>(initial);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const toastRef = useRef(toast);
  const fnRef = useRef(fn);
  useEffect(() => { toastRef.current = toast; fnRef.current = fn; });
  const reload = useCallback(async () => {
    setError(null);
    try { setData(await fnRef.current()); }
    catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      toastRef.current.error(`Couldn't load data: ${msg}`);
    }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const d = await fnRef.current();
        if (!cancelled) setData(d);
      } catch (e) {
        if (cancelled) return;
        const msg = e instanceof Error ? e.message : String(e);
        setError(msg);
        toastRef.current.error(`Couldn't load data: ${msg}`);
      } finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, []);
  return { data, loading, error, reload };
}

/** Supabase returns `{ error }` rather than throwing; unwrap it. */
export function unwrap<T>(r: { data: unknown; error: { message: string } | null }, fallback: T): T {
  if (r.error) throw new Error(r.error.message);
  return (r.data as T | null) ?? fallback;
}
