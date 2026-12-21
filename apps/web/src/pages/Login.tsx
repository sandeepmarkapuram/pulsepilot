import { useState, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext';
import { Button, ErrorNote, Field } from '../components/ui';
import { inputCls } from '../lib/uiStyles';
import { isConfigured } from '../lib/supabase';

export function AuthShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen place-items-center p-4">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-7 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-5 flex items-center gap-2">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-indigo-600 font-bold text-white">P</span>
          <span className="text-lg font-bold">PulsePilot</span>
        </div>
        <h1 className="mb-4 text-xl font-semibold">{title}</h1>
        {children}
      </div>
    </div>
  );
}

export default function Login() {
  const { signIn, sendReset, accessError } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'login' | 'reset'>('login');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setInfo(null);
    try {
      if (mode === 'login') await signIn(email, password);
      else { await sendReset(email); setInfo('If that email has an account, a reset link is on its way.'); }
    } catch (err) { setError(err instanceof Error ? err.message : 'Failed'); }
    finally { setBusy(false); }
  }

  return (
    <AuthShell title={mode === 'login' ? 'Sign in' : 'Reset your password'}>
      {!isConfigured && <p className="mb-3"><ErrorNote message="Supabase is not configured: set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env." /></p>}
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email"><input className={inputCls} type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        {mode === 'login' && (
          <Field label="Password"><input className={inputCls} type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        )}
        <ErrorNote message={error ?? accessError} />
        {info && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">{info}</p>}
        <Button type="submit" disabled={busy} className="w-full">{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Send reset link'}</Button>
      </form>
      <button type="button" className="mt-4 text-sm font-medium text-indigo-700 hover:underline dark:text-indigo-400"
        onClick={() => { setMode(mode === 'login' ? 'reset' : 'login'); setError(null); setInfo(null); }}>
        {mode === 'login' ? 'Forgot password?' : 'Back to sign in'}
      </button>
    </AuthShell>
  );
}
