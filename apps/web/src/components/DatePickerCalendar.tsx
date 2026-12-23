import { DayPicker, type Matcher } from 'react-day-picker';
import 'react-day-picker/style.css';
import { parseYmd, ymd, type HolidayMap } from '../lib/dates';

interface Props {
  /** working_days: weekends + holidays disabled (Leaves). non_working_days: only weekends + holidays enabled (Comp-Off). */
  mode: 'working_days' | 'non_working_days' | 'any';
  holidays?: HolidayMap;
  /** Selected YYYY-MM-DD, or '' for none. */
  value: string;
  /** Disable dates before this YYYY-MM-DD. */
  minDate?: string;
  /** Disable dates after this YYYY-MM-DD. */
  maxDate?: string;
  /** Extra YYYY-MM-DD dates to disable (e.g. already-applied leave). */
  disabledDates?: string[];
  onChange: (value: string) => void;
}

/** Shared calendar picker. Holiday keys are local YYYY-MM-DD strings, parsed locally (no UTC shift). */
export default function DatePickerCalendar({ mode, holidays = new Map(), value, minDate, maxDate, disabledDates, onChange }: Props) {
  const holidayDates = [...holidays.keys()].map(parseYmd);
  const working = mode === 'working_days';
  const disabled: Matcher[] = mode === 'any' ? [] : working
    ? [{ dayOfWeek: [0, 6] }, ...holidayDates]
    : [(d: Date) => d.getDay() !== 0 && d.getDay() !== 6 && !holidays.has(ymd(d))];
  if (disabledDates?.length) disabled.push(...disabledDates.map(parseYmd));
  if (minDate) disabled.push({ before: parseYmd(minDate) });
  if (maxDate) disabled.push({ after: parseYmd(maxDate) });
  const common = {
    weekStartsOn: 1 as const,
    captionLayout: 'dropdown' as const,
    startMonth: new Date(1940, 0),
    endMonth: new Date(Math.max(new Date().getFullYear() + 10, maxDate ? parseYmd(maxDate).getFullYear() : 0), 11),
    disabled,
    modifiers: { holiday: holidayDates },
    defaultMonth: value ? parseYmd(value) : minDate ? parseYmd(minDate) : maxDate ? parseYmd(maxDate) : new Date(),
  };
  return (
    <div className="leave-cal rounded-lg border border-slate-300 p-2 dark:border-slate-700">
      <DayPicker {...common} mode="single" selected={value ? parseYmd(value) : undefined} onSelect={(d) => { if (d) onChange(ymd(d)); }} />
      {mode !== 'any' && <p className="px-2 pb-1 text-xs text-slate-500 dark:text-slate-400">
        {working ? 'Weekends and company holidays are disabled.' : 'Only weekends and company holidays can be selected for Comp-Off.'}
      </p>}
    </div>
  );
}
