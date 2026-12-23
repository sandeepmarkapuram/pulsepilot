/** Reusable AI helper: cleans output, parses JSON safely. */

import { supabase } from './supabase';
import { AiError, LEAVE_TYPES, extractJson, parseCopilotReply, type CopilotResult } from './copilot';

// The Groq key lives server-side (Supabase secret GROQ_API_KEY); calls go through the `ai-proxy` Edge Function.
export const AI_MISSING_MSG = 'AI is not available right now';
export const aiEnabled = true;

// ---------- output cleaning ----------
export function cleanText(s: string): string {
  return s
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/i, '')
    .replace(/^```[a-z]*\s*\n?/i, '').replace(/\n?```\s*$/i, '')
    .trim();
}
export const parseJson = <T>(s: string) => extractJson<T>(s);

const AI_TIMEOUT_MS = 30_000;

async function chat(system: string, user: string, json: boolean, temperature = 0.3): Promise<string> {
  const { data, error } = await supabase.functions.invoke('ai-proxy', { body: { system, user, json, temperature }, timeout: AI_TIMEOUT_MS });
  if (error) {
    const ctx = (error as { context?: unknown }).context;
    let msg = error.message || 'AI request failed';
    let detail = String(ctx ?? '');
    if (ctx instanceof Response) {
      detail = await ctx.text().catch(() => '');
      msg = `HTTP ${ctx.status}: ${extractJson<{ error?: string }>(detail)?.error ?? msg}`;
    }
    console.error('[ai-proxy] request failed', { message: msg, detail, error });
    throw new AiError(msg, detail);
  }
  const content = (data as { content?: string } | null)?.content ?? '';
  const out = cleanText(content);
  if (!out) {
    console.error('[ai-proxy] empty reply', data);
    throw new AiError('The AI returned an empty response.', JSON.stringify(data));
  }
  return out;
}

// ---------- 1. HR Copilot ----------
export interface CopilotContext {
  today: string; weekday: string; name: string;
  /** Event-leave entries are present only when that policy is active for the employee. */
  balances: { casual: number; sick: number; earned: number; compOff: number; maternity?: number; paternity?: number; bereavement?: number };
  nextHoliday: { name: string; date: string } | null;
  todayAttendance: string;
}

export async function askHrCopilot(prompt: string, ctx: CopilotContext): Promise<CopilotResult> {
  const system = `You are the HR Copilot for PulsePilot. Convert the employee's request into ONE JSON object, nothing else.
Schemas:
{"action":"apply_leave","leave_type":"${LEAVE_TYPES.join('|')}","start_date":"YYYY-MM-DD","end_date":"YYYY-MM-DD","reason":"short"}
{"action":"request_comp_off","dates":["YYYY-MM-DD"],"reason":"short"}
{"action":"regularize_attendance","work_date":"YYYY-MM-DD","check_in":"HH:MM","check_out":"HH:MM","reason":"short"}
{"action":"ask_follow_up","question":"one short question"}
{"action":"answer_question","answer":"concise answer using only the context"}
Rules: resolve relative dates ("tomorrow", "yesterday", "next Monday") from today. A date without a year means its next occurrence for leave and its latest occurrence for regularization. Times are 24-hour. request_comp_off claims Comp-Off credit for weekend or holiday days the employee worked. apply_leave with leave_type Comp Off spends that credit as time off. Comp off with weekend or holiday dates means request_comp_off, unless they say to take comp off leave. In dates, list every date separately ("Dec 13 and 20" is two dates, not a range), never move a weekend or holiday date, and read a date without a year as its latest occurrence. Default leave_type to Casual unless sick/earned/etc. is said. Maternity, Paternity and Bereavement are event leaves: use Bereavement for a death in the family. An event leave missing from the context balances is not available to this employee, so use answer_question to say so. Never guess a date: if a required detail is missing, use ask_follow_up. If a duration is given, compute end_date from it. For Maternity and Paternity, leave out end_date unless an end date or duration was given.
Context: ${JSON.stringify(ctx)}`;
  const raw = await chat(system, prompt, true, 0.1);
  try {
    return parseCopilotReply(raw);
  } catch (e) {
    console.error('[hr-copilot] unusable AI reply', raw);
    throw e;
  }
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
