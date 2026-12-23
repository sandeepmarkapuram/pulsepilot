import { useState, type FormEvent } from 'react';
import DatePickerField from '../components/DatePickerField';
import { useAuth } from '../context/AuthContext';
import { Badge, Button, Card, ErrorNote, Field, PageHeader, Spinner } from '../components/ui';
import { inputCls, td, th } from '../lib/uiStyles';
import { invokeFn } from '../lib/supabase';
import { supabase } from '../lib/supabase';
import { useMembers } from '../lib/useMembers';
import { INVITE_ROLE, TIER_LABEL, tierOf } from '../lib/roles';
import { fmtDate, todayYmd } from '../lib/dates';
import type { Member, Tier } from '../lib/types';

interface InviteResult { member: { id: string }; tempPassword: string; emailSent: boolean }

export default function Employees() {
  const { isAdmin, profile } = useAuth();
  const { members, loading, error: loadError, reload } = useMembers();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ fullName: '', email: '', designation: '', tier: 'employee' as Tier, dob: '', joining: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ email: string; temp: string; sent: boolean; warn?: string } | null>(null);
  const [editing, setEditing] = useState<Member | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function invite(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setResult(null);
    try {
      // Edge Function: creates the auth user + team_members row, returns a temp password.
      const r = await invokeFn<InviteResult>('invite-member', {
        fullName: f.fullName.trim(), email: f.email.trim(), designation: f.designation.trim(), role: INVITE_ROLE[f.tier],
      });
      // The worker doesn't know the HR fields; admins may update them under RLS.
      const upd = await supabase.from('team_members')
        .update({ date_of_birth: f.dob || null, joining_date: f.joining || null }).eq('id', r.member.id);
      setResult({ email: f.email.trim(), temp: r.tempPassword, sent: r.emailSent, warn: upd.error ? `Employee created, but DOB/joining date were not saved: ${upd.error.message}` : undefined });
      setF({ fullName: '', email: '', designation: '', tier: 'employee', dob: '', joining: '' });
      await reload();
    } catch (err) { setError(err instanceof Error ? err.message : 'Failed'); }
    finally { setBusy(false); }
  }

  return (
    <>
      <PageHeader title="Employees" subtitle={`${members.length} people in your workspace.`}
        action={isAdmin && <Button onClick={() => setOpen(!open)}>{open ? 'Close' : '+ Add employee'}</Button>} />
      <div className="space-y-6">
        {isAdmin && open && (
          <Card title="Invite employee">
            <form onSubmit={invite} className="grid gap-3 sm:grid-cols-2">
              <Field label="Full name"><input className={inputCls} required value={f.fullName} onChange={set('fullName')} /></Field>
              <Field label="Work email"><input className={inputCls} type="email" required value={f.email} onChange={set('email')} /></Field>
              <Field label="Designation"><input className={inputCls} value={f.designation} onChange={set('designation')} /></Field>
              <Field label="Role"><select className={inputCls} value={f.tier} onChange={set('tier')}>{(['employee', 'manager', 'admin'] as Tier[]).map((t) => <option key={t} value={t}>{TIER_LABEL[t]}</option>)}</select></Field>
              <DatePickerField label="Date of birth" maxDate={todayYmd()} value={f.dob} onChange={(v) => setF((p) => ({ ...p, dob: v }))} />
              <DatePickerField label="Joining date" value={f.joining} onChange={(v) => setF((p) => ({ ...p, joining: v }))} />
              <div className="sm:col-span-2"><ErrorNote message={error} /></div>
              <div className="sm:col-span-2"><Button type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create & send welcome email'}</Button></div>
            </form>
            {result && (
              <div className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
                <p>{result.sent ? <>Invite email sent to <b>{result.email}</b></> : <>Created <b>{result.email}</b>. Email was not sent, so share these credentials manually.</>}</p>
                <p className="mt-1">Temporary password: <code className="rounded bg-white px-1.5 py-0.5 dark:bg-slate-900">{result.temp}</code> — they must change it at first sign-in.</p>
                {result.warn && <p className="mt-1 font-medium text-amber-800 dark:text-amber-300">{result.warn}</p>}
              </div>
            )}
          </Card>
        )}
        <Card>
          {loading ? <Spinner /> : (
            <div className="overflow-x-auto">
              <table className="w-full"><thead><tr><th className={th}>Name</th><th className={th}>Email</th><th className={th}>Designation</th><th className={th}>Role</th><th className={th}>Joined</th><th className={th}>Status</th>{isAdmin && <th className={th}>Actions</th>}</tr></thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {members.map((m) => (
                    <tr key={m.id} className={m.is_active ? '' : 'opacity-60'}>
                      <td className={`${td} font-medium`}>{m.full_name}{m.id === profile!.id && <span className="ml-1 text-xs text-slate-500">(you)</span>}</td>
                      <td className={td}>{m.email}</td><td className={td}>{m.designation ?? '—'}</td>
                      <td className={td}><Badge tone="indigo">{TIER_LABEL[tierOf(m.role)]}</Badge></td>
                      <td className={td}>{m.joining_date ? fmtDate(m.joining_date) : '—'}</td>
                      <td className={td}><Badge tone={m.is_active ? 'green' : 'slate'}>{m.is_active ? 'Active' : 'Inactive'}</Badge></td>
                      {isAdmin && <td className={td}><Button variant="ghost" onClick={() => setEditing(m)} aria-label={`Edit ${m.full_name}`}>Edit</Button></td>}
                    </tr>
                  ))}
                </tbody></table>
            </div>
          )}
          <div className="mt-2"><ErrorNote message={loadError} /></div>
        </Card>
      </div>
      {isAdmin && editing && <EditEmployeeModal member={editing} members={members} isSelf={editing.id === profile!.id} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void reload(); }} />}
    </>
  );
}

