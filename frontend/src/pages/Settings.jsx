import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  Check,
  Clock,
  Cpu,
  Database,
  Droplet,
  Gauge,
  Info,
  Moon,
  Palette,
  RadioTower,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Timer,
  Waves,
  Wifi,
  Zap,
} from 'lucide-react';
import { api } from '../services/api.js';
import { useApp } from '../hooks/useApp.jsx';
import { formatDateTime, formatShortDuration, MODE_LABELS, SOURCE_LABELS } from '../services/format.js';
import { Badge, Card, InlineAlert, PageIntro } from '../components/Ui.jsx';

const THEME_OPTIONS = [
  {
    key: 'light',
    label: 'Light mode',
    description: 'Bright panels with soft emerald accents, suited to daylight labs.',
    icon: Sun,
  },
  {
    key: 'dark',
    label: 'Dark mode',
    description: 'Deep slate-green panels with luminous status accents for dim rooms.',
    icon: Moon,
  },
];

export default function Settings() {
  const { state, theme, setTheme, wsConnected } = useApp();
  const config = state.config;
  const auto = config?.auto || {};
  const sensors = config?.sensors || {};
  const relay = config?.relay || {};
  const connection = state.connection || {};
  const connected = Boolean(connection.connected);
  const activeSource = state.live_source || state.telemetry_source || null;

  const [health, setHealth] = useState(null);
  const [healthError, setHealthError] = useState(null);

  const loadHealth = async () => {
    try {
      const data = await api('/api/health');
      setHealth(data);
      setHealthError(null);
    } catch (error) {
      setHealthError(error.message || 'Health check failed.');
    }
  };

  useEffect(() => {
    loadHealth();
    const timer = window.setInterval(loadHealth, 15000);
    return () => window.clearInterval(timer);
  }, []);

  const threshold = Number(auto.soil_threshold_pct ?? 35);
  const hysteresis = Number(auto.hysteresis_pct ?? 5);
  const startPoint = Math.max(0, threshold - hysteresis);
  const pinRows = [
    ['Soil moisture', sensors.soil, 'GPIO'],
    ['DHT22 temp & humidity', sensors.dht22, 'GPIO'],
    ['Float switch', sensors.float, 'GPIO'],
    ['Rain sensor', sensors.rain, 'GPIO'],
    ['Water flow (optional)', sensors.flow, 'GPIO'],
  ];

  return (
    <div>
      <PageIntro
        eyebrow="General settings"
        title="Application appearance and system overview"
        description="General preferences are stored in SQLite and persist across restarts. Device pin settings, calibration, automatic rules, and schedules each have dedicated pages so hardware-critical changes stay easy to review."
        actions={(
          <Badge tone={connected ? 'success' : 'neutral'} icon={Wifi}>
            {connected ? `${SOURCE_LABELS[activeSource] || 'Device'} connected` : 'No live device'}
          </Badge>
        )}
      />

      <div className="grid gap-5 xl:grid-cols-12">
        <div className="space-y-5 xl:col-span-7">
          {/* Appearance */}
          <Card
            title="Appearance"
            subtitle="Choose light or dark mode. The choice is saved in the app settings table."
            icon={Palette}
            tone="brand"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              {THEME_OPTIONS.map((option) => {
                const Icon = option.icon;
                const active = theme === option.key;
                const isLight = option.key === 'light';
                return (
                  <button
                    key={option.key}
                    type="button"
                    onClick={() => setTheme(option.key)}
                    aria-pressed={active}
                    className={`group rounded-2xl border p-3 text-left transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${
                      active
                        ? 'border-brand-400/60 bg-brand-500/[0.08] shadow-soft'
                        : 'border-line bg-panel-2 hover:border-brand-400/40'
                    }`}
                  >
                    <div className={`relative h-28 overflow-hidden rounded-xl border ${isLight ? 'border-slate-200 bg-[#f1f7f4]' : 'border-slate-700/60 bg-[#07110f]'}`}>
                      <div className={`absolute inset-y-0 left-0 w-9 ${isLight ? 'bg-white' : 'bg-[#0c1719]'}`}>
                        <div className="mx-auto mt-3 h-3 w-3 rounded-md bg-gradient-to-br from-brand-400 to-aqua-500" />
                        <div className="mx-auto mt-3 h-1.5 w-4 rounded-full bg-brand-500/70" />
                        <div className={`mx-auto mt-2 h-1.5 w-4 rounded-full ${isLight ? 'bg-slate-200' : 'bg-slate-700'}`} />
                        <div className={`mx-auto mt-2 h-1.5 w-4 rounded-full ${isLight ? 'bg-slate-200' : 'bg-slate-700'}`} />
                      </div>
                      <div className="absolute inset-y-2.5 left-12 right-2.5 space-y-2">
                        <div className={`h-2 w-16 rounded-full ${isLight ? 'bg-slate-300' : 'bg-slate-600'}`} />
                        <div className="grid grid-cols-2 gap-2">
                          <div className={`h-11 rounded-lg border ${isLight ? 'border-slate-200 bg-white' : 'border-slate-700/60 bg-[#0e171b]'}`}>
                            <div className="m-2 h-2 w-7 rounded-full bg-emerald-500/80" />
                            <div className={`m-2 mt-1.5 h-1.5 w-10 rounded-full ${isLight ? 'bg-slate-200' : 'bg-slate-700'}`} />
                          </div>
                          <div className={`h-11 rounded-lg border ${isLight ? 'border-slate-200 bg-white' : 'border-slate-700/60 bg-[#0e171b]'}`}>
                            <div className="m-2 h-2 w-7 rounded-full bg-sky-500/80" />
                            <div className={`m-2 mt-1.5 h-1.5 w-10 rounded-full ${isLight ? 'bg-slate-200' : 'bg-slate-700'}`} />
                          </div>
                        </div>
                      </div>
                    </div>
                    <div className="mt-3 flex items-start justify-between gap-2">
                      <div>
                        <p className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                          <Icon size={15} aria-hidden="true" /> {option.label}
                        </p>
                        <p className="mt-1 text-xs leading-relaxed text-muted">{option.description}</p>
                      </div>
                      {active ? (
                        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-500 text-slate-950">
                          <Check size={14} strokeWidth={3} aria-hidden="true" />
                        </span>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>
            <p className="mt-4 flex items-start gap-2 text-xs leading-relaxed text-muted">
              <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
              The theme is saved through the backend settings endpoint and also remembered in this browser. Both modes keep the same safety colors: green for OK, amber for warning, red for faults.
            </p>
          </Card>

          {/* Automatic rules summary */}
          <Card
            title="Automatic irrigation summary"
            subtitle="Current device-synced rules used by the local irrigation engine"
            icon={Timer}
            tone="success"
            action={(
              <Link to="/control" className="btn btn-secondary btn-sm">
                Edit rules <ArrowUpRight size={13} aria-hidden="true" />
              </Link>
            )}
          >
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="surface-inset p-3.5">
                <p className="eyebrow">Starts at or below</p>
                <p className="mt-1.5 font-display text-xl font-semibold text-ink">{startPoint}%</p>
                <p className="mt-1 text-[11px] text-muted">stop threshold − hysteresis</p>
              </div>
              <div className="surface-inset p-3.5">
                <p className="eyebrow">Stops at or above</p>
                <p className="mt-1.5 font-display text-xl font-semibold text-ink">{threshold}%</p>
                <p className="mt-1 text-[11px] text-muted">calibrated soil moisture target</p>
              </div>
              <div className="surface-inset p-3.5">
                <p className="eyebrow">Hysteresis</p>
                <p className="mt-1.5 font-display text-xl font-semibold text-ink">{hysteresis}%</p>
                <p className="mt-1 text-[11px] text-muted">gap between start and stop points</p>
              </div>
              <div className="surface-inset p-3.5">
                <p className="eyebrow">Maximum runtime</p>
                <p className="mt-1.5 font-display text-xl font-semibold text-ink">{formatShortDuration(auto.max_runtime_s ?? 600)}</p>
                <p className="mt-1 text-[11px] text-muted">hard cap for every run</p>
              </div>
              <div className="surface-inset p-3.5">
                <p className="eyebrow">Minimum off time</p>
                <p className="mt-1.5 font-display text-xl font-semibold text-ink">{formatShortDuration(auto.min_off_s ?? 30)}</p>
                <p className="mt-1 text-[11px] text-muted">between automatic cycles</p>
              </div>
              <div className="surface-inset p-3.5">
                <p className="eyebrow">Manual watchdog</p>
                <p className="mt-1.5 font-display text-xl font-semibold text-ink">{auto.manual_watchdog_s ?? 5}s</p>
                <p className="mt-1 text-[11px] text-muted">stops manual runs on link loss</p>
              </div>
              <div className="surface-inset p-3.5">
                <p className="eyebrow">Current mode</p>
                <p className="mt-1.5 font-display text-xl font-semibold text-ink">{MODE_LABELS[state.device?.mode] || '--'}</p>
                <p className="mt-1 text-[11px] text-muted">{connected ? 'reported by the device' : 'no live device connected'}</p>
              </div>
            </div>
            {config?.calibration?.soil?.calibrated ? (
              <p className="mt-4 text-xs leading-relaxed text-muted">
                Soil calibration: dry reference <span className="font-mono font-semibold text-ink">{config.calibration.soil.dry_raw}</span> · wet reference <span className="font-mono font-semibold text-ink">{config.calibration.soil.wet_raw}</span>. Automatic mode uses these references to estimate moisture.
              </p>
            ) : (
              <p className="mt-4 flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
                <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                Soil moisture is not calibrated. Automatic irrigation is blocked until the calibration wizard is completed on the Calibration page.
              </p>
            )}
          </Card>

          {/* Hardware summary */}
          <Card
            title="Hardware pin summary"
            subtitle="Confirmed Plan A defaults for the 30-pin ESP32 DevKit V1, editable in Sensor Configuration"
            icon={Cpu}
            tone="neutral"
            action={(
              <Link to="/sensors" className="btn btn-secondary btn-sm">
                Sensor configuration <ArrowUpRight size={13} aria-hidden="true" />
              </Link>
            )}
          >
            <div className="overflow-x-auto">
              <table className="table-base min-w-[480px]">
                <thead>
                  <tr>
                    <th>Role</th>
                    <th>GPIO</th>
                    <th>State</th>
                    <th>Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {pinRows.map(([label, sensor, prefix]) => (
                    <tr key={label}>
                      <td className="font-medium text-ink">{label}</td>
                      <td><span className="code-chip">{sensor?.gpio != null ? `${prefix}${sensor.gpio}` : 'not assigned'}</span></td>
                      <td>
                        <Badge tone={sensor?.enabled ? 'success' : 'neutral'}>{sensor?.enabled ? 'Enabled' : 'Disabled'}</Badge>
                      </td>
                      <td className="text-xs text-muted">
                        {label.startsWith('Water flow') && sensor?.enabled && Number(sensor?.pulses_per_litre) > 0 ? `${sensor.pulses_per_litre} pulses/L` : sensor?.unit || '--'}
                      </td>
                    </tr>
                  ))}
                  <tr>
                    <td className="font-medium text-ink">Pump relay output</td>
                    <td><span className="code-chip">GPIO{relay.gpio ?? '--'}</span></td>
                    <td>
                      <Badge tone="brand">{relay.active_low ? 'Active LOW' : 'Active HIGH'}</Badge>
                    </td>
                    <td className="text-xs text-muted">ON = GPIO {relay.active_low ? 'LOW' : 'HIGH'} · OFF = GPIO {relay.active_low ? 'HIGH' : 'LOW'}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="mt-4 flex items-start gap-2 text-xs leading-relaxed text-muted">
              <ShieldCheck size={14} className="mt-0.5 shrink-0 text-brand-500/80" aria-hidden="true" />
              These pins match the wiring guide for the common ESP32 DevKit V1 30-pin board. If your physical wiring differs, update Sensor Configuration and add pull-up resistors where required, then re-verify each reading.
            </p>
          </Card>
        </div>

        <div className="space-y-5 xl:col-span-5">
          {/* Local backend */}
          <Card
            title="Local backend"
            subtitle="FastAPI service, realtime channel, and health"
            icon={Server}
            tone={health ? 'success' : 'warning'}
            action={<Badge tone={health ? 'success' : 'warning'}>{health ? 'Reachable' : healthError ? 'Unreachable' : 'Checking…'}</Badge>}
          >
            <dl className="space-y-3 text-sm">
              <div className="flex items-start justify-between gap-4 border-b border-line/70 pb-3">
                <dt className="text-muted">Backend address</dt>
                <dd className="text-right font-mono text-xs font-semibold text-ink">{window.location.host}</dd>
              </div>
              <div className="flex items-start justify-between gap-4 border-b border-line/70 pb-3">
                <dt className="text-muted">REST API</dt>
                <dd className="text-right font-mono text-xs font-semibold text-ink">http://127.0.0.1:8000/api</dd>
              </div>
              <div className="flex items-start justify-between gap-4 border-b border-line/70 pb-3">
                <dt className="text-muted">Realtime WebSocket</dt>
                <dd className="text-right text-xs font-semibold">
                  <span className={wsConnected ? 'text-emerald-600 dark:text-emerald-300' : 'text-amber-600 dark:text-amber-300'}>
                    {wsConnected ? 'Connected' : 'Reconnecting…'}
                  </span>
                </dd>
              </div>
              <div className="flex items-start justify-between gap-4 border-b border-line/70 pb-3">
                <dt className="text-muted">Application</dt>
                <dd className="text-right text-xs font-semibold text-ink">{health?.app || 'Smart Irrigation System'} <span className="text-muted">v{health?.version || '1.0.0'}</span></dd>
              </div>
              <div className="flex items-start justify-between gap-4">
                <dt className="text-muted">Server time</dt>
                <dd className="text-right text-xs font-semibold text-ink">{state.server_time ? formatDateTime(state.server_time) : '--'}</dd>
              </div>
            </dl>
            {healthError ? <p className="mt-3 text-xs font-medium text-rose-600 dark:text-rose-300">{healthError}</p> : null}
            <p className="mt-4 flex items-start gap-2 text-xs leading-relaxed text-muted">
              <Clock size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
              The backend runs only on this computer (127.0.0.1) and talks to the ESP32 through PySerial or Bleak.
            </p>
          </Card>

          {/* Storage */}
          <Card title="Data storage" subtitle="SQLite database and persistence" icon={Database} tone="info">
            <dl className="space-y-3 text-sm">
              <div className="flex items-start justify-between gap-4 border-b border-line/70 pb-3">
                <dt className="text-muted">Database engine</dt>
                <dd className="text-right text-xs font-semibold text-ink">SQLite via SQLAlchemy</dd>
              </div>
              <div className="flex items-start justify-between gap-4 border-b border-line/70 pb-3">
                <dt className="text-muted">Database file</dt>
                <dd className="text-right font-mono text-xs font-semibold text-ink">backend/data/irrigation.db</dd>
              </div>
              <div className="flex items-start justify-between gap-4 border-b border-line/70 pb-3">
                <dt className="text-muted">Stored records</dt>
                <dd className="max-w-[220px] text-right text-xs font-semibold leading-relaxed text-ink">Readings, sessions, pump events, configuration, calibration, schedules, notifications, settings, error logs</dd>
              </div>
              <div className="flex items-start justify-between gap-4">
                <dt className="text-muted">Source separation</dt>
                <dd className="text-right text-xs font-semibold text-ink">hardware · simulation</dd>
              </div>
            </dl>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link to="/analytics" className="btn btn-secondary btn-sm flex-1">
                <Gauge size={14} aria-hidden="true" /> Analytics & CSV exports
              </Link>
              <Link to="/calibration" className="btn btn-secondary btn-sm flex-1">
                <Droplet size={14} aria-hidden="true" /> Calibration
              </Link>
            </div>
          </Card>

          {/* Safety summary */}
          <Card title="Pump safety reminder" subtitle="Configured in firmware and mirrored by the app" icon={ShieldCheck} tone="success">
            <ul className="space-y-2.5 text-xs leading-relaxed text-muted">
              <li className="flex items-start gap-2"><Check size={14} className="mt-0.5 shrink-0 text-brand-500" aria-hidden="true" /> Pump is forced OFF at startup and after configuration changes.</li>
              <li className="flex items-start gap-2"><Check size={14} className="mt-0.5 shrink-0 text-brand-500" aria-hidden="true" /> Maximum runtime {formatShortDuration(auto.max_runtime_s ?? 600)} latches the pump off until you reset faults.</li>
              <li className="flex items-start gap-2"><Check size={14} className="mt-0.5 shrink-0 text-brand-500" aria-hidden="true" /> Emergency stop latches in ESP32 flash memory across resets and reconnects.</li>
              <li className="flex items-start gap-2"><Check size={14} className="mt-0.5 shrink-0 text-brand-500" aria-hidden="true" /> Low water, invalid sensors, or uncalibrated soil block pump starts; a failure never triggers irrigation.</li>
              <li className="flex items-start gap-2"><Check size={14} className="mt-0.5 shrink-0 text-brand-500" aria-hidden="true" /> Manual runs stop when the {auto.manual_watchdog_s ?? 5}s heartbeat watchdog expires; automatic and scheduled rules continue on the ESP32 without the app.</li>
            </ul>
            <Link to="/control" className="btn btn-secondary btn-sm mt-4 w-full">
              <Waves size={14} aria-hidden="true" /> Open safety & pump controls
            </Link>
          </Card>

          <InlineAlert tone="neutral" title="More device configuration">
            <span className="flex flex-wrap items-center gap-2">
              <SlidersHorizontal size={13} aria-hidden="true" />
              Pin assignments, relay polarity, and sensor enables live on the Sensor Configuration page. Schedules live on the Scheduling page. Thresholds, hysteresis, watchdogs, and runtime limits live on the Irrigation Control page.
            </span>
          </InlineAlert>
        </div>
      </div>
    </div>
  );
}
