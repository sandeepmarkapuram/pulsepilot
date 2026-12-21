import { useState } from 'react';
import { Button, Card, ErrorNote } from './ui';
import { inputCls } from '../lib/uiStyles';
import { supabase } from '../lib/supabase';
import { unwrap } from '../lib/useAsync';
import { useMembers } from '../lib/useMembers';
import { downloadCsv } from '../lib/csv';
import { ymd } from '../lib/dates';
import type { Attendance, CompOffRequest, LeaveRequest } from '../lib/types';

const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(2000, i, 1).toLocaleDateString(undefined, { month: 'long' }));

/** Manager/Admin-only monthly export of attendance, leave and comp-off records. */
export default function ExportCsv() {
  const { byId, loading: membersLoading } = useMembers();
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true); setError(null);
    try {
      const from = ymd(new Date(year, month, 1));
      const to = ymd(new Date(year, month + 1, 0));
      const [att, leaves, comp] = await Promise.all([
        supabase.from('attendance_logs').select('*').gte('work_date', from).lte('work_date', to).order('work_date'),
        supabase.from('leave_requests').select('*').lte('start_date', to).gte('end_date', from).order('start_date'),
        supabase.from('comp_off_requests').select('*').gte('worked_date', from).lte('worked_date', to).order('worked_date'),
      ]);
      const A = unwrap(att, [] as Attendance[]), L = unwrap(leaves, [] as LeaveRequest[]), C = unwrap(comp, [] as CompOffRequest[]);
      const who = (id: string) => [byId.get(id)?.full_name ?? 'Former member', byId.get(id)?.email ?? ''];
      const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : '');
      const rows: unknown[][] = [['Employee Name', 'Email', 'Date', 'Status / Type', 'Check-In', 'Check-Out', 'Days / Hours', 'Approval Status']];
      for (const a of A) rows.push([...who(a.employee_id), a.work_date, `Attendance: ${a.status}`, time(a.check_in_at), time(a.check_out_at), a.total_hours ?? '', 'N/A']);
      for (const l of L) rows.push([...who(l.employee_id), l.start_date === l.end_date ? l.start_date : `${l.start_date} to ${l.end_date}`, `Leave: ${l.leave_type}`, '', '', l.days_count, l.status]);
      for (const c of C) rows.push([...who(c.employee_id), c.worked_date, 'Comp-Off', '', '', 1, c.status]);
      downloadCsv(`pulsepilot-monthly-report-${year}-${String(month + 1).padStart(2, '0')}.csv`, rows);
    } catch (e) { setError(e instanceof Error ? e.message : 'Export failed'); }
    finally { setBusy(false); }
  }

  return (
    <Card title="Monthly report">
      <div className="flex flex-wrap items-center gap-2">
        <select className={`${inputCls} !w-auto`} value={month} onChange={(e) => setMonth(Number(e.target.value))}>{MONTHS.map((m, i) => <option key={m} value={i}>{m}</option>)}</select>
        <input className={`${inputCls} !w-24`} type="number" min={2000} max={2100} value={year} onChange={(e) => setYear(Number(e.target.value) || now.getFullYear())} />
        <Button onClick={() => void run()} disabled={busy || membersLoading}>{busy ? 'Exporting…' : 'Export Monthly CSV'}</Button>
      </div>
      <div className="mt-2"><ErrorNote message={error} /></div>
    </Card>
  );
}
