import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/cors.ts';

// Server-side Groq proxy. The key lives in Supabase secrets (GROQ_API_KEY), never in the browser.
const API = 'https://api.groq.com/openai/v1';
const MAX_CHARS = 20000;
const MODEL_TIMEOUT_MS = 9000;

// Models are pinned on purpose: picking from Groq's /models list silently moved to unsuitable models after retirements.
// Set the GROQ_MODEL secret to try another model first. Retirements: https://console.groq.com/docs/deprecations
const MODELS = ['openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b'];

/** Keeps reasoning short and out of the reply, so it cannot crowd out or corrupt the answer. */
const reasoningParams = (model: string) =>
  model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low', include_reasoning: false }
    : model.startsWith('qwen/') ? { reasoning_effort: 'none' }
      : {};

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

    const preferred = Deno.env.get('GROQ_MODEL')?.trim();
    const candidates = [...new Set(preferred ? [preferred, ...MODELS] : MODELS)];
    let lastErr = 'AI request failed';
    let lastStatus = 502;
    for (const model of candidates) {
      try {
        const res = await fetch(`${API}/chat/completions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
          body: JSON.stringify({
            model, temperature, max_completion_tokens: 2048,
            messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
            ...reasoningParams(model),
            ...(wantJson ? { response_format: { type: 'json_object' } } : {}),
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
          const content = data.choices?.[0]?.message?.content ?? '';
          if (content.trim()) return json({ content, model });
          lastErr = `${model}: empty response`;
          lastStatus = 502;
        } else {
          const err = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
          lastErr = `${model}: ${err.error?.message ?? `AI error (${res.status})`}`;
          lastStatus = res.status === 429 ? 429 : 502;
          if (res.status === 401) {
            console.error('Groq rejected GROQ_API_KEY:', lastErr);
            return json({ error: 'The AI provider rejected the server API key (GROQ_API_KEY).' }, 502);
          }
        }
      } catch (e) {
        lastErr = `${model}: ${e instanceof Error ? e.message : 'request failed'}`;
        lastStatus = 504;
      }
      console.error('Groq call failed:', lastErr);
    }
    return json({ error: lastErr }, lastStatus);
  } catch (e) {
    console.error('ai-proxy crashed:', e);
    return json({ error: e instanceof Error ? e.message : 'Unexpected error' }, 500);
  }
});
