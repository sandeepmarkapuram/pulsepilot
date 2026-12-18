import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { TIER_LABEL, hasAppAccess } from '../lib/roles';
import { RECRUPILOT_URL } from '../lib/supabase';
import NotificationBell from './NotificationBell';

const links = [
  ['/', 'Dashboard'], ['/attendance', 'Attendance'], ['/leaves', 'Leaves'], ['/comp-off', 'Comp-Off'],
  ['/calendar', 'Team Calendar'], ['/holidays', 'Holidays'], ['/appreciations', 'High-Fives'], ['/employees', 'Employees'], ['/profile', 'My Profile'],
] as const;

export default function Layout() {
  const { profile, orgName, tier, signOut } = useAuth();
  return (
    <div className="flex min-h-screen w-full max-w-full min-w-0 flex-col md:flex-row">
      <aside className="border-b border-slate-200 bg-white md:w-60 md:border-b-0 md:border-r dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2 px-5 py-4">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-indigo-600 text-sm font-bold text-white">P</span>
          <div className="leading-tight">
            <div className="font-bold">PulsePilot</div>
            <div className="max-w-[9rem] truncate text-xs text-slate-500 dark:text-slate-400">{orgName}</div>
          </div>
          <div className="ml-auto"><NotificationBell /></div>
        </div>
        <nav className="flex max-w-full gap-1 overflow-x-auto no-scrollbar px-3 pb-3 md:flex-col md:pb-0">
          {links.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === '/'}
              className={({ isActive }) => `whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium ${isActive
                ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200'
                : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}>
              {label}
            </NavLink>
          ))}
          {hasAppAccess(profile, 'recrupilot') && <a href={RECRUPILOT_URL} target="_blank" rel="noreferrer"
            className="whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800">
            RecruPilot ↗
          </a>}
          <button onClick={() => void signOut()}
            className="whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium text-indigo-700 hover:bg-slate-100 md:hidden dark:text-indigo-400 dark:hover:bg-slate-800">
            Sign out
          </button>
        </nav>
        <div className="hidden border-t border-slate-200 p-4 md:mt-6 md:block dark:border-slate-800">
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
