import { useSyncExternalStore } from 'react';

export type ThemeMode = 'auto' | 'light' | 'dark';

// Keep the key and resolution rule in sync with the pre-paint script in index.html.
const KEY = 'pulsepilot-theme';
const media = window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

const parse = (v: string | null): ThemeMode => (v === 'light' || v === 'dark' ? v : 'auto');

function read(): ThemeMode {
  try { return parse(localStorage.getItem(KEY)); } catch { return 'auto'; }
}

let mode = read();

function apply() {
  document.documentElement.classList.toggle('dark', mode === 'dark' || (mode === 'auto' && media.matches));
}

function update(next: ThemeMode) {
  mode = next;
  apply();
  listeners.forEach((l) => l());
}

export function setThemeMode(next: ThemeMode) {
  try { localStorage.setItem(KEY, next); } catch { /* storage blocked: applies for this session only */ }
  update(next);
}

apply();
media.addEventListener('change', apply);
// Follow a choice made in another tab.
window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) update(read()); });

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export const useThemeMode = () => useSyncExternalStore(subscribe, () => mode);
