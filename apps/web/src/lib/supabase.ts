import { createClient } from '@supabase/supabase-js';

const real = (v: string | undefined) => (v && !v.trim().startsWith('YOUR_') ? v.trim() : undefined);
const url = real(import.meta.env.VITE_SUPABASE_URL);
const anonKey = real(import.meta.env.VITE_SUPABASE_ANON_KEY);

export const isConfigured = Boolean(url && anonKey && URL.canParse(url));
export const supabase = createClient(url ?? 'http://localhost:54321', anonKey ?? 'missing-anon-key');

export const WORKER_URL: string = import.meta.env.VITE_WORKER_URL || 'http://localhost:8001';
export const RECRUPILOT_URL: string = import.meta.env.VITE_RECRUPILOT_URL || 'http://localhost:5173';

/** Authenticated JSON call to the shared RecruPilot worker. */
export async function workerJson<T>(path: string, method: string, body?: unknown): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const res = await fetch(`${WORKER_URL}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(data.session ? { Authorization: `Bearer ${data.session.access_token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
  return json;
}
