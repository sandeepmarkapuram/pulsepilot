import { setThemeMode, useThemeMode, type ThemeMode } from '../lib/theme';

const MODES: Record<ThemeMode, { label: string; next: ThemeMode; icon: string }> = {
  auto: { label: 'Auto', next: 'light', icon: 'M4 4h16v12H4zM8 20h8M12 16v4' },
  light: { label: 'Light', next: 'dark', icon: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4' },
  dark: { label: 'Dark', next: 'auto', icon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z' },
};

export default function ThemeToggle() {
  const { label, next, icon } = MODES[useThemeMode()];
  const hint = `Theme: ${label}. Switch to ${MODES[next].label}`;
  return (
    <button type="button" onClick={() => setThemeMode(next)} aria-label={hint} title={hint}
      className="grid h-9 w-9 place-items-center rounded-lg text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icon} /></svg>
    </button>
  );
}
