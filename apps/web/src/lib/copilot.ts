/** Pure HR Copilot logic (no network, no Supabase): intent detection and reply parsing. */

import type { LeaveType } from './types';

export type CopilotResult =
  | { action: 'apply_leave'; leave_type: LeaveType; start_date: string; end_date: string; reason: string }
  | { action: 'regularize_attendance'; work_date: string; check_in: string; check_out: string; reason: string }
  | { action: 'answer_question'; answer: string }
  | { action: 'ask_follow_up'; question: string };

export const LEAVE_TYPES: LeaveType[] = ['Casual', 'Sick', 'Earned', 'Comp Off', 'Unpaid', 'Maternity', 'Paternity', 'Bereavement'];
const EVENT_LEAVES: LeaveType[] = ['Maternity', 'Paternity', 'Bereavement'];

/** An AI failure; `detail` holds the raw reply for the console and dev builds. */
export class AiError extends Error {
  detail: string;
  constructor(message: string, detail = '') {
    super(message);
    this.name = 'AiError';
    this.detail = detail;
  }
}

// ---------- JSON extraction ----------
/** Parses the first complete {...} object in `s`, ignoring code fences and surrounding prose. */
export function extractJson<T>(s: string): T | null {
  const t = s.replace(/<think>[\s\S]*?(<\/think>|$)/gi, '').replace(/```[a-z]*/gi, '');
  for (let start = t.indexOf('{'); start >= 0; start = t.indexOf('{', start + 1)) {
    let depth = 0, inString = false;
    for (let i = start; i < t.length; i++) {
      const c = t[i];
      if (inString) {
        if (c === '\\') i++;
        else if (c === '"') inString = false;
      } else if (c === '"') inString = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        try { return JSON.parse(t.slice(start, i + 1)) as T; } catch { break; }
      }
    }
  }
  return null;
}

// ---------- local intent detection ----------
const BALANCE_RE = /\b(leave balances?|balance of .*leaves?|my balances?|how (many|much) .*\b(leaves?|time off)|(leaves?|days) (are )?(left|remaining))\b/i;
const HOLIDAY_RE = /\b(next|upcoming) (company |public )?holiday\b/i;
const ACTION_RE = /\b(apply|request|book|regulari[sz]e|approve|cancel)\b/i;

/** Which read-only facts the prompt asks for, or null if it needs the AI. */
export function readOnlyIntent(text: string): { balance: boolean; holiday: boolean } | null {
  if (ACTION_RE.test(text)) return null;
  const balance = BALANCE_RE.test(text), holiday = HOLIDAY_RE.test(text);
  return balance || holiday ? { balance, holiday } : null;
}

export function leaveTypeIn(text: string): LeaveType | null {
  if (/comp[\s-]?off/i.test(text)) return 'Comp Off';
  return LEAVE_TYPES.find((t) => new RegExp(`\\b${t}\\b`, 'i').test(text)) ?? null;
}

export function isApplyLeave(text: string): boolean {
  if (/^\s*(how|what|when|why|is|are|does|do)\b/i.test(text)) return false;
  return /\b(apply|request|book|take|need|want)\b/i.test(text) && /\b(leave|comp[\s-]?off|time off|day off)\b/i.test(text);
}

const DATE_RE = /\d|\b(today|tomorrow|tmrw|yesterday|(mon|tues|wednes|thurs|fri|satur|sun)day|mon|tue|wed|thu|fri|(next|this|coming) (week|month)|january|february|march|april|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec|in may)\b/i;
export const hasDateHint = (text: string) => DATE_RE.test(text);

/** True when a message is its own request rather than the answer to a follow-up question. */
export const startsNewRequest = (text: string) =>
  !!readOnlyIntent(text) || /\b(regulari[sz]e|approve|cancel|never ?mind)\b/i.test(text) || (isApplyLeave(text) && !!leaveTypeIn(text));

const isEvent = (t: LeaveType) => EVENT_LEAVES.includes(t);

export function startDateQuestion(type: LeaveType | null): string {
  const what = type ? `${type.toLowerCase()} leave` : 'leave';
  return type && isEvent(type)
    ? `Sure. What date should your ${what} start, and until when (an end date or number of days)?`
    : `Sure. What date should your ${what} start? Add an end date or number of days if it is more than one day.`;
}

/** Answer for "apply … leave" messages that need no AI call, or null to hand over to the AI. */
export function applyLeaveShortcut(text: string, eventBalances: Partial<Record<string, number>>): CopilotResult | null {
  if (!isApplyLeave(text)) return null;
  const type = leaveTypeIn(text);
  if (type && isEvent(type) && eventBalances[type.toLowerCase()] === undefined) {
    return { action: 'answer_question', answer: `${type} leave is not set up for you. Please check with HR.` };
  }
  return hasDateHint(text) ? null : { action: 'ask_follow_up', question: startDateQuestion(type) };
}

// ---------- AI reply parsing ----------
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const isTime = (s: unknown): s is string => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export function parseCopilotReply(raw: string): CopilotResult {
  const j = extractJson<Record<string, unknown>>(raw);
  if (!j) {
    const t = raw.trim();
    if (t && !/[{}]|"action"/.test(t)) return { action: 'answer_question', answer: t.slice(0, 600) };
    throw new AiError('The AI reply was not valid JSON.', raw);
  }
  const reason = str(j.reason);
  if (j.action === 'apply_leave') {
    const type = LEAVE_TYPES.find((t) => t.toLowerCase() === str(j.leave_type).toLowerCase()) ?? 'Casual';
    if (!isDate(j.start_date)) return { action: 'ask_follow_up', question: startDateQuestion(type) };
    const hasEnd = isDate(j.end_date) && j.end_date >= j.start_date;
    // A silent one-day default would be wrong for long event leaves.
    if (!hasEnd && (type === 'Maternity' || type === 'Paternity')) {
      return { action: 'ask_follow_up', question: `Until when should your ${type.toLowerCase()} leave run? Give an end date or number of days.` };
    }
    return { action: 'apply_leave', leave_type: type, start_date: j.start_date, end_date: hasEnd ? (j.end_date as string) : j.start_date, reason };
  }
  if (j.action === 'regularize_attendance') {
    if (!isDate(j.work_date) || !isTime(j.check_in)) return { action: 'ask_follow_up', question: 'Which date and check-in time (and check-out time) should I regularize?' };
    return { action: 'regularize_attendance', work_date: j.work_date, check_in: j.check_in, check_out: isTime(j.check_out) ? j.check_out : '', reason: reason || 'Missed punch' };
  }
  if (str(j.question)) return { action: 'ask_follow_up', question: str(j.question) };
  if (str(j.answer)) return { action: 'answer_question', answer: str(j.answer) };
  throw new AiError('The AI reply did not match any HR Copilot action.', raw);
}
