import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { RefreshCw, ServerCrash } from 'lucide-react';
import { useApp } from '../hooks/useApp.jsx';
import Sidebar from './Sidebar.jsx';
import Topbar from './Topbar.jsx';
import SimulationBanner from './SimulationBanner.jsx';
import ToastHost from './ToastHost.jsx';

function LoadingScreen() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-6">
      <div className="flex flex-col items-center text-center">
        <div className="relative flex h-16 w-16 items-center justify-center rounded-3xl bg-gradient-to-br from-brand-400 via-brand-500 to-aqua-500 text-slate-950 shadow-glow">
          <RefreshCw size={26} className="animate-spin" aria-hidden="true" />
        </div>
        <p className="mt-5 font-display text-lg font-semibold text-ink">Connecting to the local backend…</p>
        <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-muted">
          Start the FastAPI server, then this window will load the latest device state.
        </p>
      </div>
    </div>
  );
}

function BackendUnavailable({ message, onRetry }) {
  const [retrying, setRetrying] = useState(false);
  const retry = async () => {
    setRetrying(true);
    try {
      await onRetry();
    } catch {
      // error state is handled by the provider
    } finally {
      setRetrying(false);
    }
  };
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-6">
      <div className="card card-pad w-full max-w-lg text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-500/12 text-rose-500">
          <ServerCrash size={26} aria-hidden="true" />
        </span>
        <h1 className="mt-4 font-display text-xl font-semibold text-ink">The backend is not reachable</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">{message}</p>
        <div className="surface-inset mt-5 p-3.5 text-left font-mono text-xs leading-relaxed text-muted">
          <p className="mb-1 font-sans text-[11px] font-bold uppercase tracking-wider text-ink">Start it from the project root</p>
          .venv/Scripts/python.exe -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
        </div>
        <button type="button" onClick={retry} disabled={retrying} className="btn btn-primary mt-5 w-full">
          <RefreshCw size={16} className={retrying ? 'animate-spin' : ''} aria-hidden="true" />
          {retrying ? 'Retrying…' : 'Retry connection'}
        </button>
      </div>
    </div>
  );
}

export default function AppShell() {
  const { state, user, loading, fatal, refresh, toasts, removeToast } = useApp();
  const [navOpen, setNavOpen] = useState(false);
  const location = useLocation();

  useEffect(() => {
    setNavOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [location.pathname]);

  if (loading && !state) return <LoadingScreen />;
  if (!state && fatal) return <BackendUnavailable message={fatal} onRetry={refresh} />;
  if (!state) return <LoadingScreen />;

  return (
    <div className="min-h-screen">
      <Sidebar open={navOpen} onClose={() => setNavOpen(false)} />
      <div className="flex min-h-screen flex-col lg:pl-[276px]">
        <Topbar onMenu={() => setNavOpen(true)} />
        <SimulationBanner />
        {fatal ? (
          <div className="border-b border-rose-500/25 bg-rose-500/10 px-4 py-2.5 text-center text-xs font-semibold text-rose-700 dark:text-rose-300">
            Live updates were interrupted. Reconnecting — {fatal}
          </div>
        ) : null}
        <main className="flex-1">
          <div className="mx-auto w-full max-w-[1500px] animate-fade-up px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
            <Outlet />
          </div>
        </main>
        <footer className="border-t border-line/70 px-4 py-4 text-center text-[11px] text-muted sm:px-6 lg:px-8">
          {user?.role === 'farmer'
            ? 'Smart Irrigation · Simple farm watering · Pump safety stays on the device'
            : 'Smart Irrigation System · ESP32 prototype · Local-first control with on-device pump safety'}
        </footer>
      </div>
      <ToastHost toasts={toasts} onDismiss={removeToast} />
    </div>
  );
}
