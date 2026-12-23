/** Reusable AI helper: cleans output, parses JSON safely. */

import { supabase } from './supabase';
import type { LeaveType } from './types';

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
export function parseJson<T>(s: string): T | null {
  const t = cleanText(s);
  const tryParse = (x: string) => { try { return JSON.parse(x) as T; } catch { return null; } };
  const direct = tryParse(t);
  if (direct !== null) return direct;
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  return a >= 0 && b > a ? tryParse(t.slice(a, b + 1)) : null;
}

async function chat(system: string, user: string, json: boolean, temperature = 0.3): Promise<string> {
  const { data, error } = await supabase.functions.invoke('ai-proxy', { body: { system, user, json, temperature } });
  if (error) {
    let msg = error.message || 'AI request failed';
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      const body = (await ctx.json().catch(() => null)) as { error?: string } | null;
      if (body?.error) msg = body.error;
    }
    throw new Error(msg);
  }
  const out = cleanText((data as { content?: string } | null)?.content ?? '');
  if (!out) throw new Error('The AI returned an empty response.');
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
export type CopilotResult =
  | { action: 'apply_leave'; leave_type: LeaveType; start_date: string; end_date: string; reason: string }
  | { action: 'regularize_attendance'; work_date: string; check_in: string; check_out: string; reason: string }
  | { action: 'answer_question'; answer: string };

export const COPILOT_FALLBACK = 'I couldn’t run that action automatically. Try asking to apply leave, regularize attendance, or check your leave balance & next holiday.';
const LEAVE_TYPES: LeaveType[] = ['Casual', 'Sick', 'Earned', 'Comp Off', 'Unpaid', 'Maternity', 'Paternity', 'Bereavement'];
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const isTime = (s: unknown): s is string => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

export async function askHrCopilot(prompt: string, ctx: CopilotContext): Promise<CopilotResult> {
  const system = `You are the HR Copilot for PulsePilot. Convert the employee's request into ONE JSON object, nothing else.
Schemas:
{"action":"apply_leave","leave_type":"${LEAVE_TYPES.join('|')}","start_date":"YYYY-MM-DD","end_date":"YYYY-MM-DD","reason":"short"}
{"action":"regularize_attendance","work_date":"YYYY-MM-DD","check_in":"HH:MM","check_out":"HH:MM","reason":"short"}
{"action":"answer_question","answer":"concise answer using only the context"}
Rules: resolve relative dates ("tomorrow", "yesterday", "next Monday") from today. Times are 24-hour. Default leave_type to Casual unless sick/earned/etc. is said. Maternity, Paternity and Bereavement are event leaves: use Bereavement for a death in the family. An event leave missing from the context balances is not available to this employee, so use answer_question to say so. If details for an action are missing, use answer_question and ask for them.
Context: ${JSON.stringify(ctx)}`;
  const raw = await chat(system, prompt, true, 0.1);
  const j = parseJson<Record<string, unknown>>(raw);
  if (!j || typeof j.action !== 'string') {
    const t = cleanText(raw);
    return { action: 'answer_question', answer: !t || /^[[{]/.test(t) || /"action"\s*:/.test(t) ? COPILOT_FALLBACK : t.slice(0, 600) };
  }
  const reason = typeof j.reason === 'string' ? j.reason.trim() : '';
  if (j.action === 'apply_leave' && isDate(j.start_date)) {
    const end = isDate(j.end_date) && j.end_date >= j.start_date ? j.end_date : j.start_date;
    const lt = LEAVE_TYPES.find((t) => t === j.leave_type) ?? 'Casual';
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
