import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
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

export default function App() {
  const { loading, session, profile, recovering } = useAuth();
  if (loading) return <p className="p-10 text-center text-slate-500">Loading…</p>;
  if (session && recovering) return <SetPassword forced={false} />;
  if (!session || !profile) return <Login />;
  if (profile.must_reset_password) return <SetPassword forced />;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="attendance" element={<AttendancePage />} />
        <Route path="leaves" element={<Leaves />} />
        <Route path="comp-off" element={<CompOff />} />
        <Route path="holidays" element={<Holidays />} />
        <Route path="appreciations" element={<Appreciations />} />
        <Route path="employees" element={<Employees />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
