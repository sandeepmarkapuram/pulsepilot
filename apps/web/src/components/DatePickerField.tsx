import { useEffect, useRef, useState } from 'react';
import DatePickerCalendar from './DatePickerCalendar';
import { fmtDate, type HolidayMap } from '../lib/dates';

interface Props {
  label: string;
  mode: 'working_days' | 'non_working_days';
  holidays: HolidayMap;
  value: string;
  minDate?: string;
  maxDate?: string;
  disabledDates?: string[];
  onChange: (value: string) => void;
}

/** Single-date input with a calendar popover. */
export default function DatePickerField({ label, value, onChange, ...cal }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <span className="mb-1 block text-sm font-medium">{label}</span>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-left text-sm focus:border-indigo-500 focus:outline-none dark:border-slate-700">
        {value ? fmtDate(value) : <span className="text-slate-500">Select date</span>}
      </button>
      {open && (
        <div className="absolute z-20 mt-1 bg-white shadow-lg dark:bg-slate-900">
          <DatePickerCalendar {...cal} value={value} onChange={(v) => { onChange(v); setOpen(false); }} />
        </div>
      )}
    </div>
  );
}
