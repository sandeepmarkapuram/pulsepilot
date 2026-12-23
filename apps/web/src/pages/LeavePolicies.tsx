import { useEffect, useId, useState, type ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import { Badge, Button, Card, ErrorNote, Field, PageHeader, Spinner } from '../components/ui';
import { inputCls } from '../lib/uiStyles';
import { supabase } from '../lib/supabase';
import { unwrap, useAsync } from '../lib/useAsync';
import { useMembers } from '../lib/useMembers';

interface Policy {
  id: string; leave_type: string; label: string; annual_quota: number; prorate_on_join: boolean;
  carry_forward_allowed: boolean; max_carry_forward: number; expires_at_year_end: boolean; is_active: boolean;
}
interface RolloverResult { from_year: number; to_year: number; employees: number; carried_forward: number; expired: number; by_type: Record<string, { carried: number; expired: number }> }

const ORDER = ['casual', 'sick', 'earned', 'maternity', 'paternity', 'bereavement'];

function ConfirmModal({ title, busy, onClose, children }: { title: string; busy: boolean; onClose: () => void; children: ReactNode }) {
  const titleId = useId();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={busy ? undefined : onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={(e) => e.stopPropagation()} className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900">
        <h2 id={titleId} className="mb-3 text-lg font-bold">{title}</h2>
        {children}
      </div>
    </div>
  );
}

export default function LeavePolicies() {
  const { isAdmin, profile } = useAuth();
  const toast = useToast();
  const { members } = useMembers();
  const year = new Date().getFullYear();
  const activeCount = members.filter((m) => m.is_active).length;
  const [draft, setDraft] = useState<Policy[] | null>(null);
  const [confirm, setConfirm] = useState<'apply' | 'rollover' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<RolloverResult | null>(null);

  const q = useAsync(async () => {
    if (!isAdmin) return [] as Policy[];
    await supabase.rpc('ensure_leave_policies');
    const rows = unwrap<Policy[]>(await supabase.from('leave_policies').select('*'), []);
    const sorted = rows.sort((a, b) => ORDER.indexOf(a.leave_type) - ORDER.indexOf(b.leave_type));
    setDraft(sorted);
    return sorted;
  }, [] as Policy[]);

  if (!isAdmin) return <Navigate to="/" replace />;
  if (q.loading || !draft) return <Spinner />;

  const patch = (id: string, p: Partial<Policy>) => setDraft(draft.map((d) => (d.id === id ? { ...d, ...p } : d)));
  const invalid = draft.some((d) => !(d.annual_quota >= 0) || !(d.max_carry_forward >= 0));

  async function save(): Promise<boolean> {
    for (const d of draft!) {
      const { error: e } = await supabase.from('leave_policies').update({
        annual_quota: d.annual_quota, prorate_on_join: d.prorate_on_join, carry_forward_allowed: d.carry_forward_allowed,
        max_carry_forward: d.carry_forward_allowed ? d.max_carry_forward : 0, expires_at_year_end: d.expires_at_year_end,
        is_active: d.is_active, updated_at: new Date().toISOString(), updated_by: profile!.id,
      }).eq('id', d.id);
      if (e) throw new Error(e.message);
    }
    return true;
  }

  const openConfirm = (which: 'apply' | 'rollover') => { setError(null); setConfirm(which); };
  const closeConfirm = () => { setError(null); setConfirm(null); };

  async function saveAndApply() {
    setBusy(true); setError(null);
    try {
      await save();
      const { data, error: e } = await supabase.rpc('apply_global_leave_policy', { p_year: year });
      if (e) throw new Error(e.message);
      toast.success(`Policy saved and applied to ${(data as { employees_updated: number }).employees_updated} employees.`);
      setConfirm(null); await q.reload();
    } catch (e) { setError(e instanceof Error ? e.message : 'Failed'); }
    finally { setBusy(false); }
  }

  async function rollover() {
    setBusy(true); setError(null);
    try {
      const { data, error: e } = await supabase.rpc('run_year_end_leave_rollover', { p_from_year: year });
      if (e) throw new Error(e.message);
      setSummary(data as RolloverResult); setConfirm(null);
      toast.success('Year-end rollover complete.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Failed'); }
    finally { setBusy(false); }
  }

  return (
    <>
      <PageHeader title="Leave Policies" subtitle="Annual entitlements applied to every employee, pro-rated from their joining date." />
      <div className="space-y-6">
        {draft.map((d) => (
          <Card key={d.id} title={d.label} action={<Badge tone={d.is_active ? 'green' : 'slate'}>{d.is_active ? 'Active' : 'Inactive'}</Badge>}>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Annual quota (days)"><input className={inputCls} type="number" min={0} step={0.5} value={d.annual_quota} onChange={(e) => patch(d.id, { annual_quota: Number(e.target.value) })} /></Field>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={d.prorate_on_join} onChange={(e) => patch(d.id, { prorate_on_join: e.target.checked })} />Pro-rata on joining</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={d.carry_forward_allowed} onChange={(e) => patch(d.id, { carry_forward_allowed: e.target.checked })} />Allow carry-forward</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={d.is_active} onChange={(e) => patch(d.id, { is_active: e.target.checked })} />Active</label>
              {d.carry_forward_allowed && (
                <Field label="Max carry-forward (days)"><input className={inputCls} type="number" min={0} step={0.5} value={d.max_carry_forward} onChange={(e) => patch(d.id, { max_carry_forward: Number(e.target.value) })} /></Field>
              )}
            </div>
            <p className="mt-3 text-sm text-slate-600 dark:text-slate-400">
              {d.carry_forward_allowed ? `Up to ${d.max_carry_forward} days carry forward; excess expires.` : 'Expires at year-end.'}
            </p>
          </Card>
        ))}
        <div className="flex flex-wrap gap-3">
          <Button disabled={busy || invalid} onClick={() => openConfirm('apply')}>Save &amp; Apply Globally</Button>
          <Button variant="ghost" disabled={busy} onClick={() => openConfirm('rollover')}>Run Year-End Rollover</Button>
        </div>

        {confirm === 'apply' && (
          <ConfirmModal title="Confirm: apply policy globally" busy={busy} onClose={closeConfirm}>
            <p className="text-sm">This saves the policy and recalculates <b>{year}</b> balances for <b>{activeCount}</b> active employees. Used days and carried-forward days are preserved.</p>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">Pro-rata: the joining month counts in full, rounded to 0.5 day. Joining in July → 6/12 of the annual quota; joining before 1 Jan → full quota.</p>
            <div className="mt-3"><ErrorNote message={error} /></div>
            <div className="mt-3 flex justify-end gap-2"><Button variant="ghost" autoFocus disabled={busy} onClick={closeConfirm}>Cancel</Button><Button disabled={busy} onClick={() => void saveAndApply()}>{busy ? 'Applying…' : 'Confirm'}</Button></div>
          </ConfirmModal>
        )}
        {confirm === 'rollover' && (
          <ConfirmModal title={`Confirm: roll over ${year} → ${year + 1}`} busy={busy} onClose={closeConfirm}>
            <p className="text-sm">Closes {year} for <b>{activeCount}</b> active employees. Leave types that don't allow carry-forward expire entirely; others carry up to their cap and the excess expires. Balances switch to {year + 1}. Safe to re-run.</p>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">Unsaved policy edits above are not applied by the rollover — save them first.</p>
            <div className="mt-3"><ErrorNote message={error} /></div>
            <div className="mt-3 flex justify-end gap-2"><Button variant="ghost" autoFocus disabled={busy} onClick={closeConfirm}>Cancel</Button><Button variant="danger" disabled={busy} onClick={() => void rollover()}>{busy ? 'Running…' : `Roll over to ${year + 1}`}</Button></div>
          </ConfirmModal>
        )}
        {summary && (
          <Card title={`Rollover summary ${summary.from_year} → ${summary.to_year}`}>
            <p className="text-sm">{summary.employees} employees · <b>{summary.carried_forward}</b> days carried forward · <b>{summary.expired}</b> days expired</p>
            <ul className="mt-2 space-y-1 text-sm text-slate-600 dark:text-slate-400">
              {Object.entries(summary.by_type).map(([t, v]) => <li key={t} className="capitalize">{t}: {v.carried} carried, {v.expired} expired</li>)}
            </ul>
          </Card>
        )}
      </div>
    </>
  );
}
