import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Menu, Moon, Sun } from 'lucide-react';
import { useApp } from '../hooks/useApp.jsx';
import { findNavItem } from './navigation.js';
import ConnectionPill from './ConnectionPill.jsx';

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const date = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: '2-digit', month: 'short' }).format(now);
  const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(now);
  return (
    <div className="hidden text-right xl:block" aria-label="Local clock">
      <p className="font-mono text-[13px] font-semibold tabular-nums leading-tight text-ink">{time}</p>
      <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">{date}</p>
    </div>
  );
}

function FarmerLinkPill({ connected, simulated }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold ${
        connected
          ? simulated
            ? 'border-amber-500/35 bg-amber-400/15 text-amber-800 dark:text-amber-200'
            : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
          : 'border-line bg-panel-2 text-muted'
      }`}
    >
      <span className={`h-2 w-2 rounded-full ${connected ? (simulated ? 'bg-amber-400' : 'bg-emerald-400') : 'bg-slate-400'}`} aria-hidden="true" />
      {connected ? (simulated ? 'Practice mode' : 'Farm online') : 'Farm offline'}
    </span>
  );
}

export default function Topbar({ onMenu }) {
  const { state, user, theme, setTheme } = useApp();
  const location = useLocation();
  const item = findNavItem(location.pathname, user?.role);
  const Icon = item.icon;
  const isDark = theme === 'dark';
  const farmer = user?.role === 'farmer';
  const connection = state?.connection;

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-canvas/80 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-[1500px] items-center gap-3 px-4 sm:px-6 lg:px-8">
        <button type="button" onClick={onMenu} className="icon-btn shrink-0 lg:hidden" aria-label="Open navigation">
          <Menu size={18} />
        </button>
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-panel text-brand-600 shadow-sm dark:text-brand-300 sm:inline-flex">
            <Icon size={17} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="truncate font-display text-[15px] font-semibold leading-tight tracking-tight text-ink sm:text-base">{item.label}</p>
            <p className="truncate text-[11px] font-medium text-muted">
              {farmer ? (
                <>
                  {user?.username}
                  <span className="mx-1.5 text-line">/</span>
                  <span className="uppercase tracking-wide">Farmer account</span>
                </>
              ) : (
                <>
                  {state?.config?.device_id || 'esp32-irrigation'}
                  <span className="mx-1.5 text-line">/</span>
                  <span className="uppercase tracking-wide">
                    {state?.live_source === 'simulation' ? 'Simulated device' : state?.live_source === 'hardware' ? 'Real hardware' : 'Offline view'}
                  </span>
                </>
              )}
            </p>
          </div>
        </div>

        {farmer ? (
          <FarmerLinkPill connected={Boolean(connection?.connected)} simulated={Boolean(connection?.simulated)} />
        ) : (
          <ConnectionPill compact />
        )}
        <Clock />

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setTheme(isDark ? 'light' : 'dark')}
            className="icon-btn"
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {isDark ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
          </button>
        </div>
      </div>
    </header>
  );
}
