import { DayPicker, type DateRange, type Matcher } from 'react-day-picker';
import 'react-day-picker/style.css';
import { parseYmd, ymd, type HolidayMap } from '../lib/dates';

interface Props {
  /** working_days: weekends + holidays disabled (Leaves). non_working_days: only weekends + holidays enabled (Comp-Off). */
  mode: 'working_days' | 'non_working_days';
  holidays: HolidayMap;
  start: string;
  /** Range end (working_days only). Defaults to start. */
  end?: string;
  /** Disable dates after this YYYY-MM-DD. */
  maxDate?: string;
  onChange: (start: string, end: string) => void;
}

/** Shared calendar picker. Holiday keys are local YYYY-MM-DD strings, parsed locally (no UTC shift). */
export default function DatePickerCalendar({ mode, holidays, start, end, maxDate, onChange }: Props) {
  const holidayDates = [...holidays.keys()].map(parseYmd);
  const working = mode === 'working_days';
  const disabled: Matcher[] = working
    ? [{ dayOfWeek: [0, 6] }, ...holidayDates]
    : [(d: Date) => d.getDay() !== 0 && d.getDay() !== 6 && !holidays.has(ymd(d))];
  if (maxDate) disabled.push({ after: parseYmd(maxDate) });
  const common = {
    weekStartsOn: 1 as const,
    disabled,
    modifiers: { holiday: holidayDates },
    defaultMonth: start ? parseYmd(start) : maxDate ? parseYmd(maxDate) : new Date(),
  };
  return (
    <div className="leave-cal rounded-lg border border-slate-300 p-2 dark:border-slate-700">
      {working ? (
        <DayPicker
          {...common}
          mode="range"
          selected={{ from: parseYmd(start), to: parseYmd(end ?? start) } as DateRange}
          onSelect={(r, clicked) => {
            if (!r?.from) return onChange(ymd(clicked), ymd(clicked));
            const e = end ?? start;
            if (start !== e && clicked >= parseYmd(start) && clicked <= parseYmd(e)) return onChange(ymd(clicked), ymd(clicked));
            onChange(ymd(r.from), ymd(r.to ?? r.from));
          }}
        />
      ) : (
        <DayPicker {...common} mode="single" selected={start ? parseYmd(start) : undefined} onSelect={(d) => { if (d) onChange(ymd(d), ymd(d)); }} />
      )}
      <p className="px-2 pb-1 text-xs text-slate-500 dark:text-slate-400">
        {working ? 'Weekends and company holidays are disabled.' : 'Only weekends and company holidays can be selected for Comp-Off.'}
      </p>
    </div>
  );
}
