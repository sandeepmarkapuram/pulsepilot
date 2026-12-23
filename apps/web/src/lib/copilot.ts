/** Pure HR Copilot logic (no network, no Supabase): intent detection and reply parsing. */

import { fmtShortDay, nonWorkingReason, parseYmd, workingDaysBetween, ymd, type HolidayMap } from './dates';
import type { LeaveType } from './types';

export type CopilotResult =
  | { action: 'apply_leave'; leave_type: LeaveType; start_date: string; end_date: string; reason: string }
  /** Comp-Off credit for days already worked; one request per date, never shifted or merged into a range. */
  | { action: 'request_comp_off'; dates: string[]; reason: string }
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
  !!readOnlyIntent(text) || (/\bclaim\b/i.test(text) && leaveTypeIn(text) === 'Comp Off') || /\b(regulari[sz]e|approve|cancel|never ?mind)\b/i.test(text) || (isApplyLeave(text) && !!leaveTypeIn(text));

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
  if (hasDateHint(text)) return null;
  const question = type === 'Comp Off' && !isExplicitCompOffLeave(text) ? COMP_OFF_QUESTION : startDateQuestion(type);
  return { action: 'ask_follow_up', question };
}

// ---------- Comp-Off: credit vs. leave ----------
const COMP_OFF_QUESTION = 'Sure. Which date(s)? Give the weekend or holiday dates you worked to claim comp-off credit, or say “take comp off leave” with the day you want off.';
const CLAIM_RE = /\b(claim|credit|earn(ed)?|worked|working)\b/i;

/** True when the employee clearly wants time off using their Comp Off balance. */
export function isExplicitCompOffLeave(text: string): boolean {
  if (/comp[\s-]?offs?\s+leave\b|comp[\s-]?off\b.*\bas (a )?(leave|day off|time off)\b/i.test(text)) return true;
  return !CLAIM_RE.test(text) && /\b(take|taking|use|using|avail|redeem)\b[^.?!\n]*comp[\s-]?off/i.test(text);
}

const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DAY = '\\d{1,2}(?:st|nd|rd|th)?\\b';
const DAYS = `${DAY}(?:(?:\\s*(?:,|&|\\band\\b))+\\s*${DAY})*`;
const DATE_LIST_RE = new RegExp(`\\b(?:(${DAYS})\\s*(?:of\\s+)?(${MONTH})\\b|(${MONTH})\\b\\.?\\s*(${DAYS})(?!\\s*(?:of\\s+)?${MONTH}\\b))(?:,?\\s*(20\\d\\d)\\b)?`, 'gi');
const RANGE_RE = new RegExp(`\\d(?:st|nd|rd|th)?\\s*(?:${MONTH}\\s*)?(?:-|–|\\bto\\b|\\btill\\b|\\buntil\\b|\\bthrough\\b)\\s*(?:${MONTH}\\s*)?\\d`, 'i');
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * The individual calendar dates named in `text` ("dec 20 and 13", "13 Dec and 20 Dec"), sorted.
 * A date without a year is the occurrence nearest to today. Ranges and relative dates return [] (left to the AI).
 */
export function listedDates(text: string, today: string): string[] {
  if (RANGE_RE.test(text)) return [];
  const now = parseYmd(today);
  const out = new Set<string>();
  for (const m of text.matchAll(DATE_LIST_RE)) {
    const month = MONTHS.indexOf((m[2] ?? m[3]).slice(0, 3).toLowerCase());
    for (const day of (m[1] ?? m[4]).match(/\d+/g)!.map(Number)) {
      const years = m[5] ? [Number(m[5])] : [-1, 0, 1].map((n) => now.getFullYear() + n);
      const near = years.map((y) => new Date(y, month, day)).filter((d) => d.getMonth() === month && d.getDate() === day)
        .sort((a, b) => Math.abs(+a - +now) - Math.abs(+b - +now))[0];
      if (near) out.add(ymd(near));
    }
  }
  return [...out].sort();
}

/** Decides between Comp-Off credit and Comp Off leave, overriding the AI where the dates make it clear. */
export function resolveCompOff(request: string, res: CopilotResult, holidays: HolidayMap, today: string): CopilotResult {
  // Only the employee's own words count, not the copilot's earlier questions.
  const said = request.replace(/^You asked:.*$/gm, '').replace(/^Employee then added: /gm, '');
  const compLeave = res.action === 'apply_leave' && res.leave_type === 'Comp Off';
  const mentioned = leaveTypeIn(said) === 'Comp Off';
  if (!compLeave && res.action !== 'request_comp_off' && !mentioned) return res;
  if (res.action === 'regularize_attendance' || /^\s*(how|what|why|when)\b|\b(cancel|approve|reject)\b/i.test(said)) return res;
  if (isExplicitCompOffLeave(said)) return res;

  const listed = listedDates(said, today);
  let dates = listed;
  if (!dates.length && res.action === 'request_comp_off') dates = res.dates;
  if (!dates.length && res.action === 'apply_leave') dates = [...new Set([res.start_date, res.end_date])];
  if (!dates.length) return res;

  const reason = 'reason' in res ? res.reason : '';
  const working = dates.filter((d) => !nonWorkingReason(d, holidays));
  const list = (l: string[]) => l.map(fmtShortDay).join(', ');
  if (working.length === dates.length && !CLAIM_RE.test(said)) {
    // Working days only: this is time off.
    if (compLeave) {
      const separate = listed.length > 1 && workingDaysBetween(dates[0], dates[dates.length - 1], holidays) > dates.length;
      return separate ? { action: 'answer_question', answer: `${list(dates)} are not back to back. Please apply Comp Off leave for each date separately.` } : res;
    }
    if (dates.length === 1) return { action: 'apply_leave', leave_type: 'Comp Off', start_date: dates[0], end_date: dates[0], reason };
    return { action: 'ask_follow_up', question: `${list(dates)} are working days. Say “take comp off leave” with one date or range to apply for time off.` };
  }
  if (working.length) {
    return { action: 'ask_follow_up', question: `Comp-off credit is only for weekends and holidays, and ${list(working)} ${working.length > 1 ? 'are working days' : 'is a working day'}. Which weekend or holiday date(s) did you work?` };
  }
  const future = dates.filter((d) => d > today);
  if (future.length) return { action: 'answer_question', answer: `You can only claim comp-off for a day you have already worked (${list(future)} is still ahead). To take time off instead, say “take comp off leave”.` };
  return { action: 'request_comp_off', dates, reason };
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
  if (j.action === 'request_comp_off') {
    const dates = [...new Set((Array.isArray(j.dates) ? j.dates : []).filter(isDate))].sort();
    return dates.length ? { action: 'request_comp_off', dates, reason } : { action: 'ask_follow_up', question: COMP_OFF_QUESTION };
  }
  if (j.action === 'regularize_attendance') {
    if (!isDate(j.work_date) || !isTime(j.check_in)) return { action: 'ask_follow_up', question: 'Which date and check-in time (and check-out time) should I regularize?' };
    return { action: 'regularize_attendance', work_date: j.work_date, check_in: j.check_in, check_out: isTime(j.check_out) ? j.check_out : '', reason: reason || 'Missed punch' };
  }
  if (str(j.question)) return { action: 'ask_follow_up', question: str(j.question) };
  if (str(j.answer)) return { action: 'answer_question', answer: str(j.answer) };
  throw new AiError('The AI reply did not match any HR Copilot action.', raw);
}
