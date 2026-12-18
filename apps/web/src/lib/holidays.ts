import { supabase } from './supabase';
import type { HolidayMap } from './dates';

export async function fetchHolidayMap(): Promise<HolidayMap> {
  const { data } = await supabase.from('holiday_calendar').select('holiday_date, name');
  return new Map((data ?? []).map((h: { holiday_date: string; name: string }) => [h.holiday_date.slice(0, 10), h.name]));
}
