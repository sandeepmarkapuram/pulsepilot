/** Reusable Groq helper: resolves a live chat model, cleans output, parses JSON safely. */

const API = 'https://api.groq.com/openai/v1';
const KEY = (import.meta.env.VITE_GROQ_API_KEY as string | undefined)?.trim();
export const AI_MISSING_MSG = 'Configure VITE_GROQ_API_KEY to enable AI features';
export const aiEnabled = Boolean(KEY && !KEY.startsWith('YOUR_'));

// ---------- model resolution ----------
const EXCLUDE = /whisper|tts|playai|orpheus|guard|safeguard|embed|moderation|transcribe/i;
const REASONING = /qwen3|deepseek-r1|gpt-oss|reason|\br1\b|qwq|thinking/i;
const PREFER = /instant|8b|instruct|versatile|70b|scout|maverick|kimi/i;

let modelsPromise: Promise<string[]> | null = null;
const badModels = new Set<string>();

async function listModels(): Promise<string[]> {
  const res = await fetch(`${API}/models`, { headers: { Authorization: `Bearer ${KEY}` } });
  if (!res.ok) throw new Error(`Could not list AI models (${res.status})`);
  const json = (await res.json()) as { data?: { id: string; active?: boolean }[] };
  const ids = (json.data ?? []).filter((m) => m.active !== false && !EXCLUDE.test(m.id)).map((m) => m.id);
  const score = (id: string) => (REASONING.test(id) ? 0 : 10) + (PREFER.test(id) ? 3 : 0) + (/instant|8b/i.test(id) ? 2 : 0);
  const sorted = ids.sort((a, b) => score(b) - score(a));
  if (!sorted.length) throw new Error('No active AI chat models are available.');
  return sorted;
}
function models() {
  modelsPromise ??= listModels().catch((e) => { modelsPromise = null; throw e; });
  return modelsPromise;
}

// ---------- output cleaning ----------
export function cleanText(s: string): string {
  return s
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/i, '')
    .replace(/^```[a-z]*\s*\n?/i, '').replace(/\n?```\s*$/i, '')
    .trim();
}
export function parseJson<T>(s: string): T | null {
  const t = cleanText(s);
  const tryParse = (x: string) => { try { return JSON.parse(x) as T; } catch { return null; } };
  const direct = tryParse(t);
  if (direct !== null) return direct;
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  return a >= 0 && b > a ? tryParse(t.slice(a, b + 1)) : null;
}