function EditEmployeeModal({ member, members, isSelf, onClose, onSaved }: { member: Member; members: Member[]; isSelf: boolean; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    fullName: member.full_name, designation: member.designation ?? '', tier: tierOf(member.role) as Tier,
    dob: member.date_of_birth ?? '', joining: member.joining_date ?? '', manager: member.reporting_manager_id ?? '',
  });
  const [active, setActive] = useState(member.is_active);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!f.fullName.trim()) return setError('Full name is required.');
    if (f.manager === member.id) return setError('An employee cannot report to themselves.');
    if (f.dob && f.joining && f.joining < f.dob) return setError('Joining date cannot be before date of birth.');
    setBusy(true);
    const patch: Record<string, unknown> = {
      full_name: f.fullName.trim(), designation: f.designation.trim() || null,
      date_of_birth: f.dob || null, joining_date: f.joining || null, reporting_manager_id: f.manager || null,
    };
    if (!isSelf && active !== member.is_active) patch.is_active = active;
    // Only rewrite the stored role when the tier actually changed (keeps e.g. 'org_admin' / 'team_lead' intact).
    if (f.tier !== tierOf(member.role)) patch.role = INVITE_ROLE[f.tier];
    const { error: err } = await supabase.from('team_members').update(patch).eq('id', member.id);
    setBusy(false);
    if (err) return setError(err.message);
    onSaved();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <form onSubmit={save} onClick={(e) => e.stopPropagation()} className="grid max-h-[90dvh] w-full max-w-lg gap-3 overflow-y-auto rounded-xl bg-white p-5 shadow-xl sm:grid-cols-2 dark:bg-slate-900">
        <h2 className="text-lg font-bold sm:col-span-2">Edit {member.full_name}</h2>
        <Field label="Full name"><input className={inputCls} required value={f.fullName} onChange={set('fullName')} /></Field>
        <Field label="Designation"><input className={inputCls} value={f.designation} onChange={set('designation')} /></Field>
        <Field label="Role"><select className={inputCls} value={f.tier} onChange={set('tier')} disabled={isSelf}>{(['employee', 'manager', 'admin'] as Tier[]).map((t) => <option key={t} value={t}>{TIER_LABEL[t]}</option>)}</select></Field>
        <Field label="Reporting manager"><select className={inputCls} value={f.manager} onChange={set('manager')}><option value="">None</option>{members.filter((m) => m.id !== member.id && (m.id === f.manager || (m.is_active && tierOf(m.role) !== 'employee'))).map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}</select></Field>
        <DatePickerField label="Date of birth" maxDate={todayYmd()} value={f.dob} onChange={(v) => setF((p) => ({ ...p, dob: v }))} />
        <DatePickerField label="Joining date" value={f.joining} onChange={(v) => setF((p) => ({ ...p, joining: v }))} />
        <label className="flex items-center gap-3 sm:col-span-2">
          <input type="checkbox" role="switch" className="h-4 w-4" checked={active} disabled={isSelf} onChange={(e) => setActive(e.target.checked)} />
          <span className="text-sm font-medium">{active ? 'Active' : 'Inactive'}{isSelf && <span className="ml-2 text-xs font-normal text-slate-500">(you can't deactivate your own account)</span>}</span>
        </label>
        <div className="sm:col-span-2"><ErrorNote message={error} /></div>
        <div className="flex justify-end gap-2 sm:col-span-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</Button></div>
      </form>
    </div>
  );
}
