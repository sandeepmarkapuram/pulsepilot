import { useAiBrief } from '../lib/useAiBrief';
import { Badge, Button } from './ui';
import { AI_MISSING_MSG, aiEnabled, type BriefTag } from '../lib/ai';
import type { Insight } from '../lib/insights';

const tagTone = { Approve: 'green', Review: 'amber', Risk: 'red' } as const;

export function BriefBar({ ai, disabled }: { ai: ReturnType<typeof useAiBrief>; disabled?: boolean }) {
  return (
    <div className="mb-3 rounded-lg border border-violet-300 bg-violet-50 p-3 text-sm dark:border-violet-800 dark:bg-violet-950/40">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-violet-900 dark:text-violet-200">✨ AI Brief</span>
        <Button variant="ghost" onClick={() => void ai.run()} disabled={ai.loading || disabled || !aiEnabled} title={aiEnabled ? undefined : AI_MISSING_MSG}>{ai.loading ? 'Thinking…' : ai.brief ? 'Refresh' : 'Get AI brief'}</Button>
      </div>
      {!aiEnabled && <p className="mt-1 text-slate-700 dark:text-slate-300">{AI_MISSING_MSG}</p>}
      {ai.brief && <p className="mt-2 text-slate-900 dark:text-slate-100">{ai.brief.summary}</p>}
      {ai.error && <p role="alert" className="mt-2 text-rose-700 dark:text-rose-300">{ai.error}</p>}
    </div>
  );
}

const chipCls = {
  green: 'bg-emerald-700 text-white', amber: 'bg-amber-500 text-slate-900', red: 'bg-rose-700 text-white', indigo: 'bg-indigo-700 text-white',
};
export function InsightChips({ insights, tag }: { insights?: Insight[]; tag?: BriefTag }) {
  if (!insights?.length && !tag) return null;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      {insights?.map((i) => <span key={i.text} className={`rounded-md px-2 py-0.5 text-xs font-semibold ${chipCls[i.tone]}`}>{i.text}</span>)}
      {tag && <><Badge tone={tagTone[tag.tag]}>✨ {tag.tag}</Badge><span className="text-xs text-slate-700 dark:text-slate-300">{tag.note}</span></>}
    </div>
  );
}
