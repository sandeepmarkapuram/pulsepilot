import { DayPicker, type DateRange } from 'react-day-picker';
import 'react-day-picker/style.css';
import { parseYmd, ymd, type HolidayMap } from '../lib/dates';

interface Props { start: string; end: string; holidays: HolidayMap; onChange: (start: string, end: string) => void }

/** Range calendar (single day = same start/end). Weekends and company holidays are disabled. */
export default function LeaveCalendar({ start, end, holidays, onChange }: Props) {
  const holidayDates = [...holidays.keys()].map(parseYmd);
  const selected: DateRange = { from: parseYmd(start), to: parseYmd(end) };
  return (
    <div className="leave-cal rounded-lg border border-slate-300 p-2 dark:border-slate-700">
      <DayPicker
        mode="range"
        weekStartsOn={1}
        selected={selected}
        defaultMonth={parseYmd(start)}
        disabled={[{ dayOfWeek: [0, 6] }, ...holidayDates]}
        modifiers={{ holiday: holidayDates }}
        onSelect={(r, clicked) => {
          // Clicking inside an existing multi-day range restarts from the clicked day.
          if (!r?.from) return onChange(ymd(clicked), ymd(clicked));
          const from = r.from, to = r.to ?? r.from;
          if (start !== end && clicked >= parseYmd(start) && clicked <= parseYmd(end)) return onChange(ymd(clicked), ymd(clicked));
          onChange(ymd(from), ymd(to));
        }}
      />
      <p className="px-2 pb-1 text-xs text-slate-500 dark:text-slate-400">Weekends and company holidays are disabled.</p>
    </div>
  );
}
