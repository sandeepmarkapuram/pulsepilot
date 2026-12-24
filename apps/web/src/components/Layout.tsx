import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { TIER_LABEL, hasAppAccess } from '../lib/roles';
import { RECRUPILOT_URL } from '../lib/supabase';
import NotificationBell from './NotificationBell';
import ThemeToggle from './ThemeToggle';

const ICONS: Record<string, string> = {
  '/': 'M3 10.5 12 3l9 7.5M5 9.5V21h14V9.5',
  '/attendance': 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4v5l3 2',
  '/leaves': 'M5 4h14v16H5zM9 2v4M15 2v4M5 10h14',
  '/comp-off': 'M12 3v18M3 12h18',
  '/calendar': 'M3 6h18v15H3zM3 10h18M8 3v4M16 3v4',
  '/holidays': 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  '/appreciations': 'M12 21s-8-4.9-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 6.1-8 11-8 11Z',
  '/employees': 'M16 20v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM22 20v-2a4 4 0 0 0-3-3.9M16 2.1a4 4 0 0 1 0 7.8',
  '/leave-policies': 'M4 6h16M4 12h16M4 18h16M8 4v4M16 10v4M10 16v4',
  '/profile': 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
  recrupilot: 'M7 17 17 7M8 7h9v9',
};
const NavIcon = ({ k }: { k: string }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="hidden shrink-0 md:block"><path d={ICONS[k]} /></svg>
);

const links = [
  ['/', 'Dashboard'], ['/attendance', 'Attendance'], ['/leaves', 'Leaves'], ['/comp-off', 'Comp-Off'],
  ['/calendar', 'Team Calendar'], ['/holidays', 'Holidays'], ['/appreciations', 'High-Fives'], ['/employees', 'Employees'], ['/profile', 'My Profile'],
] as const;

const KEY = 'pp.sidebarCollapsed';

export default function Layout() {
  const { profile, orgName, tier, signOut } = useAuth();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(KEY) === '1');
  const toggle = () => setCollapsed(c => { localStorage.setItem(KEY, c ? '0' : '1'); return !c; });
  const lbl = collapsed ? 'md:hidden' : '';
  return (
    <div className="flex min-h-screen w-full max-w-full min-w-0 flex-col md:flex-row">
      <aside className={`sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur transition-[width] duration-200 md:h-screen md:shrink-0 md:overflow-y-auto md:border-b-0 md:border-r dark:border-slate-800 dark:bg-slate-900/95 ${collapsed ? 'md:w-[72px]' : 'md:w-60'}`}>
        <div className={`flex items-center gap-2 px-4 py-4 md:px-5 ${collapsed ? 'md:flex-col md:px-0 md:gap-3' : 'md:flex-wrap'}`}>
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-indigo-600 text-sm font-bold text-white">P</span>
          <div className={`min-w-0 leading-tight ${lbl}`}>
            <div className="truncate font-bold">PulsePilot</div>
            <div className="max-w-[9rem] truncate text-xs text-slate-500 dark:text-slate-400">{orgName}</div>
          </div>
          <div className={`ml-auto flex shrink-0 items-center gap-0.5 ${collapsed ? 'md:ml-0 md:flex-col' : 'md:-ml-2 md:w-full'}`}>
            <NavLink to="/" end aria-label="Home" title="Home"
              className={({ isActive }) => `grid h-9 w-9 place-items-center rounded-lg md:hidden ${isActive ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V21h14V9.5" /><path d="M10 21v-6h4v6" /></svg>
            </NavLink>
            <NotificationBell />
            <ThemeToggle />
            <button onClick={toggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="hidden h-9 w-9 place-items-center rounded-lg text-slate-600 hover:bg-slate-100 md:grid dark:text-slate-300 dark:hover:bg-slate-800">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" />{collapsed ? <path d="m14 9 3 3-3 3" /> : <path d="m17 9-3 3 3 3" />}</svg>
            </button>
            <button onClick={() => void signOut()} aria-label="Sign out" title="Sign out"
              className="grid h-9 w-9 place-items-center rounded-lg text-slate-600 hover:bg-slate-100 md:hidden dark:text-slate-300 dark:hover:bg-slate-800">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="m16 17 5-5-5-5" /><path d="M21 12H9" /></svg>
            </button>
          </div>
        </div>
        <nav className={`flex max-w-full gap-1 overflow-x-auto no-scrollbar px-3 pb-3 md:flex-col md:overflow-x-visible md:pb-0 ${collapsed ? 'md:px-2' : ''}`}>
          {[...links, ...(tier === 'admin' ? [['/leave-policies', 'Leave Policies'] as const] : [])].map(([to, label]) => (
            <NavLink key={to} to={to} end={to === '/'} title={label} aria-label={label}
              className={({ isActive }) => `flex items-center gap-3 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium ${collapsed ? 'md:justify-center' : ''} ${isActive
                ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200'
                : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}>
              <NavIcon k={to} /><span className={lbl}>{label}</span>
            </NavLink>
          ))}
          {hasAppAccess(profile, 'recrupilot') && <a href={RECRUPILOT_URL} target="_blank" rel="noreferrer" title="RecruPilot" aria-label="RecruPilot"
            className={`flex items-center gap-3 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium text-slate-700 ${collapsed ? 'md:justify-center' : ''} hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800`}>
            <NavIcon k="recrupilot" /><span className={lbl}>RecruPilot ↗</span>
          </a>}
        </nav>
        <div className={`hidden border-t border-slate-200 p-4 md:mt-6 ${collapsed ? 'md:hidden' : 'md:block'} dark:border-slate-800`}>
          <NavLink to="/profile" className="block truncate text-sm font-semibold hover:underline">{profile?.full_name}</NavLink>
          <div className="mb-2 text-xs text-slate-500 dark:text-slate-400">{TIER_LABEL[tier]}</div>
          <button onClick={() => void signOut()} className="text-sm font-medium text-indigo-700 hover:underline dark:text-indigo-400">Sign out</button>
        </div>
      </aside>
      <main className="w-full max-w-full min-w-0 flex-1 p-4 sm:p-8">
        <div className="mx-auto max-w-6xl"><Outlet /></div>
      </main>
    </div>
  );
}
