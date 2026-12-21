import { useState, type FormEvent } from 'react';
import { useToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import { Badge, Button, Card, Empty, ErrorNote, Field, PageHeader, Spinner } from '../components/ui';
import { inputCls } from '../lib/uiStyles';
import { supabase } from '../lib/supabase';
import { unwrap, useAsync } from '../lib/useAsync';
import { useMembers } from '../lib/useMembers';
import { aiEnabled, AI_MISSING_MSG, polishText } from '../lib/ai';
import type { Appreciation, AppreciationKind } from '../lib/types';

const KINDS: Record<AppreciationKind, { label: string; emoji: string }> = {
  high_five: { label: 'High Five', emoji: '🖐️' },
  teamwork: { label: 'Teamwork', emoji: '🤝' },
  innovation: { label: 'Innovation', emoji: '💡' },
  customer_hero: { label: 'Customer Hero', emoji: '🦸' },
  ownership: { label: 'Ownership', emoji: '🏆' },
};

// DB stores the display label in appreciations.category (e.g. 'High Five').
const kindOf = (category: string): AppreciationKind =>
  (Object.keys(KINDS) as AppreciationKind[]).find((k) => KINDS[k].label === category) ?? 'high_five';

export default function Appreciations() {
  const { profile } = useAuth();
  const toast = useToast();
  const { members, name } = useMembers();
  const q = useAsync(async () => unwrap(await supabase.from('appreciations').select('*').order('created_at', { ascending: false }).limit(100), [] as Appreciation[]), [] as Appreciation[]);
  const [to, setTo] = useState('');
  const [kind, setKind] = useState<AppreciationKind>('high_five');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [polishing, setPolishing] = useState(false);
  async function polish() {
    setPolishing(true); setError(null);
    try { setMessage((await polishText('high_five', message.trim())).text); }
    catch (e) { setError(e instanceof Error ? e.message : 'AI failed'); }
    finally { setPolishing(false); }
  }
  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    const r = await supabase.from('appreciations').insert({ sender_id: profile!.id, organization_id: profile!.organization_id, receiver_id: to, category: KINDS[kind].label, message: message.trim() });
    setBusy(false);
    if (r.error) { setError(r.error.message); toast.error(`Couldn't send high-five: ${r.error.message}`); return; }
    toast.success(`High-five sent to ${name(to)}!`);
    setMessage(''); setTo('');
    await q.reload();
  }

  return (
    <>
      <PageHeader title="High-Fives" subtitle="Recognise a colleague. Everyone in the workspace can see it." />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Send appreciation">
          <form onSubmit={send} className="space-y-3">
            <Field label="Who?">
              <select className={inputCls} required value={to} onChange={(e) => setTo(e.target.value)}>
                <option value="">Select a colleague…</option>
                {members.filter((m) => m.id !== profile!.id && m.is_active).map((m) => <option key={m.id} value={m.id}>{m.full_name}</option>)}
              </select>
            </Field>
            <Field label="Category">
              <select className={inputCls} value={kind} onChange={(e) => setKind(e.target.value as AppreciationKind)}>
                {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v.emoji} {v.label}</option>)}
              </select>
            </Field>
            <Field label="Message"><textarea className={inputCls} required rows={3} maxLength={500} value={message} onChange={(e) => setMessage(e.target.value)} /></Field>
            <Button type="button" variant="ghost" className="w-full" disabled={polishing || !message.trim() || !aiEnabled} title={aiEnabled ? undefined : AI_MISSING_MSG} onClick={() => void polish()}>{polishing ? 'Polishing…' : '✨ Polish with AI'}</Button>
            {!aiEnabled && <p className="text-xs text-slate-500">{AI_MISSING_MSG}</p>}
            <ErrorNote message={error} />
            <Button type="submit" disabled={busy || !to || !message.trim()} className="w-full">{busy ? 'Sending…' : 'Send'}</Button>
          </form>
        </Card>
        <Card title="Appreciation feed" className="lg:col-span-2">
          {q.loading ? <Spinner /> : q.data.length === 0 ? <Empty>No appreciations yet. Be the first!</Empty> : (
            <ul className="space-y-3">
              {q.data.map((a) => {
                const k = kindOf(a.category);
                return (
                <li key={a.id} className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-lg">{KINDS[k].emoji}</span>
                    <span className="font-semibold">{name(a.sender_id)}</span><span className="text-slate-500">→</span><span className="font-semibold">{name(a.receiver_id)}</span>
                    <Badge tone="indigo">{KINDS[k].label}</Badge>
                    <span className="ml-auto text-xs text-slate-500">{new Date(a.created_at).toLocaleDateString()}</span>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-300">{a.message}</p>
                </li>
                );
              })}
            </ul>
          )}
          <div className="mt-2"><ErrorNote message={q.error} /></div>
        </Card>
      </div>
    </>
  );
}
