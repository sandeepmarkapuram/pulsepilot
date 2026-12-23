import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import { hasAppAccess } from './lib/roles';
import PwaUpdater from './components/PwaUpdater';
import Layout from './components/Layout';
import Login from './pages/Login';
import SetPassword from './pages/SetPassword';
import Dashboard from './pages/Dashboard';
import AttendancePage from './pages/Attendance';
import Leaves from './pages/Leaves';
import CompOff from './pages/CompOff';
import Holidays from './pages/Holidays';
import Appreciations from './pages/Appreciations';
import Employees from './pages/Employees';
import TeamCalendar from './pages/TeamCalendar';
import LeavePolicies from './pages/LeavePolicies';
import Profile from './pages/Profile';

function NoAccess() {
  const { signOut } = useAuth();
  return (
    <div className="grid min-h-screen place-items-center p-6 text-center">
      <div className="max-w-sm">
        <h1 className="mb-2 text-xl font-bold">Access restricted</h1>
        <p className="mb-5 text-slate-600 dark:text-slate-400">You don't have access to PulsePilot. Please contact your Admin.</p>
        <button onClick={() => void signOut()} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700">Sign Out</button>
      </div>
    </div>
  );
}

export default function App() {
  const { loading, session, profile, recovering } = useAuth();
  if (loading) return <p className="p-10 text-center text-slate-500">Loading…</p>;
  if (session && recovering) return <SetPassword forced={false} />;
  if (!session || !profile) return <Login />;
  if (!hasAppAccess(profile, 'pulsepilot')) return <NoAccess />;
  if (profile.must_reset_password) return <SetPassword forced />;
  return (
    <>
    <PwaUpdater />
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="attendance" element={<AttendancePage />} />
        <Route path="leaves" element={<Leaves />} />
        <Route path="comp-off" element={<CompOff />} />
        <Route path="calendar" element={<TeamCalendar />} />
        <Route path="holidays" element={<Holidays />} />
        <Route path="appreciations" element={<Appreciations />} />
        <Route path="profile" element={<Profile />} />
        <Route path="employees" element={<Employees />} />
        <Route path="leave-policies" element={<LeavePolicies />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
    </>
  );
}
