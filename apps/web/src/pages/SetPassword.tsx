import { useState, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext';
import { Button, ErrorNote, Field } from '../components/ui';
import { inputCls } from '../lib/uiStyles';
import { AuthShell } from './Login';

/** Used both for a forced reset (temporary password) and for a password-recovery email link. */
export default function SetPassword({ forced }: { forced: boolean }) {
  const { completeForcedReset, setRecoveredPassword, signOut } = useAuth();
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pw.length < 8) return setError('Password must be at least 8 characters.');
    if (pw !== confirm) return setError('Passwords do not match.');
    setBusy(true); setError(null);
    try { await (forced ? completeForcedReset(pw) : setRecoveredPassword(pw)); }
    catch (err) { setError(err instanceof Error ? err.message : 'Failed'); }
    finally { setBusy(false); }
  }
  return (
    <AuthShell title={forced ? 'Choose a new password' : 'Set a new password'}>
      {forced && <p className="mb-4 text-sm text-slate-600 dark:text-slate-400">You signed in with a temporary password. Choose your own to continue.</p>}
      <form onSubmit={submit} className="space-y-4">
        <Field label="New password"><input className={inputCls} type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
        <Field label="Confirm password"><input className={inputCls} type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
        <ErrorNote message={error} />
        <Button type="submit" disabled={busy} className="w-full">{busy ? 'Saving…' : 'Save password'}</Button>
      </form>
      <button type="button" onClick={() => void signOut()} className="mt-4 text-sm text-slate-500 hover:underline">Sign out</button>
    </AuthShell>
  );
}
