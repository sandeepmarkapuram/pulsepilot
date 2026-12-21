import { useState, type FormEvent } from 'react';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { Badge, Button, Card, Empty, ErrorNote, Field, PageHeader, Spinner } from '../components/ui';
import { inputCls } from '../lib/uiStyles';
import { isAdminRole } from '../lib/roles';
import { supabase } from '../lib/supabase';
import { unwrap, useAsync } from '../lib/useAsync';
import { fmtDate, parseYmd, ymd } from '../lib/dates';
import type { Holiday } from '../lib/types';

export default function Holidays() {
  const { profile } = useAuth();
  const toast = useToast();
  const isAdmin = isAdminRole(profile?.role);
  const [year, setYear] = useState(new Date().getFullYear());
  const q = useAsync(async () => unwrap(await supabase.from('holiday_calendar').select('*').order('holiday_date'), [] as Holiday[]), [] as Holiday[]);
  const [editing, setEditing] = useState<Holiday | null>(null);
  const [date, setDate] = useState('');
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [error, setError] = useState<string | null>(null);
  const today = ymd(new Date());
  const list = q.data.filter((h) => h.holiday_date.startsWith(String(year)));

  function reset() { setEditing(null); setDate(''); setTitle(''); setDesc(''); }
  function edit(h: Holiday) { setEditing(h); setDate(h.holiday_date); setTitle(h.name); setDesc(h.description ?? ''); }

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const row = { holiday_date: date, name: title.trim(), description: desc.trim() || null };
    const r = editing
      ? await supabase.from('holiday_calendar').update(row).eq('id', editing.id)
      : await supabase.from('holiday_calendar').insert({ ...row, organization_id: profile!.organization_id });
    if (r.error) { const m = /duplicate/i.test(r.error.message) ? 'A holiday already exists on that date.' : r.error.message; setError(m); toast.error(m); return; }
    toast.success(editing ? 'Holiday updated.' : 'Holiday added.');
    reset(); await q.reload();
  }
  async function remove(h: Holiday) {
    if (!window.confirm(`Delete "${h.name}"?`)) return;
    const r = await supabase.from('holiday_calendar').delete().eq('id', h.id);
    if (r.error) { setError(r.error.message); toast.error(`Couldn't delete holiday: ${r.error.message}`); }
    await q.reload();
  }

  return (
    <>
      <PageHeader title="Holidays" subtitle="Company holiday calendar."
        action={<div className="flex items-center gap-2"><Button variant="ghost" onClick={() => setYear(year - 1)}>‹</Button><span className="w-14 text-center font-semibold">{year}</span><Button variant="ghost" onClick={() => setYear(year + 1)}>›</Button></div>} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title={`${year} holidays (${list.length})`} className="lg:col-span-2">
          {q.loading ? <Spinner /> : list.length === 0 ? <Empty hint={isAdmin ? 'Use the form to add the first holiday.' : 'Ask your admin to add the company holidays.'}>No holidays listed for {year}.</Empty> : (
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {list.map((h) => {
                const d = parseYmd(h.holiday_date);
                return (
                  <li key={h.id} className="flex items-center gap-4 py-3">
                    <div className="w-14 shrink-0 rounded-lg bg-indigo-100 py-1.5 text-center text-indigo-900 dark:bg-indigo-950 dark:text-indigo-200">
                      <div className="text-xs font-semibold uppercase">{d.toLocaleDateString(undefined, { month: 'short' })}</div>
                      <div className="text-xl font-bold leading-none">{d.getDate()}</div>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold">{h.name} {h.holiday_date < today ? <Badge>Past</Badge> : null}</div>
                      <div className="text-sm text-slate-600 dark:text-slate-400">{fmtDate(h.holiday_date, { weekday: 'long' })}{h.description && ` · ${h.description}`}</div>
                    </div>
                    {isAdmin && <div className="flex gap-2"><Button variant="ghost" onClick={() => edit(h)}>Edit</Button><Button variant="ghost" onClick={() => void remove(h)}>Delete</Button></div>}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        {isAdmin && (
          <Card title={editing ? 'Edit holiday' : 'Add holiday'}>
            <form onSubmit={save} className="space-y-3">
              <Field label="Date"><input className={inputCls} type="date" required value={date} onChange={(e) => setDate(e.target.value)} /></Field>
              <Field label="Name"><input className={inputCls} required value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
              <Field label="Description (optional)"><input className={inputCls} value={desc} onChange={(e) => setDesc(e.target.value)} /></Field>
              <ErrorNote message={error ?? q.error} />
              <div className="flex gap-2"><Button type="submit" className="flex-1">{editing ? 'Save changes' : 'Add holiday'}</Button>{editing && <Button type="button" variant="ghost" onClick={reset}>Cancel</Button>}</div>
            </form>
          </Card>
        )}
      </div>
    </>
  );
}
