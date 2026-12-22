const pad = (n: number) => String(n).padStart(2, '0');
/** Local-time YYYY-MM-DD. */
export const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const DEFAULT_ORG_TZ = 'Asia/Kolkata';
let orgTz = DEFAULT_ORG_TZ;
/** Set from organizations.timezone after login; null/empty/invalid falls back to Asia/Kolkata. */
export function setOrgTz(tz: string | null | undefined) {
  const t = tz?.trim();
  try { if (t) { new Intl.DateTimeFormat('en-CA', { timeZone: t }); orgTz = t; return; } } catch { /* invalid zone */ }
  orgTz = DEFAULT_ORG_TZ;
}
export const getOrgTz = () => orgTz;
/** Today's YYYY-MM-DD in the org time zone (en-CA formats as ISO date). Work dates are never computed in UTC. */
export const todayYmd = (tz: string = orgTz, now: Date = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
export const parseYmd = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const fmtDate = (s: string, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }) =>
  parseYmd(s.slice(0, 10)).toLocaleDateString(undefined, opts);
export const fmtTime = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—');
export const isWeekend = (d: Date) => d.getDay() === 0 || d.getDay() === 6;

/** Mon–Fri days in [start, end], inclusive. */
export function weekdaysBetween(start: string, end: string): number {
  let n = 0;
  for (let d = parseYmd(start); d <= parseYmd(end); d.setDate(d.getDate() + 1)) if (!isWeekend(d)) n++;
  return n;
}

/** Days from today until the next occurrence of the month/day in `s` (0 = today). */
export function daysUntilAnnual(s: string, today = new Date()): number {
  const [, m, d] = s.slice(0, 10).split('-').map(Number);
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  let next = new Date(t0.getFullYear(), m - 1, d);
  if (next < t0) next = new Date(t0.getFullYear() + 1, m - 1, d);
  return Math.round((next.getTime() - t0.getTime()) / 86_400_000);
}
export function nextAnnualYear(s: string, today = new Date()): number {
  const [, m, d] = s.slice(0, 10).split('-').map(Number);
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return new Date(t0.getFullYear(), m - 1, d) < t0 ? t0.getFullYear() + 1 : t0.getFullYear();
}
export const fmtHours = (h: number | null) => (h == null ? '—' : `${h.toFixed(2)} h`);
export const fmtElapsed = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
};

/** Map of YYYY-MM-DD -> holiday name. */
export type HolidayMap = Map<string, string>;

/** Why a date is not a working day: 'weekend', the holiday's name, or null if it is a working day. */
export function nonWorkingReason(date: string, holidays: HolidayMap): string | null {
  const h = holidays.get(date);
  if (h) return h;
  return isWeekend(parseYmd(date)) ? 'weekend' : null;
}

/** First working day on/after `date`; `reason` is why `date` itself was shifted (null if it wasn't). */
export function nextWorkingDay(date: string, holidays: HolidayMap): { date: string; reason: string | null } {
  const reason = nonWorkingReason(date, holidays);
  const d = parseYmd(date);
  while (nonWorkingReason(ymd(d), holidays)) d.setDate(d.getDate() + 1);
  return { date: ymd(d), reason };
}

/** Mon–Fri days in [start, end] that are not company holidays. */
export function workingDaysBetween(start: string, end: string, holidays: HolidayMap): number {
  let n = 0;
  for (let d = parseYmd(start); d <= parseYmd(end); d.setDate(d.getDate() + 1)) if (!nonWorkingReason(ymd(d), holidays)) n++;
  return n;
}

/** "Sat, 19 Dec" */
export const fmtShortDay = (s: string) => parseYmd(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
