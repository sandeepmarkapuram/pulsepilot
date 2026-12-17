import { useCallback, useEffect, useRef, useState } from 'react';

/** Runs `fn` on mount and whenever `reload()` is called. Errors are surfaced, not thrown. */
export function useAsync<T>(fn: () => Promise<T>, initial: T) {
  const [data, setData] = useState<T>(initial);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const reload = useCallback(async () => {
    setError(null);
    try { setData(await fnRef.current()); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  return { data, loading, error, reload };
}

/** Supabase returns `{ error }` rather than throwing; unwrap it. */
export function unwrap<T>(r: { data: unknown; error: { message: string } | null }, fallback: T): T {
  if (r.error) throw new Error(r.error.message);
  return (r.data as T | null) ?? fallback;
}
