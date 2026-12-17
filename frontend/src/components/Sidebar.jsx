import { NavLink } from 'react-router-dom';
import { ChevronRight, Droplets, LogOut, ShieldCheck, User, Wifi, X } from 'lucide-react';
import { useApp } from '../hooks/useApp.jsx';
import { navGroupsForRole } from './navigation.js';

export default function Sidebar({ open, onClose }) {
  const { state, user, signOut, wsConnected } = useApp();
  const connection = state?.connection;
  const connected = Boolean(connection?.connected);
  const simulated = Boolean(connection?.simulated);
  const farmer = user?.role === 'farmer';
  const groups = navGroupsForRole(user?.role);

  return (
    <>
      <div
        className={`fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-sm transition-opacity lg:hidden ${
          open ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-[276px] flex-col overflow-hidden border-r border-white/5 bg-[#07110f] text-slate-200 transition-transform duration-300 ease-out lg:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-brand-500/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-16 h-56 w-56 rounded-full bg-aqua-500/10 blur-3xl" />

        <div className="relative flex items-center justify-between gap-3 px-5 pb-5 pt-5">
          <div className="flex items-center gap-3">
            <div className="relative flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-400 via-brand-500 to-aqua-500 text-slate-950 shadow-glow">
              <Droplets size={23} strokeWidth={2.3} aria-hidden="true" />
            </div>
            <div className="leading-tight">
              <p className="font-display text-[15px] font-semibold tracking-tight text-white">Smart Irrigation</p>
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-emerald-200/55">
                {farmer ? 'Farmer Portal' : 'ESP32 Control Center'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 transition hover:bg-white/10 hover:text-white lg:hidden"
            aria-label="Close navigation"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="relative flex-1 space-y-5 overflow-y-auto px-3.5 pb-4 pt-1" aria-label="Main navigation">
          {groups.map((group) => (
            <div key={group.label}>
              <p className="mb-1.5 px-3 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500">{group.label}</p>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      onClick={onClose}
                      className={({ isActive }) =>
                        `group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] font-medium transition-all duration-200 ${
                          isActive
                            ? 'bg-gradient-to-r from-brand-500/25 via-brand-500/10 to-transparent text-white shadow-[inset_0_0_0_1px_rgb(52_211_153_/_0.22)]'
                            : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-100'
                        }`
                      }
                    >
                      {({ isActive }) => (
                        <>
                          {isActive ? (
                            <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-gradient-to-b from-brand-300 to-aqua-400" aria-hidden="true" />
                          ) : null}
                          <Icon
                            size={17}
                            strokeWidth={isActive ? 2.3 : 1.9}
                            className={isActive ? 'text-brand-300' : 'text-slate-500 transition group-hover:text-slate-300'}
                            aria-hidden="true"
                          />
                          <span className="flex-1 truncate">{item.label}</span>
                          {isActive ? <ChevronRight size={14} className="text-brand-300/70" aria-hidden="true" /> : null}
                        </>
                      )}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="relative border-t border-white/[0.07] p-4">
          <div className="mb-3 flex items-center gap-2.5 rounded-2xl border border-white/[0.08] bg-white/[0.04] p-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-500/15 text-brand-200">
              <User size={16} aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1 leading-tight">
              <p className="truncate text-[13px] font-semibold text-white">{user?.username || 'Account'}</p>
              <p className="mt-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-500">
                {farmer ? 'Farmer' : 'Farm admin'}
              </p>
            </div>
            <button
              type="button"
              onClick={signOut}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/10 hover:text-white"
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut size={15} aria-hidden="true" />
            </button>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-white/[0.04] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-400">
                <Wifi size={13} className={wsConnected ? 'text-brand-300' : 'text-amber-300'} aria-hidden="true" />
                Live link
              </span>
              <span className={`h-2 w-2 rounded-full ${connected ? (simulated ? 'bg-amber-400' : 'bg-brand-300') : 'bg-slate-500'}`} />
            </div>
            <p className="mt-2 text-[13px] font-semibold text-slate-100">
              {connected
                ? farmer
                  ? simulated
                    ? 'Practice device (simulated)'
                    : 'Farm device online'
                  : simulated
                    ? 'Simulated ESP32'
                    : connection?.transport === 'ble'
                      ? 'ESP32 over BLE'
                      : `ESP32 on ${connection?.port || 'USB'}`
                : farmer
                  ? 'Farm device offline'
                  : 'No device connected'}
            </p>
            <p className="mt-1 flex items-start gap-1.5 text-[11px] leading-relaxed text-slate-400">
              <ShieldCheck size={13} className="mt-0.5 shrink-0 text-brand-300/80" aria-hidden="true" />
              {farmer
                ? "The pump's safety rules keep working on the device if this app closes."
                : 'Local pump safety keeps running on the ESP32 if this app disconnects.'}
            </p>
          </div>
          <p className="mt-3 text-center text-[10px] font-medium tracking-wide text-slate-600">
            {wsConnected ? 'Realtime channel connected' : 'Realtime channel reconnecting…'} · v1.1.0
          </p>
        </div>
      </aside>
    </>
  );
}