async function chat(system: string, user: string, json: boolean, temperature = 0.3): Promise<string> {
  if (!aiEnabled) throw new Error(AI_MISSING_MSG);
  const candidates = (await models()).filter((m) => !badModels.has(m)).slice(0, 4);
  let lastErr = 'AI request failed';
  for (const model of candidates) {
    const res = await fetch(`${API}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model, temperature, max_tokens: 700,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        ...(json ? { response_format: { type: 'json_object' } } : {}),
      }),
    }).catch((e: unknown) => { throw new Error(e instanceof Error ? e.message : 'Network error'); });
    if (res.ok) {
      const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      const out = cleanText(data.choices?.[0]?.message?.content ?? '');
      if (out) return out;
      lastErr = 'The AI returned an empty response.';
      continue;
    }
    const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    lastErr = body.error?.message ?? `AI error (${res.status})`;
    if (res.status === 401 || res.status === 429) throw new Error(lastErr);
    badModels.add(model); // retired / unsupported / bad request: try the next model
  }
  throw new Error(lastErr);
}

// ---------- 1. HR Copilot ----------
export interface CopilotContext {
  today: string; weekday: string; name: string;
  balances: { casual: number; sick: number; earned: number; compOff: number };
  nextHoliday: { name: string; date: string } | null;
  todayAttendance: string;
}
export type CopilotResult =
  | { action: 'apply_leave'; leave_type: 'Casual' | 'Sick' | 'Earned' | 'Comp Off' | 'Unpaid'; start_date: string; end_date: string; reason: string }
  | { action: 'regularize_attendance'; work_date: string; check_in: string; check_out: string; reason: string }
  | { action: 'answer_question'; answer: string };

export const COPILOT_FALLBACK = 'I couldn’t run that action automatically. Try asking to apply leave, regularize attendance, or check your leave balance & next holiday.';
const LEAVE_TYPES = ['Casual', 'Sick', 'Earned', 'Comp Off', 'Unpaid'];
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const isTime = (s: unknown): s is string => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

export async function askHrCopilot(prompt: string, ctx: CopilotContext): Promise<CopilotResult> {
  const system = `You are the HR Copilot for PulsePilot. Convert the employee's request into ONE JSON object, nothing else.
Schemas:
{"action":"apply_leave","leave_type":"Casual|Sick|Earned|Comp Off|Unpaid","start_date":"YYYY-MM-DD","end_date":"YYYY-MM-DD","reason":"short"}
{"action":"regularize_attendance","work_date":"YYYY-MM-DD","check_in":"HH:MM","check_out":"HH:MM","reason":"short"}
{"action":"answer_question","answer":"concise answer using only the context"}
Rules: resolve relative dates ("tomorrow", "yesterday", "next Monday") from today. Times are 24-hour. Default leave_type to Casual unless sick/earned/etc. is said. If details for an action are missing, use answer_question and ask for them.
Context: ${JSON.stringify(ctx)}`;
  const raw = await chat(system, prompt, true, 0.1);
  const j = parseJson<Record<string, unknown>>(raw);
  if (!j || typeof j.action !== 'string') {
    const t = cleanText(raw);
    return { action: 'answer_question', answer: !t || /^[\[{]/.test(t) || /"action"\s*:/.test(t) ? COPILOT_FALLBACK : t.slice(0, 600) };
  }
  const reason = typeof j.reason === 'string' ? j.reason.trim() : '';
  if (j.action === 'apply_leave' && isDate(j.start_date)) {
    const end = isDate(j.end_date) && j.end_date >= j.start_date ? j.end_date : j.start_date;
    const lt = LEAVE_TYPES.includes(String(j.leave_type)) ? (j.leave_type as 'Casual') : 'Casual';
    return { action: 'apply_leave', leave_type: lt, start_date: j.start_date, end_date: end, reason };
  }
  if (j.action === 'regularize_attendance' && isDate(j.work_date) && isTime(j.check_in)) {
    return { action: 'regularize_attendance', work_date: j.work_date, check_in: j.check_in, check_out: isTime(j.check_out) ? j.check_out : '', reason: reason || 'Missed punch' };
  }
  if (j.action === 'answer_question' && typeof j.answer === 'string') return { action: 'answer_question', answer: j.answer.trim() };
  return { action: 'answer_question', answer: COPILOT_FALLBACK };
}

// ---------- 2. Polish text ----------
export async function polishText(type: 'high_five' | 'flash_news', roughText: string): Promise<{ title?: string; text: string }> {
  if (type === 'high_five') {
    const text = await chat(
      'Rewrite the rough note as a warm, specific, concise workplace shoutout (1-3 sentences, under 400 characters). Keep the facts; do not invent any. Output only the message, no quotes or markdown.',
      roughText, false, 0.6);
    return { text: text.slice(0, 500) };
  }
  const raw = await chat(
    'Expand the bullet into a clear, professional company announcement. Return JSON: {"title":"headline under 70 chars","body":"2-3 sentences, no markdown"}. Do not invent facts, dates or names.',
    roughText, true, 0.4);
  const j = parseJson<{ title?: string; body?: string }>(raw);
  if (j?.body) return { title: j.title?.trim(), text: j.body.trim() };
  return { text: raw };
}

// ---------- 3. Manager briefing ----------
export interface PendingItem { id: string; kind: 'leave' | 'comp_off' | 'regularization'; employee: string; detail: string; flags: string[] }
export interface BriefTag { id: string; tag: 'Approve' | 'Review' | 'Risk'; note: string }
export interface Briefing { summary: string; items: BriefTag[] }

export async function generateManagerBriefing(pendingData: PendingItem[]): Promise<Briefing> {
  if (!pendingData.length) return { summary: 'Nothing is waiting for approval.', items: [] };
  const system = `You advise an HR manager. Given pending requests with computed flags, return JSON:
{"summary":"1-2 sentence executive digest","items":[{"id":"<id>","tag":"Approve|Review|Risk","note":"<=12 words"}]}
Use only the supplied data. Tag Risk for coverage conflicts or repeated patterns, Review for unverified claims, Approve when clean. One item per request.`;
  const raw = await chat(system, JSON.stringify(pendingData.slice(0, 25)), true, 0.2);
  const j = parseJson<{ summary?: string; items?: BriefTag[] }>(raw);
  const items = (j?.items ?? []).filter((i) => i && typeof i.id === 'string' && ['Approve', 'Review', 'Risk'].includes(i.tag));
  return { summary: j?.summary?.trim() || raw.slice(0, 300), items };
}
