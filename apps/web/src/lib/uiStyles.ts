export type Tone = 'green' | 'amber' | 'red' | 'indigo' | 'slate';

export const statusTone = (s: string): Tone =>
  s === 'Approved' || s === 'Present' ? 'green' : s === 'Rejected' || s === 'Absent' ? 'red' : s === 'On Leave' ? 'indigo' : s === 'Cancelled' ? 'slate' : 'amber';

export const inputCls =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

export const th = 'px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400';
export const td = 'px-3 py-2.5 text-sm';
