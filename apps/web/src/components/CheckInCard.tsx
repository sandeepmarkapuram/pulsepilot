import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { unwrap, useAsync } from '../lib/useAsync';
import { fmtElapsed, fmtTime, ymd } from '../lib/dates';
import type { Attendance } from '../lib/types';
import { Badge, Button, Card, ErrorNote } from './ui';
import { statusTone } from '../lib/uiStyles';
import { useToast } from './Toast';

const clock = (d: Date) => d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });

/** Check In / Check Out with live elapsed time. `onChange` lets the host refresh related data. */
export default function CheckInCard({ onChange }: { onChange?: () => void }) {
  const { profile } = useAuth();
  const toast = useToast();
  const today = ymd(new Date());
  const q = useAsync(async () => {
    const r = await supabase.from('attendance_logs').select('*').eq('employee_id', profile!.id).eq('work_date', today).maybeSingle();
    if (r.error) throw new Error(r.error.message);
    return r.data as Attendance | null;
  }, null as Attendance | null);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const row = q.data;
  const open = row && !row.check_out_at;

  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [open]);

  async function act() {
    setBusy(true); setError(null);
    try {
      let msg: string;
      if (!row) {
        unwrap(await supabase.from('attendance_logs').insert({ employee_id: profile!.id, organization_id: profile!.organization_id, work_date: today, check_in_at: new Date().toISOString(), status: 'Present' }).select().single(), null);
        msg = `Checked in successfully at ${clock(new Date())}`;
      } else {
        const out = new Date();
        const hours = Math.round(((out.getTime() - new Date(row.check_in_at).getTime()) / 3_600_000) * 100) / 100;
        unwrap(await supabase.from('attendance_logs').update({ check_out_at: out.toISOString(), total_hours: hours, status: hours < 4 ? 'Half Day' : 'Present' }).eq('id', row.id).select().single(), null);
        msg = `Checked out successfully at ${clock(out)}`;
      }
      toast.success(msg);
      await q.reload();
      onChange?.();
    } catch (e) { const m = e instanceof Error ? e.message : 'Failed'; setError(m); toast.error(m); }
    finally { setBusy(false); }
  }

  const done = row?.check_out_at;
  const elapsed = row ? (done ? new Date(done).getTime() : now) - new Date(row.check_in_at).getTime() : 0;
  return (
    <Card title="Today's attendance">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="font-mono text-4xl font-bold tabular-nums">{fmtElapsed(elapsed)}</div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-600 dark:text-slate-400">
            {row ? <>Checked in at {fmtTime(row.check_in_at)}{done && <> · out at {fmtTime(done)}</>}</> : 'Not checked in yet'}
            <Badge tone={row ? statusTone(row.status) : 'amber'}>{row ? row.status : 'Not started'}</Badge>
          </div>
        </div>
        {done ? <Badge tone="green">Day complete</Badge> : (
          <Button onClick={() => void act()} disabled={busy || q.loading} variant={open ? 'danger' : 'success'} className="px-6 py-3 text-base">
            {busy ? 'Saving…' : open ? 'Check Out' : 'Check In'}
          </Button>
        )}
      </div>
      <div className="mt-3"><ErrorNote message={error ?? q.error} /></div>
    </Card>
  );
}
