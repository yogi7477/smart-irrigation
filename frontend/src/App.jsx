import { Navigate, Outlet, Route, Routes } from 'react-router-dom';
import AppShell from './components/AppShell.jsx';
import AmbientBackground from './components/AmbientBackground.jsx';
import { useApp } from './hooks/useApp.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import LiveMonitoring from './pages/LiveMonitoring.jsx';
import IrrigationControl from './pages/IrrigationControl.jsx';
import SensorConfig from './pages/SensorConfig.jsx';
import Connectivity from './pages/Connectivity.jsx';
import Scheduling from './pages/Scheduling.jsx';
import Analytics from './pages/Analytics.jsx';
import Notifications from './pages/Notifications.jsx';
import Calibration from './pages/Calibration.jsx';
import Settings from './pages/Settings.jsx';
import About from './pages/About.jsx';
import FarmLands from './pages/FarmLands.jsx';
import FarmerHome from './pages/FarmerHome.jsx';
import FarmerWatering from './pages/FarmerWatering.jsx';
import FarmerAlerts from './pages/FarmerAlerts.jsx';
import FarmerHelp from './pages/FarmerHelp.jsx';

function AuthSplash() {
  return (
    <div className="flex min-h-screen items-center justify-center px-6">
      <div className="h-10 w-10 animate-spin rounded-full border-2 border-brand-400 border-t-transparent" aria-label="Loading" />
    </div>
  );
}

function RoleGate({ role }) {
  const { user, authLoading } = useApp();
  if (authLoading) return <AuthSplash />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== role) return <Navigate to={user.role === 'admin' ? '/' : '/farmer'} replace />;
  return <Outlet />;
}

export default function App() {
  return (
    <>
      <AmbientBackground />
      <Routes>
        <Route path="/login" element={<Login />} />

        <Route element={<RoleGate role="admin" />}>
          <Route element={<AppShell />}>
            <Route index element={<Dashboard />} />
            <Route path="monitor" element={<LiveMonitoring />} />
            <Route path="control" element={<IrrigationControl />} />
            <Route path="lands" element={<FarmLands />} />
            <Route path="sensors" element={<SensorConfig />} />
            <Route path="connectivity" element={<Connectivity />} />
            <Route path="schedule" element={<Scheduling />} />
            <Route path="analytics" element={<Analytics />} />
            <Route path="notifications" element={<Notifications />} />
            <Route path="calibration" element={<Calibration />} />
            <Route path="settings" element={<Settings />} />
            <Route path="about" element={<About />} />
          </Route>
        </Route>

        <Route element={<RoleGate role="farmer" />}>
          <Route element={<AppShell />}>
            <Route path="farmer" element={<FarmerHome />} />
            <Route path="farmer/lands" element={<FarmLands />} />
            <Route path="farmer/watering" element={<FarmerWatering />} />
            <Route path="farmer/alerts" element={<FarmerAlerts />} />
            <Route path="farmer/help" element={<FarmerHelp />} />
          </Route>
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}
