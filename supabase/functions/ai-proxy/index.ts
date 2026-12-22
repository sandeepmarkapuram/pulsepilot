import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/cors.ts';

// Server-side Groq proxy. The key lives in Supabase secrets (GROQ_API_KEY), never in the browser.
const API = 'https://api.groq.com/openai/v1';
const EXCLUDE = /whisper|tts|playai|orpheus|guard|safeguard|embed|moderation|transcribe/i;
const REASONING = /qwen3|deepseek-r1|gpt-oss|reason|\br1\b|qwq|thinking/i;
const PREFER = /instant|8b|instruct|versatile|70b|scout|maverick|kimi/i;
const MAX_CHARS = 20000;

let cache: { at: number; ids: string[] } | null = null;
const badModels = new Set<string>();

async function models(key: string): Promise<string[]> {
  if (cache && Date.now() - cache.at < 10 * 60_000) return cache.ids;
  const res = await fetch(`${API}/models`, { headers: { Authorization: `Bearer ${key}` } });
  if (!res.ok) throw new Error(`Could not list AI models (${res.status})`);
  const data = (await res.json()) as { data?: { id: string; active?: boolean }[] };
  const score = (id: string) => (REASONING.test(id) ? 0 : 10) + (PREFER.test(id) ? 3 : 0) + (/instant|8b/i.test(id) ? 2 : 0);
  const ids = (data.data ?? []).filter((m) => m.active !== false && !EXCLUDE.test(m.id)).map((m) => m.id).sort((a, b) => score(b) - score(a));
  if (!ids.length) throw new Error('No active AI chat models are available.');
  cache = { at: Date.now(), ids };
  return ids;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  try {
    const key = Deno.env.get('GROQ_API_KEY')?.trim();
    if (!key) return json({ error: 'AI is not configured on the server (GROQ_API_KEY secret missing).' }, 503);

    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (!token) return json({ error: 'Not signed in' }, 401);
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: u, error: uErr } = await sb.auth.getUser(token);
    if (uErr || !u.user) return json({ error: 'Invalid session' }, 401);
    const { data: member } = await sb.from('team_members').select('is_active').eq('id', u.user.id).maybeSingle();
    if (!member || member.is_active === false) return json({ error: 'Account not active' }, 403);

    const b = await req.json().catch(() => ({}));
    const system = String(b.system ?? '');
    const user = String(b.user ?? '');
    if (!user || system.length + user.length > MAX_CHARS) return json({ error: 'Invalid request' }, 400);
    const wantJson = b.json === true;
    const temperature = Math.min(1, Math.max(0, Number(b.temperature ?? 0.3)));

    const candidates = (await models(key)).filter((m) => !badModels.has(m)).slice(0, 4);
    let lastErr = 'AI request failed';
    for (const model of candidates) {
      const res = await fetch(`${API}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model, temperature, max_tokens: 700,
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
          ...(wantJson ? { response_format: { type: 'json_object' } } : {}),
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
        const content = data.choices?.[0]?.message?.content ?? '';
        if (content.trim()) return json({ content });
        lastErr = 'The AI returned an empty response.';
        continue;
      }
      const err = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      lastErr = err.error?.message ?? `AI error (${res.status})`;
      if (res.status === 401 || res.status === 429) return json({ error: lastErr }, res.status === 429 ? 429 : 502);
      badModels.add(model);
    }
    return json({ error: lastErr }, 502);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : 'Unexpected error' }, 500);
  }
});
