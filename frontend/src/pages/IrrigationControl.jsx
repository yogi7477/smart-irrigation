import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Play,
  Power,
  RadioTower,
  RotateCcw,
  Save,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Siren,
  Square,
  Timer,
  XCircle,
} from 'lucide-react';
import { useApp } from '../hooks/useApp.jsx';
import { formatDuration, formatShortDuration, formatTime, MODE_DESCRIPTIONS, MODE_LABELS, reasonLabel } from '../services/format.js';
import { Badge, Card, Field, InlineAlert, Modal, PageIntro } from '../components/Ui.jsx';
import SafetyPanel from '../dashboard/SafetyPanel.jsx';

const MODE_META = {
  auto: { icon: Timer, tone: 'success', tile: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' },
  manual: { icon: Power, tone: 'warning', tile: 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300' },
  scheduled: { icon: Clock, tone: 'info', tile: 'border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300' },
};

const LEASE_PRESETS = [15, 30, 60, 120, 300, 600];

export default function IrrigationControl() {
  const { state, run, pushToast } = useApp();
  const connection = state.connection || {};
  const device = state.device;
  const connected = Boolean(connection.connected);
  const pump = device?.pump;
  const mode = device?.mode;
  const safety = device?.safety || {};
  const estop = Boolean(device?.estop);
  const config = state.config;
  const maxRuntime = config?.auto?.max_runtime_s ?? 600;
  const watchdog = config?.auto?.manual_watchdog_s ?? 5;

  const [lease, setLease] = useState(60);
  const [confirmStart, setConfirmStart] = useState(false);
  const [busy, setBusy] = useState('');
  const [log, setLog] = useState([]);
  const [autoForm, setAutoForm] = useState({
    soil_threshold_pct: 35,
    hysteresis_pct: 5,
    max_runtime_s: 600,
    min_off_s: 30,
    manual_watchdog_s: 5,
  });
  const [savingAuto, setSavingAuto] = useState(false);

  // Sync the form only when the saved values themselves change, not on every telemetry broadcast.
  const autoSyncedKey = JSON.stringify(config?.auto || {});
  useEffect(() => {
    if (config?.auto) setAutoForm({ ...config.auto });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSyncedKey]);

  useEffect(() => {
    setLease((current) => {
      const clamped = Math.max(5, Math.min(maxRuntime, Number(current) || 60));
      return clamped;
    });
  }, [maxRuntime]);

  const allowedPresets = useMemo(() => {
    const presets = LEASE_PRESETS.filter((value) => value <= maxRuntime);
    return presets.length ? presets : [maxRuntime];
  }, [maxRuntime]);

  const addLog = (cmd, ok, message) => {
    setLog((items) => [{ id: `${Date.now()}-${Math.random()}`, at: new Date().toISOString(), cmd, ok, message }, ...items].slice(0, 8));
  };

  const sendCommand = async (cmd, args = {}, title = cmd) => {
    if (busy) return { ok: false };
    setBusy(cmd);
    try {
      const result = await run('/api/commands', { method: 'POST', body: { cmd, args } });
      if (result.ok) {
        const ack = result.data?.ack || {};
        addLog(cmd, true, ack.message || result.data?.message || 'Command confirmed');
        pushToast({ tone: 'success', title, message: ack.message || result.data?.message || 'The device acknowledged the command.' });
      } else {
        addLog(cmd, false, result.error?.message || 'Command rejected');
      }
      return result;
    } finally {
      setBusy('');
    }
  };

  const selectMode = async (nextMode) => {
    if (nextMode === mode) return;
    await sendCommand('set_mode', { mode: nextMode }, `Mode set to ${MODE_LABELS[nextMode]}`);
  };

  const startPump = async () => {
    setConfirmStart(false);
    await sendCommand('pump.start', { lease_s: Number(lease) }, 'Pump start confirmed');
  };

  const stopPump = async () => {
    await sendCommand('pump.stop', {}, 'Pump stopped');
  };

  const emergencyStop = async () => {
    await sendCommand('emergency_stop', {}, 'Emergency stop active');
  };

  const resetEmergency = async () => {
    await sendCommand('reset_emergency_stop', {}, 'Emergency stop cleared');
  };

  const resumeAuto = async () => {
    await sendCommand('resume_auto', {}, 'Automatic irrigation resumed');
  };

  const resetFaults = async () => {
    await sendCommand('reset_faults', {}, 'Runtime fault reset');
  };

  const applyRecommended = () => {
    setAutoForm({
      ...autoForm,
      soil_threshold_pct: 35,
      hysteresis_pct: 5,
      max_runtime_s: 600,
      min_off_s: 30,
      manual_watchdog_s: 5,
    });
  };

  const formThreshold = Number(autoForm.soil_threshold_pct) || 0;
  const formHysteresis = Number(autoForm.hysteresis_pct) || 0;
  const formStartPoint = Math.max(0, formThreshold - formHysteresis);

  const saveAuto = async () => {
    if (formThreshold - formHysteresis < 5) {
      pushToast({
        tone: 'error',
        title: 'Check the automatic rules',
        message: 'The start point (stop threshold − hysteresis) must be at least 5%. Reduce the hysteresis or raise the stop threshold.',
      });
      return;
    }
    setSavingAuto(true);
    try {
      const payload = {
        soil_threshold_pct: Number(autoForm.soil_threshold_pct),
        hysteresis_pct: Number(autoForm.hysteresis_pct),
        max_runtime_s: Math.round(Number(autoForm.max_runtime_s)),
        min_off_s: Math.round(Number(autoForm.min_off_s)),
        manual_watchdog_s: Math.round(Number(autoForm.manual_watchdog_s)),
      };
      const result = await run('/api/config/auto', { method: 'PUT', body: payload });
      if (result.ok) {
        const synced = result.data?.synced !== false;
        pushToast({
          tone: synced ? 'success' : 'warning',
          title: 'Automatic rules saved',
          message: result.data?.message || 'Automatic irrigation settings saved.',
        });
      }
    } finally {
      setSavingAuto(false);
    }
  };

  const leaseRemaining = pump?.lease_remaining_ms != null ? Math.ceil(pump.lease_remaining_ms / 1000) : null;
  const canStart = connected && mode === 'manual' && !estop && !busy;
  const startLabel = pump?.on && mode === 'manual' ? 'Extend manual lease' : 'Start pump';

  const autoNumber = (key, label, min, max, step = 1, hint = '', suffix = '') => (
    <Field label={label} hint={hint} htmlFor={`auto-${key}`}>
      <div className="relative">
        <input
          id={`auto-${key}`}
          type="number"
          min={min}
          max={max}
          step={step}
          value={autoForm[key]}
          onChange={(event) => setAutoForm((previous) => ({ ...previous, [key]: event.target.value }))}
          className="input pr-12"
        />
        {suffix ? <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-muted">{suffix}</span> : null}
      </div>
    </Field>
  );

  return (
    <div>
      <PageIntro
        eyebrow="Irrigation control"
        title="Run the pump safely, locally, or by hand"
        description="Commands are sent over the active USB, BLE, or simulation link and must be acknowledged by the device. Critical limits stay enforced on the ESP32 even if this window closes."
        actions={(
          <>
            <Link to="/connectivity" className="btn btn-secondary">
              <RadioTower size={15} aria-hidden="true" />
              {connected ? 'Connection settings' : 'Connect a device'}
            </Link>
            <Badge tone={connected ? (connection.simulated ? 'simulation' : 'success') : 'neutral'} icon={Power}>
              {connected ? (connection.simulated ? 'Simulated ESP32' : 'Device online') : 'Offline'}
            </Badge>
          </>
        )}
      />

      {!connected ? (
        <div className="mb-6">
          <InlineAlert tone="warning" title="Controls are disabled without a live connection">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>Connect the ESP32 over USB or Bluetooth, or start simulation mode. If the link drops during a manual run, the ESP32 watchdog stops the pump automatically.</span>
              <Link to="/connectivity" className="btn btn-secondary btn-sm">Open connectivity</Link>
            </div>
          </InlineAlert>
        </div>
      ) : null}

      {!connected && device ? (
        <div className="mb-6">
          <InlineAlert tone="info" title="Last known pump state">
            {pump?.on ? 'The pump was ON in the last received telemetry. ' : 'The pump was OFF in the last received telemetry. '}
            {reasonLabel(pump?.reason)}. Reconnect to confirm the current state.
          </InlineAlert>
        </div>
      ) : null}

      {/* Operating mode */}
      <Card
        title="Operating mode"
        subtitle="The mode is stored on the ESP32 and drives its local irrigation engine"
        icon={Settings2}
        action={estop ? <Badge tone="danger">Emergency stop active</Badge> : <Badge tone="neutral">{MODE_LABELS[mode] || 'Unknown'}</Badge>}
      >
        <div className="grid gap-3 md:grid-cols-3">
          {['auto', 'manual', 'scheduled'].map((key) => {
            const meta = MODE_META[key];
            const Icon = meta.icon;
            const active = mode === key;
            const disabled = !connected || estop || Boolean(busy);
            return (
              <button
                key={key}
                type="button"
                onClick={() => selectMode(key)}
                disabled={disabled}
                aria-pressed={active}
                className={`group relative overflow-hidden rounded-2xl border p-4 text-left transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 disabled:cursor-not-allowed disabled:opacity-55 ${
                  active
                    ? `${meta.tile} shadow-soft`
                    : 'border-line bg-panel-2 text-ink hover:border-brand-400/40 hover:bg-panel'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`inline-flex h-10 w-10 items-center justify-center rounded-xl ${active ? 'bg-current/10' : 'bg-panel text-muted group-hover:text-ink'}`}>
                    <Icon size={19} aria-hidden="true" />
                  </span>
                  {active ? <Badge tone={meta.tone}>Active</Badge> : <span className="text-[11px] font-semibold text-muted group-hover:text-ink">{connected ? 'Switch' : 'Offline'}</span>}
                </div>
                <p className="mt-3 font-display text-base font-semibold tracking-tight">{MODE_LABELS[key]}</p>
                <p className="mt-1.5 text-xs leading-relaxed text-muted">{MODE_DESCRIPTIONS[key]}</p>
              </button>
            );
          })}
        </div>
        {estop ? (
          <p className="mt-4 flex items-start gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-rose-700 dark:text-rose-300">
            <ShieldAlert size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            Mode changes are blocked while the emergency stop is latched. Clear it below after the hazard is removed.
          </p>
        ) : null}
      </Card>

      {/* Emergency stop strip */}
      <section className={`card card-pad mt-5 border ${estop ? 'border-rose-500/45 bg-gradient-to-r from-rose-500/15 via-panel to-panel' : 'border-rose-500/20'}`}>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3.5">
            <span className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${estop ? 'bg-rose-500 text-white shadow-lg shadow-rose-950/25' : 'bg-rose-500/12 text-rose-600 dark:text-rose-300'}`}>
              <Siren size={22} aria-hidden="true" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="section-title">{estop ? 'Emergency stop is ACTIVE' : 'Emergency stop'}</h2>
                {estop ? <Badge tone="danger">Pump latched OFF</Badge> : null}
              </div>
              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted sm:text-[13px]">
                {estop
                  ? 'The pump is forced OFF and the latch is saved in ESP32 memory. It survives reconnects, app restarts, and ESP32 resets. Clear it only after the hazard is removed.'
                  : 'Immediately forces the pump OFF on the device and latches it OFF until you explicitly reset it. Use it for leaks, dry-run risk, or any unsafe condition.'}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            {estop ? (
              <button type="button" onClick={resetEmergency} disabled={!connected || Boolean(busy)} className="btn btn-secondary">
                <RotateCcw size={15} aria-hidden="true" />
                {busy === 'reset_emergency_stop' ? 'Clearing…' : 'Reset emergency stop'}
              </button>
            ) : (
              <button
                type="button"
                onClick={emergencyStop}
                disabled={!connected || Boolean(busy)}
                className="btn btn-danger min-w-[200px]"
                title={!connected ? 'Connect a device to send the emergency stop' : 'Force the pump off and latch emergency stop'}
              >
                <Siren size={16} aria-hidden="true" />
                {busy === 'emergency_stop' ? 'Sending…' : 'Emergency stop'}
              </button>
            )}
          </div>
        </div>

        {(safety.auto_paused || safety.runtime_latched || safety.runtime_limit_reached) && !estop ? (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
            {safety.auto_paused ? (
              <button type="button" onClick={resumeAuto} disabled={!connected || Boolean(busy)} className="btn btn-secondary btn-sm">
                <Play size={14} aria-hidden="true" /> Resume automatic irrigation
              </button>
            ) : null}
            {safety.runtime_latched || safety.runtime_limit_reached ? (
              <button type="button" onClick={resetFaults} disabled={!connected || Boolean(busy)} className="btn btn-outline-danger btn-sm">
                <RotateCcw size={14} aria-hidden="true" /> Reset runtime fault
              </button>
            ) : null}
            <p className="text-xs text-muted">
              {safety.auto_paused ? 'Automatic mode is paused by the operator. ' : ''}
              {safety.runtime_latched || safety.runtime_limit_reached ? `The ${safety.max_runtime_s ?? maxRuntime}s runtime limit was reached; the pump stays off until reset.` : ''}
            </p>
          </div>
        ) : null}
      </section>

      <div className="mt-5 grid gap-5 xl:grid-cols-12">
        <div className="space-y-5 xl:col-span-7">
          {/* Manual pump control */}
          <Card
            title="Manual pump control"
            subtitle="Lease-based run: the pump stops when the lease expires or the heartbeat watchdog times out"
            icon={Power}
            tone={pump?.on ? 'brand' : 'neutral'}
            action={(
              <Badge tone={!connected || !device ? 'neutral' : pump?.on ? 'brand' : 'neutral'}>
                {!connected || !device ? 'No live data' : pump?.on ? 'PUMP RUNNING' : 'PUMP OFF'}
              </Badge>
            )}
          >
            <div className={`flex flex-col gap-4 rounded-2xl border p-4 sm:flex-row sm:items-center sm:justify-between ${
              pump?.on ? 'border-brand-400/35 bg-gradient-to-r from-brand-500/12 to-transparent' : 'border-line bg-panel-2'
            }`}>
              <div className="flex items-center gap-3.5">
                <span className={`relative flex h-12 w-12 items-center justify-center rounded-2xl ${pump?.on ? 'bg-brand-500 text-slate-950' : 'bg-panel text-muted'}`}>
                  {pump?.on ? <span className="absolute inset-0 animate-ripple rounded-2xl bg-brand-400/40" aria-hidden="true" /> : null}
                  <Power size={22} className="relative" aria-hidden="true" />
                </span>
                <div>
                  <p className="eyebrow">Pump status</p>
                  <p className={`mt-0.5 font-display text-xl font-semibold ${pump?.on ? 'text-emerald-700 dark:text-emerald-300' : 'text-ink'}`}>
                    {!connected || !device ? 'Offline' : pump?.on ? 'RUNNING' : 'OFF'}
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted">
                    {device ? reasonLabel(pump?.reason) : 'Connect a device to read the pump state.'}
                  </p>
                </div>
              </div>
              <div className="sm:text-right">
                <p className="eyebrow">Cycle runtime</p>
                <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-ink">
                  {pump?.on ? formatDuration(Math.floor((pump.runtime_ms || 0) / 1000)) : '0s'}
                </p>
                {pump?.on && leaseRemaining != null ? (
                  <p className="mt-1 text-xs font-semibold text-brand-600 dark:text-brand-300">Lease remaining: {leaseRemaining}s</p>
                ) : null}
              </div>
            </div>

            {!connected || !device ? (
              <p className="mt-4 text-xs text-muted">Manual controls unlock when a device or simulator is connected.</p>
            ) : estop ? (
              <p className="mt-4 flex items-start gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-rose-700 dark:text-rose-300">
                <ShieldAlert size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                Manual start is blocked while the emergency stop is active. Clear the emergency stop first.
              </p>
            ) : mode !== 'manual' ? (
              <p className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-panel-2 px-3.5 py-2.5 text-xs leading-relaxed text-muted">
                <span>Switch the operating mode to <strong className="font-semibold text-ink">Manual</strong> to start the pump by hand.</span>
                <button type="button" onClick={() => selectMode('manual')} disabled={Boolean(busy) || estop} className="btn btn-secondary btn-sm">Switch to Manual</button>
              </p>
            ) : (
              <>
                <div className="mt-5">
                  <span className="label">Lease duration</span>
                  <div className="flex flex-wrap gap-2">
                    {allowedPresets.map((value) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setLease(value)}
                        aria-pressed={Number(lease) === value}
                        disabled={Boolean(busy) || pump?.on}
                        className={`rounded-xl border px-3 py-2 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-55 ${
                          Number(lease) === value
                            ? 'border-brand-400/60 bg-brand-500/15 text-brand-700 dark:text-brand-200'
                            : 'border-line bg-panel-2 text-muted hover:border-brand-400/40 hover:text-ink'
                        }`}
                      >
                        {formatShortDuration(value)}
                      </button>
                    ))}
                  </div>
                  <div className="mt-3 flex flex-wrap items-end gap-3">
                    <Field label="Custom lease (seconds)" hint={`Minimum 5s · maximum equals the ${maxRuntime}s safety runtime.`} htmlFor="lease-sec">
                      <input
                        id="lease-sec"
                        type="number"
                        min={5}
                        max={maxRuntime}
                        step={5}
                        value={lease}
                        disabled={Boolean(busy) || pump?.on}
                        onChange={(event) => setLease(event.target.value === '' ? '' : Number(event.target.value))}
                        className="input w-40"
                      />
                    </Field>
                    <div className="flex flex-1 flex-wrap gap-2 pb-0.5">
                      <button
                        type="button"
                        className="btn btn-primary flex-1 sm:flex-none"
                        disabled={!canStart || lease === '' || Number(lease) < 5 || Number(lease) > maxRuntime}
                        onClick={() => setConfirmStart(true)}
                      >
                        <Play size={15} aria-hidden="true" />
                        {pump?.on ? 'Extend lease' : 'Start pump'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline-danger flex-1 sm:flex-none"
                        disabled={!connected || Boolean(busy) || !pump?.on}
                        onClick={stopPump}
                      >
                        <Square size={14} aria-hidden="true" />
                        {busy === 'pump.stop' ? 'Stopping…' : mode === 'auto' ? 'Stop pump & pause auto' : mode === 'scheduled' ? 'Stop scheduled run' : 'Stop pump'}
                      </button>
                    </div>
                  </div>
                  {pump?.on && mode === 'manual' ? (
                    <p className="mt-3 text-xs text-muted">The pump is already running. Select a new lease and extend it, or stop the pump now.</p>
                  ) : null}
                  {lease !== '' && (Number(lease) < 5 || Number(lease) > maxRuntime) ? (
                    <p className="mt-2 text-xs font-medium text-rose-600 dark:text-rose-300">Lease must be between 5 and {maxRuntime} seconds.</p>
                  ) : null}
                </div>
              </>
            )}

            <div className="mt-5 grid gap-2.5 border-t border-line pt-4 text-xs text-muted sm:grid-cols-2">
              <p className="flex items-start gap-2">
                <ShieldCheck size={14} className="mt-0.5 shrink-0 text-brand-500/80" aria-hidden="true" />
                The app sends a heartbeat every {state.settings?.heartbeat_interval_s ? `${Math.round(Number(state.settings.heartbeat_interval_s) * 10) / 10}s` : '2s'}. In Manual mode the ESP32 stops the pump after {watchdog}s without contact.
              </p>
              <p className="flex items-start gap-2">
                <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-500/90" aria-hidden="true" />
                Manual runs never bypass safety: low water, invalid float switch, runtime limit, or emergency stop all turn the pump off immediately.
              </p>
            </div>
          </Card>

          {/* Automatic rules */}
          <Card
            title="Automatic irrigation rules"
            subtitle="Saved in the app and synced to the ESP32; the device runs these rules locally using calibrated soil moisture"
            icon={Timer}
            tone="success"
            action={(
              <button type="button" onClick={applyRecommended} className="btn btn-ghost btn-sm" disabled={savingAuto}>
                Load defaults
              </button>
            )}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              {autoNumber('soil_threshold_pct', 'Stop automatic watering at', 5, 95, 1, 'Calibrated soil moisture percentage at or above which automatic irrigation stops.', '%')}
              {autoNumber('hysteresis_pct', 'Start offset (hysteresis)', 1, 30, 1, 'Automatic irrigation starts at or below (stop threshold − offset). The difference prevents rapid on/off cycling.', '%')}
              {autoNumber('max_runtime_s', 'Maximum pump runtime', 5, 3600, 5, 'Hard cap for manual, automatic, and scheduled runs.', 's')}
              {autoNumber('min_off_s', 'Minimum pump off time', 0, 3600, 5, 'Cool-down between automatic cycles.', 's')}
              {autoNumber('manual_watchdog_s', 'Manual watchdog', 3, 60, 1, 'Manual runs stop if no host command arrives for this long.', 's')}
            </div>
            <div className="mt-4 flex flex-col gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs leading-relaxed text-muted">
                Starts at or below <strong className="font-semibold text-ink">{formStartPoint}%</strong> and stops at <strong className="font-semibold text-ink">{formThreshold}%</strong>, at most <strong className="font-semibold text-ink">{autoForm.max_runtime_s}s</strong> per run.
                {formThreshold - formHysteresis < 5 ? <span className="font-semibold text-rose-600 dark:text-rose-300"> The start point must be at least 5%.</span> : null}
                {config?.auto?.soil_threshold_pct !== Number(autoForm.soil_threshold_pct) || config?.auto?.hysteresis_pct !== Number(autoForm.hysteresis_pct) || config?.auto?.max_runtime_s !== Number(autoForm.max_runtime_s) || config?.auto?.min_off_s !== Number(autoForm.min_off_s) || config?.auto?.manual_watchdog_s !== Number(autoForm.manual_watchdog_s) ? ' Unsaved changes.' : ''}
              </p>
              <button type="button" onClick={saveAuto} disabled={savingAuto} className="btn btn-primary shrink-0">
                <Save size={15} aria-hidden="true" />
                {savingAuto ? 'Saving…' : 'Save & sync rules'}
              </button>
            </div>
            {state.sync?.pending?.includes('auto_config') || state.sync?.pending?.includes('schedules') ? (
              <p className="mt-3 text-xs text-amber-600 dark:text-amber-300">
                Device sync pending: {state.sync.pending.join(', ')}. Changes are saved locally and sent on the next connection.
              </p>
            ) : null}
          </Card>

          {/* Acknowledgement log */}
          <Card
            title="Command confirmations"
            subtitle="Recent commands and the acknowledgement returned by the device"
            icon={CheckCircle2}
            tone="info"
          >
            {log.length ? (
              <ul className="space-y-2">
                {log.map((entry) => (
                  <li key={entry.id} className="surface-inset flex items-start gap-3 px-3.5 py-3">
                    <span className={`mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${entry.ok ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-300' : 'bg-rose-500/12 text-rose-600 dark:text-rose-300'}`}>
                      {entry.ok ? <CheckCircle2 size={15} aria-hidden="true" /> : <XCircle size={15} aria-hidden="true" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-mono text-xs font-semibold text-ink">{entry.cmd}</p>
                        <span className="text-[11px] text-muted">{formatTime(entry.at)}</span>
                      </div>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted">{entry.ok ? 'Confirmed: ' : 'Rejected: '}{entry.message}</p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm leading-relaxed text-muted">
                No commands sent in this session yet. When you start, stop, switch modes, or latch the emergency stop, the device acknowledgement is listed here.
              </p>
            )}
          </Card>
        </div>

        {/* Safety + device summary */}
        <div className="space-y-5 xl:col-span-5">
          <Card
            title="Live safety interlocks"
            subtitle="Evaluated by the ESP32 safety state machine on every loop"
            icon={ShieldCheck}
            tone={estop || safety.low_water || safety.invalid_sensor || safety.runtime_latched ? 'danger' : 'success'}
            action={<Badge tone={!connected || !device ? 'neutral' : 'success'}>{!connected || !device ? 'Offline' : 'Updating live'}</Badge>}
          >
            <SafetyPanel />
          </Card>

          <Card title="Device snapshot" subtitle="Current state reported in the last telemetry frame" icon={Settings2} tone="neutral">
            <dl className="space-y-3 text-sm">
              {[
                ['Mode', MODE_LABELS[device?.mode] || '--'],
                ['Pump reason', device ? reasonLabel(pump?.reason) : '--'],
                ['Time synchronized', device ? (device.time_synced ? 'Yes' : 'No — schedules need a time sync') : '--'],
                ['Low water', device ? (safety.low_water ? 'Yes' : 'No') : '--'],
                ['Rain detected', device ? (safety.rain_detected ? 'Yes' : 'No') : '--'],
                ['Automatic paused', device ? (safety.auto_paused ? 'Yes' : 'No') : '--'],
                ['Runtime latched', device ? (safety.runtime_latched || safety.runtime_limit_reached ? 'Yes' : 'No') : '--'],
                ['Invalid sensor', device ? (safety.invalid_sensor ? 'Yes' : 'No') : '--'],
              ].map(([label, value]) => (
                <div key={label} className="flex items-start justify-between gap-4 border-b border-line/70 pb-2.5 last:border-b-0 last:pb-0">
                  <dt className="text-muted">{label}</dt>
                  <dd className="text-right font-semibold text-ink">{value}</dd>
                </div>
              ))}
            </dl>
          </Card>
        </div>
      </div>

      <Modal
        open={confirmStart}
        onClose={() => setConfirmStart(false)}
        title={pump?.on && mode === 'manual' ? 'Extend the manual pump run?' : 'Start the pump manually?'}
        subtitle="The ESP32 must acknowledge this command before the pump starts."
        footer={(
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirmStart(false)}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={startPump} disabled={!canStart}>
              <Play size={15} aria-hidden="true" />
              {startLabel} for {lease === '' ? '--' : formatShortDuration(Number(lease))}
            </button>
          </>
        )}
      >
        <div className="space-y-3 text-sm leading-relaxed text-muted">
          <p>
            The pump will run in <strong className="font-semibold text-ink">Manual mode</strong> for up to <strong className="font-semibold text-ink">{lease === '' ? '--' : lease} seconds</strong>. The lease counts down on the ESP32.
          </p>
          <ul className="surface-inset space-y-2 p-4 text-xs">
            <li className="flex items-start gap-2"><CheckCircle2 size={14} className="mt-0.5 shrink-0 text-brand-500" aria-hidden="true" /> The app sends heartbeats to keep the run alive; link loss stops the pump within {watchdog}s.</li>
            <li className="flex items-start gap-2"><CheckCircle2 size={14} className="mt-0.5 shrink-0 text-brand-500" aria-hidden="true" /> Maximum safety runtime is {maxRuntime}s and cannot be exceeded.</li>
            <li className="flex items-start gap-2"><CheckCircle2 size={14} className="mt-0.5 shrink-0 text-brand-500" aria-hidden="true" /> Low water, an invalid float switch, or an emergency stop stops the pump immediately.</li>
          </ul>
          {config?.sensors?.flow?.enabled && config?.sensors?.flow?.pulses_per_litre <= 0 ? (
            <p className="text-xs text-amber-600 dark:text-amber-300">Flow sensor is enabled but pulses per litre is 0; flow readings will show an error until you set it.</p>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}
