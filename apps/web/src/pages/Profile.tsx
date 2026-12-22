import { useState, type FormEvent, type ReactNode } from 'react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import { Button, Card, ErrorNote, Field, PageHeader, Spinner } from '../components/ui';
import { inputCls } from '../lib/uiStyles';
import { supabase } from '../lib/supabase';
import { useAsync } from '../lib/useAsync';
import { fmtDate } from '../lib/dates';
import { TIER_LABEL } from '../lib/roles';
import { DeviceNotifToggle } from '../components/DeviceNotifToggle';
import NotificationPreferences from '../components/NotificationPreferences';
import RegisteredDevices from '../components/RegisteredDevices';
import type { Profile as ProfileRow } from '../lib/types';

const PHONE_RE = /^\+?[0-9][0-9\s\-()]{6,18}$/;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className="mt-0.5 text-sm">{children || <span className="text-slate-400">Not set</span>}</dd>
    </div>
  );
}

export default function Profile() {
  const { session, tier, refreshProfile } = useAuth();
  const toast = useToast();
  const uid = session!.user.id;

  const q = useAsync(async () => {
    const { data, error } = await supabase.from('team_members').select('*').eq('id', uid).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error('Your team profile could not be found.');
    return data as ProfileRow;
  }, null as ProfileRow | null);

  if (q.loading) return <Spinner />;
  if (!q.data) return <><PageHeader title="My Profile" /><ErrorNote message={q.error} /></>;
  const m = q.data;

  return (
    <>
      <PageHeader title="My Profile" subtitle="Your employment details and contact information." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Device notifications"><DeviceNotifToggle /></Card>
        <Card title="Notification Preferences"><NotificationPreferences /></Card>
        <Card title="Registered Devices"><RegisteredDevices /></Card>
        <Card title="Employment details">
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Row label="Full name">{m.full_name}</Row>
            <Row label="Email">{m.email}</Row>
            <Row label="Role">{m.role} ({TIER_LABEL[tier]})</Row>
            <Row label="Designation">{m.designation}</Row>
            <Row label="Joining date">{m.joining_date && fmtDate(m.joining_date)}</Row>
            <Row label="Date of birth">{m.date_of_birth && fmtDate(m.date_of_birth, { day: 'numeric', month: 'long', year: 'numeric' })}</Row>
          </dl>
          <h3 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Leave balances</h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {([['Casual', m.casual_leave_balance], ['Sick', m.sick_leave_balance], ['Earned', m.earned_leave_balance], ['Comp-Off', m.comp_off_balance]] as const).map(([l, v]) => (
              <div key={l} className="rounded-lg bg-slate-100 p-3 text-center dark:bg-slate-800">
                <div className="text-2xl font-bold tabular-nums">{Number(v ?? 0)}</div>
                <div className="text-xs font-medium text-slate-600 dark:text-slate-400">{l}</div>
              </div>
            ))}
          </div>
        </Card>
        <div className="space-y-6">
          <ContactForm key={m.id + (m.phone ?? '') + (m.location ?? '') + (m.bio ?? '')} m={m} onSaved={async () => { await q.reload(); await refreshProfile(); }} toast={toast} uid={uid} />
          <PasswordForm />
        </div>
      </div>
    </>
  );
}

function ContactForm({ m, onSaved, toast, uid }: { m: ProfileRow; onSaved: () => Promise<void>; toast: ReturnType<typeof useToast>; uid: string }) {
  const [phone, setPhone] = useState(m.phone ?? '');
  const [location, setLocation] = useState(m.location ?? '');
  const [bio, setBio] = useState(m.bio ?? '');
  const [errs, setErrs] = useState<{ phone?: string; location?: string; bio?: string }>({});
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    const next: typeof errs = {};
    if (phone.trim() && !PHONE_RE.test(phone.trim())) next.phone = 'Enter a valid phone number (digits, spaces, +, -, parentheses).';
    if (location.length > 100) next.location = 'Location must be 100 characters or fewer.';
    if (bio.length > 500) next.bio = 'Bio must be 500 characters or fewer.';
    setErrs(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      const { error } = await supabase.from('team_members')
        .update({ phone: phone.trim() || null, location: location.trim() || null, bio: bio.trim() || null }).eq('id', uid);
      if (error) throw new Error(error.message);
      toast.success('Profile updated.');
      await onSaved();
    } catch (err) { toast.error(`Couldn't save your profile: ${err instanceof Error ? err.message : 'Unknown error'}`); }
    finally { setBusy(false); }
  }

  return (
    <Card title="Contact & about me">
      <form onSubmit={save} className="space-y-3">
        <Field label="Phone" error={errs.phone}><input className={inputCls} type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        <Field label="Location" error={errs.location}><input className={inputCls} value={location} onChange={(e) => setLocation(e.target.value)} placeholder="City, Country" /></Field>
        <Field label={`Bio (${bio.length}/500)`} error={errs.bio}><textarea className={inputCls} rows={3} value={bio} onChange={(e) => setBio(e.target.value)} /></Field>
        <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</Button>
      </form>
    </Card>
  );
}

function PasswordForm() {
  const toast = useToast();
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pw.length < 8) return setError('Password must be at least 8 characters.');
    if (pw !== confirm) return setError('Passwords do not match.');
    setError(null); setBusy(true);
    const { error: err } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (err) { setError(err.message); toast.error(`Couldn't change password: ${err.message}`); return; }
    setPw(''); setConfirm('');
    toast.success('Password changed successfully.');
  }

  return (
    <Card title="Change password">
      <form onSubmit={submit} className="space-y-3">
        <Field label="New password"><input className={inputCls} type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
        <Field label="Confirm new password"><input className={inputCls} type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
        <ErrorNote message={error} />
        <Button type="submit" disabled={busy || !pw}>{busy ? 'Updating…' : 'Update password'}</Button>
      </form>
    </Card>
  );
}
