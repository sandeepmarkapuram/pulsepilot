import { supabase } from './supabase';
import { fmtDate, parseYmd, ymd } from './dates';

interface Row { start_date: string; end_date: string; status: string }

const ACTIVE = (s: string) => ['pending', 'approved'].includes(s.toLowerCase());

/** Returns an error message if [start,end] overlaps an existing pending/approved leave of the employee, else null. */
export async function findLeaveOverlap(employeeId: string, start: string, end: string): Promise<string | null> {
  const { data, error } = await supabase.from('leave_requests').select('start_date, end_date, status')
    .eq('employee_id', employeeId).lte('start_date', end).gte('end_date', start);
  if (error) throw new Error(`Couldn't check existing leave requests: ${error.message}`);
  const hit = ((data ?? []) as Row[]).find((r) => ACTIVE(r.status) && r.start_date <= end && r.end_date >= start);
  if (!hit) return null;
  const range = hit.start_date === hit.end_date ? fmtDate(hit.start_date) : `${fmtDate(hit.start_date)} → ${fmtDate(hit.end_date)}`;
  return `You already have a ${hit.status.toLowerCase()} leave request covering ${range}.`;
}

/** Every YYYY-MM-DD covered by the given pending/approved leaves. */
export function bookedDates(rows: Row[]): string[] {
  const out: string[] = [];
  for (const r of rows) {
    if (!ACTIVE(r.status)) continue;
    for (let d = parseYmd(r.start_date); ymd(d) <= r.end_date; d.setDate(d.getDate() + 1)) out.push(ymd(d));
  }
  return out;
}
