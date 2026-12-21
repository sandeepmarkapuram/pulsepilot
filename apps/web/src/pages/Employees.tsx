import { useState, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext';
import { Badge, Button, Card, ErrorNote, Field, PageHeader, Spinner } from '../components/ui';
import { inputCls, td, th } from '../lib/uiStyles';
import { invokeFn } from '../lib/supabase';
import { supabase } from '../lib/supabase';
import { useMembers } from '../lib/useMembers';
import { INVITE_ROLE, TIER_LABEL, tierOf } from '../lib/roles';
import { fmtDate } from '../lib/dates';
import type { Tier } from '../lib/types';

interface InviteResult { member: { id: string }; tempPassword: string; emailSent: boolean }

export default function Employees() {
  const { isAdmin, profile } = useAuth();
  const { members, loading, error: loadError, reload } = useMembers();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ fullName: '', email: '', designation: '', tier: 'employee' as Tier, dob: '', joining: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ email: string; temp: string; sent: boolean; warn?: string } | null>(null);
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
              <Field label="Date of birth"><input className={inputCls} type="date" value={f.dob} onChange={set('dob')} /></Field>
              <Field label="Joining date"><input className={inputCls} type="date" value={f.joining} onChange={set('joining')} /></Field>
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
              <table className="w-full"><thead><tr><th className={th}>Name</th><th className={th}>Email</th><th className={th}>Designation</th><th className={th}>Role</th><th className={th}>Joined</th><th className={th}>Status</th></tr></thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {members.map((m) => (
                    <tr key={m.id}>
                      <td className={`${td} font-medium`}>{m.full_name}{m.id === profile!.id && <span className="ml-1 text-xs text-slate-500">(you)</span>}</td>
                      <td className={td}>{m.email}</td><td className={td}>{m.designation ?? '—'}</td>
                      <td className={td}><Badge tone="indigo">{TIER_LABEL[tierOf(m.role)]}</Badge></td>
                      <td className={td}>{m.joining_date ? fmtDate(m.joining_date) : '—'}</td>
                      <td className={td}><Badge tone={m.is_active ? 'green' : 'slate'}>{m.is_active ? 'Active' : 'Inactive'}</Badge></td>
                    </tr>
                  ))}
                </tbody></table>
            </div>
          )}
          <div className="mt-2"><ErrorNote message={loadError} /></div>
        </Card>
      </div>
    </>
  );
}
