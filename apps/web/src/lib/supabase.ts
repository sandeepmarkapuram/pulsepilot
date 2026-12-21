import { createClient } from '@supabase/supabase-js';

const real = (v: string | undefined) => (v && !v.trim().startsWith('YOUR_') ? v.trim() : undefined);
const url = real(import.meta.env.VITE_SUPABASE_URL);
const anonKey = real(import.meta.env.VITE_SUPABASE_ANON_KEY);

export const isConfigured = Boolean(url && anonKey && URL.canParse(url));
export const supabase = createClient(url ?? 'http://localhost:54321', anonKey ?? 'missing-anon-key');

export const RECRUPILOT_URL: string = import.meta.env.VITE_RECRUPILOT_URL || 'http://localhost:5173';

/** Invoke a Supabase Edge Function; surfaces the function's JSON error message. */
export async function invokeFn<T>(name: string, body: unknown): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body: body as Record<string, unknown> });
  if (error) {
    let msg = error.message;
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      const j = await ctx.json().catch(() => null) as { error?: string } | null;
      if (j?.error) msg = j.error;
    }
    throw new Error(msg);
  }
  return data as T;
}
