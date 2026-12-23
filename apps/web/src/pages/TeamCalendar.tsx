import { useEffect, useState } from 'react';
import { Button, Card, Empty, ErrorNote, PageHeader } from '../components/ui';
import { supabase } from '../lib/supabase';
import { unwrap, useAsync } from '../lib/useAsync';
import { useTeamLeaves } from '../lib/useTeamLeaves';
import { fmtDate, parseYmd, todayYmd, ymd } from '../lib/dates';
import type { Holiday } from '../lib/types';

const COLORS: Record<string, string> = {
  Casual: 'bg-sky-500', Sick: 'bg-rose-500', Earned: 'bg-emerald-500', 'Comp Off': 'bg-violet-500', Unpaid: 'bg-slate-500', Maternity: 'bg-pink-500', Paternity: 'bg-cyan-500', Bereavement: 'bg-stone-500',
};

export default function TeamCalendar() {
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const from = ymd(month);
  const to = ymd(new Date(month.getFullYear(), month.getMonth() + 1, 0));
  const leaves = useTeamLeaves(from, to);
  const hol = useAsync(async () => unwrap(await supabase.from('holiday_calendar').select('*').gte('holiday_date', from).lte('holiday_date', to), [] as Holiday[]), [] as Holiday[]);
  const [selected, setSelected] = useState(todayYmd());
  const { reload: reloadL } = leaves, { reload: reloadH } = hol;
  useEffect(() => { void reloadL(); void reloadH(); }, [from, reloadL, reloadH]);

  const daysIn = parseYmd(to).getDate();
  const cells = [...Array((month.getDay() + 6) % 7).fill(null), ...Array.from({ length: daysIn }, (_, i) => i + 1)];
  const on = (key: string) => leaves.data.filter((l) => l.start_date <= key && l.end_date >= key);
  const holOn = (key: string) => hol.data.filter((h) => h.holiday_date === key);
  const shift = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  const selLeaves = on(selected), selHol = holOn(selected);

  return (
    <>
      <PageHeader title="Team Calendar" subtitle="Approved leaves and company holidays." />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2" title={month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
          action={<div className="flex gap-2"><Button variant="ghost" onClick={() => shift(-1)}>‹ Prev</Button><Button variant="ghost" onClick={() => shift(1)}>Next ›</Button></div>}>
          <ErrorNote message={leaves.error ?? hol.error} />
          <div className="grid grid-cols-7 gap-1 text-center text-xs">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="py-1 font-semibold text-slate-500">{d}</div>)}
            {cells.map((day, i) => {
              if (day === null) return <div key={`b${i}`} />;
              const key = ymd(new Date(month.getFullYear(), month.getMonth(), day));
              const types = [...new Set(on(key).map((l) => l.leave_type))];
              const isHol = holOn(key).length > 0;
              return (
                <button key={key} onClick={() => setSelected(key)}
                  className={`flex min-h-14 flex-col items-center gap-1 rounded-lg border p-1 ${key === selected ? 'border-indigo-500' : 'border-slate-200 dark:border-slate-800'} ${isHol ? 'bg-amber-50 dark:bg-amber-950/40' : ''}`}>
                  <span className="font-medium">{day}</span>
                  <span className="flex flex-wrap justify-center gap-0.5">
                    {isHol && <span className="h-2 w-2 rounded-full bg-amber-500" title="Holiday" />}
                    {types.map((t) => <span key={t} className={`h-2 w-2 rounded-full ${COLORS[t] ?? 'bg-slate-500'}`} title={t} />)}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mt-4 flex flex-wrap gap-3 text-xs text-slate-600 dark:text-slate-400">
            <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-500" />Holiday</span>
            {Object.entries(COLORS).map(([t, c]) => <span key={t} className="flex items-center gap-1"><span className={`h-2 w-2 rounded-full ${c}`} />{t}</span>)}
          </div>
        </Card>
        <Card title={fmtDate(selected, { weekday: 'long', day: 'numeric', month: 'long' })}>
          {selHol.length === 0 && selLeaves.length === 0 ? <Empty hint="Pick another day, or check the whole month for leave markers.">No one is out and no holiday on this day.</Empty> : (
            <ul className="space-y-2 text-sm">
              {selHol.map((h) => <li key={h.id}><span className="mr-2 inline-block h-2 w-2 rounded-full bg-amber-500" /><b>{h.name}</b> · Holiday</li>)}
              {selLeaves.map((l) => <li key={`${l.employee_id}${l.start_date}`}><span className={`mr-2 inline-block h-2 w-2 rounded-full ${COLORS[l.leave_type] ?? 'bg-slate-500'}`} /><b>{l.full_name}</b> · {l.leave_type}<div className="ml-4 text-xs text-slate-500">{fmtDate(l.start_date)} → {fmtDate(l.end_date)}</div></li>)}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
