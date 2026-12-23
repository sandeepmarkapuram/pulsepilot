import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import DatePickerCalendar from './DatePickerCalendar';
import { fmtDate, type HolidayMap } from '../lib/dates';

interface Props {
  label: string;
  mode?: 'working_days' | 'non_working_days' | 'any';
  holidays?: HolidayMap;
  required?: boolean;
  value: string;
  minDate?: string;
  maxDate?: string;
  disabledDates?: string[];
  onChange: (value: string) => void;
}

/** Single-date input with a calendar popover (portal-rendered so modals never clip it). */
export default function DatePickerField({ label, value, onChange, required, mode = 'any', ...cal }: Props) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);

  const place = () => {
    const b = btn.current?.getBoundingClientRect();
    if (!b) return;
    const h = pop.current?.offsetHeight ?? 380, w = pop.current?.offsetWidth ?? 320;
    const below = b.bottom + 4;
    const top = below + h > window.innerHeight && b.top - h - 4 > 0 ? b.top - h - 4 : below;
    setPos({ top: Math.max(4, top), left: Math.max(4, Math.min(b.left, window.innerWidth - w - 4)) });
  };
  useLayoutEffect(() => { if (open) place(); }, [open]);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!pop.current?.contains(t) && !btn.current?.contains(t)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); btn.current?.focus(); } };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);
  return (
    <div className="relative">
      <span className="mb-1 block text-sm font-medium">{label}</span>
      <button ref={btn} type="button" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}
        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-left text-sm focus:border-indigo-500 focus:outline-none dark:border-slate-700">
        {value ? fmtDate(value) : <span className="text-slate-500">Select date</span>}
      </button>
      {required && <input tabIndex={-1} aria-hidden required value={value} onChange={() => {}} className="pointer-events-none absolute bottom-0 left-1/2 h-0 w-0 opacity-0" />}
      {open && createPortal(
        <div ref={pop} role="dialog" style={{ position: 'fixed', top: pos?.top ?? 0, left: pos?.left ?? 0, visibility: pos ? 'visible' : 'hidden' }}
          className="z-[100] max-w-[calc(100vw-8px)] rounded-lg bg-white shadow-lg dark:bg-slate-900">
          <DatePickerCalendar {...cal} mode={mode} value={value} onChange={(v) => { onChange(v); setOpen(false); btn.current?.focus(); }} />
        </div>, document.body)}
    </div>
  );
}
