import { supabase } from './supabase';
import { isWeekend, parseYmd, todayYmd } from './dates';
import type { CompOffRequest, Holiday, LeaveRequest, RegularizationRequest } from './types';

export type Insight = { text: string; tone: 'green' | 'amber' | 'red' | 'indigo' };
export type InsightMap = Map<string, Insight[]>;

const ordinal = (n: number) => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`; };

/** Overlapping approved/pending leaves from other employees in the same org (RLS-scoped). */
export function leaveInsights(all: LeaveRequest[], pending: LeaveRequest[]): InsightMap {
  const out: InsightMap = new Map();
  for (const r of pending) {
    const others = new Set(all.filter((o) => o.id !== r.id && o.employee_id !== r.employee_id && (o.status === 'Approved' || o.status === 'Pending')
      && o.start_date <= r.end_date && o.end_date >= r.start_date).map((o) => o.employee_id));
    const list: Insight[] = [];
    if (others.size) list.push({ text: `${others.size} teammate${others.size > 1 ? 's' : ''} also off`, tone: others.size >= 2 ? 'red' : 'amber' });
    else list.push({ text: 'No overlap', tone: 'green' });
    out.set(r.id, list);
  }
  return out;
}

/** Regularizations each employee requested in the current month (including the pending one). */
export async function regularizationInsights(pending: RegularizationRequest[]): Promise<InsightMap> {
  const out: InsightMap = new Map();
  if (!pending.length) return out;
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const { data, error } = await supabase.from('attendance_regularization_requests').select('employee_id').gte('created_at', first).in('employee_id', [...new Set(pending.map((p) => p.employee_id))]);
  if (error) return out;
  const counts = new Map<string, number>();
  for (const r of data ?? []) counts.set(r.employee_id as string, (counts.get(r.employee_id as string) ?? 0) + 1);
  for (const p of pending) {
    const n = counts.get(p.employee_id) ?? 1;
    out.set(p.id, [n >= 2 ? { text: `${ordinal(n)} regularization this month`, tone: n >= 3 ? 'red' : 'amber' } : { text: '1st regularization this month', tone: 'green' }]);
  }
  return out;
}

/** Does the comp-off date fall on a weekend/holiday, and is there an attendance log for it? */
export async function compOffInsights(pending: CompOffRequest[], holidays: Holiday[]): Promise<InsightMap> {
  const out: InsightMap = new Map();
  if (!pending.length) return out;
  const { data } = await supabase.from('attendance_logs').select('employee_id, work_date').in('employee_id', [...new Set(pending.map((p) => p.employee_id))]).in('work_date', [...new Set(pending.map((p) => p.worked_date))]);
  const logs = new Set((data ?? []).map((l) => `${l.employee_id}|${l.work_date}`));
  const hol = new Set(holidays.map((h) => h.holiday_date));
  for (const p of pending) {
    const list: Insight[] = [];
    const weekend = isWeekend(parseYmd(p.worked_date));
    if (weekend) list.push({ text: 'Falls on a weekend', tone: 'green' });
    else if (hol.has(p.worked_date)) list.push({ text: 'Falls on a company holiday', tone: 'green' });
    else list.push({ text: 'Not a weekend/holiday', tone: 'red' });
    list.push(logs.has(`${p.employee_id}|${p.worked_date}`)
      ? { text: `${weekend ? 'Weekend' : 'Attendance'} log verified`, tone: 'green' }
      : { text: 'No attendance log that day', tone: 'amber' });
    out.set(p.id, list);
  }
  return out;
}

/** RecruPilot crossover: active candidates assigned to employees who are on (or about to be on) leave. Fails silently. */
const ASSIGNEE_KEYS = ['assigned_to', 'assigned_recruiter_id', 'recruiter_id', 'owner_id', 'created_by'];
const DONE = /reject|hired|placed|withdraw|drop|closed|declined|archiv/i;
export async function recruPilotConflicts(leaves: Pick<LeaveRequest, 'employee_id' | 'status' | 'end_date'>[]): Promise<{ employee_id: string; candidates: number }[]> {
  try {
    const upcoming = leaves.filter((l) => (l.status === 'Approved' || l.status === 'Pending') && l.end_date >= todayYmd());
    if (!upcoming.length) return [];
    const ids = new Set(upcoming.map((l) => l.employee_id));
    const counts = new Map<string, number>();
    for (const table of ['candidates', 'client_submissions']) {
      const { data, error } = await supabase.from(table).select('*').limit(1000);
      if (error || !data?.length) continue;
      const key = ASSIGNEE_KEYS.find((k) => k in data[0]);
      if (!key) continue;
      for (const row of data as Record<string, unknown>[]) {
        const who = row[key] as string | null;
        const st = String(row.status ?? row.stage ?? '');
        if (who && ids.has(who) && !DONE.test(st)) counts.set(who, (counts.get(who) ?? 0) + 1);
      }
    }
    return [...counts].map(([employee_id, candidates]) => ({ employee_id, candidates }));
  } catch { return []; }
}
