import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  CalendarClock,
  CalendarOff,
  CloudRain,
  Cpu,
  Droplet,
  Droplets,
  FlaskConical,
  Gauge,
  History,
  Power,
  RadioTower,
  RefreshCw,
  ShieldCheck,
  Thermometer,
  Timer,
  Waves,
  Wind,
} from 'lucide-react';
import { api } from '../services/api.js';
import { useApp } from '../hooks/useApp.jsx';
import { useLiveHistory } from '../hooks/useLiveHistory.js';
import { formatDuration, formatNumber, formatShortDuration, formatShortTime, formatTime, MODE_LABELS, nextRunForSchedule, reasonLabel, SOURCE_LABELS, sourceOf, timeAgo, triggerLabel } from '../services/format.js';
import { Badge, Card, EmptyState, InlineAlert, PageIntro } from '../components/Ui.jsx';
import { connectionPillModel } from '../components/ConnectionPill.jsx';
import StatCard from '../dashboard/StatCard.jsx';
import SoilGauge from '../dashboard/SoilGauge.jsx';
import SafetyPanel from '../dashboard/SafetyPanel.jsx';
import LineChart from '../charts/LineChart.jsx';
import FarmScene from '../components/FarmScene.jsx';
import { CHART_COLORS } from '../charts/ChartSetup.js';

const MODE_TONES = { auto: 'success', manual: 'warning', scheduled: 'info' };

function ModeBadge({ mode }) {
  return <Badge tone={MODE_TONES[mode] || 'neutral'}>{MODE_LABELS[mode] || mode || 'Unknown'}</Badge>;
}

export default function Dashboard() {
  const { state, refresh } = useApp();
  const connection = state.connection || {};
  const device = state.device;
  const connected = Boolean(connection.connected);
  const activeSource = state.live_source || state.telemetry_source || 'hardware';
  const readings = device?.readings;
  const pump = device?.pump;
  const soil = readings?.soil;
  const rain = readings?.rain;
  const water = readings?.water_ok;
  const flow = readings?.flow;
  const config = state.config;
  const threshold = config?.auto?.soil_threshold_pct ?? 35;
  const hysteresis = config?.auto?.hysteresis_pct ?? 5;
  const startPoint = Math.max(0, threshold - hysteresis);
  const calibrated = Boolean(config?.calibration?.soil?.calibrated);
  const history = useLiveHistory(state, 60);
  const [trendMetric, setTrendMetric] = useState('soil');
  const [overview, setOverview] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [clock, setClock] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const data = await api(`/api/analytics/overview?source=${activeSource}`);
        if (active) setOverview(data);
      } catch {
        // Historical summary is supplementary; live state still works.
      }
    };
    load();
    const timer = window.setInterval(load, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [activeSource, connection.session_id]);

  const manualRefresh = async () => {
    setRefreshing(true);
    try {
      await refresh();
    } catch {
      // provider shows connection banner
    } finally {
      setRefreshing(false);
    }
  };

  const pill = connectionPillModel(connection);
  const stale = Boolean(state.telemetry_stale) || !connected;
  const lastTelemetryAt = state.telemetry_at || null;
  const flowEnabled = Boolean(flow?.enabled);
  const flowInstalled = flowEnabled && flow?.ok;
  const anyFlowData = Boolean(overview?.flow_data_available);
  const sourceLabel = SOURCE_LABELS[activeSource] || 'Hardware';
  const telemetrySource = state.live_source || state.telemetry_source || null;
  const displaySource = SOURCE_LABELS[telemetrySource || activeSource] || sourceLabel;

  const activeSchedules = (state.schedules || []).filter((item) => item.enabled);
  const nextRun = useMemo(() => {
    const candidates = activeSchedules
      .map((schedule) => ({ schedule, at: nextRunForSchedule(schedule) }))
      .filter((item) => item.at)
      .sort((a, b) => a.at - b.at);
    return candidates[0] || null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.schedules, clock]);

  const trendConfig = {
    soil: { key: 'soil', label: 'Soil moisture', unit: '%', color: CHART_COLORS.soil, yMin: 0, yMax: 100, digits: 1 },
    temperature: { key: 'temperature', label: 'Temperature', unit: '°C', color: CHART_COLORS.temperature, digits: 1 },
    humidity: { key: 'humidity', label: 'Humidity', unit: '%RH', color: CHART_COLORS.humidity, yMin: 0, yMax: 100, digits: 0 },
  }[trendMetric] || { key: 'soil', label: 'Soil moisture', unit: '%', color: CHART_COLORS.soil, yMin: 0, yMax: 100, digits: 1 };

  const trendLabels = history.map((sample) => formatShortTime(sample.t));
  const trendDatasets = [{
    label: trendConfig.label,
    data: history.map((sample) => sample[trendConfig.key]),
    borderColor: trendConfig.color.line,
    backgroundColor: trendConfig.color.fill,
    fill: true,
  }];

  const greeting = (() => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 18) return 'Good afternoon';
    return 'Good evening';
  })();

  const statusSummary = (() => {
    if (!connected || !device) return 'No device is connected. Connect your ESP32 or start simulation mode.';
    if (state.live_source === 'simulation') return 'Simulated device online. Readings here are clearly marked and stored as simulation data.';
    if (!soil?.ok) return 'Device connected, but soil moisture needs attention before automatic irrigation can run.';
    if (pump?.on) return 'Irrigation is running. Pump safety is enforced locally on the ESP32.';
    return 'The controller is online and watching soil moisture, rain, and tank level.';
  })();

  return (
    <div>
      <PageIntro
        eyebrow="Overview"
        title={`${greeting} — here is your irrigation status`}
        description={statusSummary}
        actions={(
          <>
            <button type="button" onClick={manualRefresh} className="btn btn-secondary" disabled={refreshing}>
              <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} aria-hidden="true" />
              Refresh
            </button>
            <Link to="/control" className="btn btn-primary">
              <Power size={15} aria-hidden="true" />
              Irrigation control
            </Link>
          </>
        )}
      />

      {!connected ? (
        <div className="mb-6">
          <InlineAlert tone="info" title="No device is connected">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>
                {state.link_lost
                  ? 'The link was lost. The ESP32 keeps local pump safety and automatic/scheduled rules while disconnected.'
                  : 'Connect the ESP32 over USB or Bluetooth, or start simulation mode to explore the app without hardware.'}
              </span>
              <Link to="/connectivity" className="btn btn-secondary btn-sm">
                <RadioTower size={14} aria-hidden="true" /> Open connectivity
              </Link>
            </div>
          </InlineAlert>
        </div>
      ) : null}

      {!connected && device && lastTelemetryAt ? (
        <div className="mb-6">
          <InlineAlert tone="warning" title="Showing the last received snapshot">
            Last telemetry: {formatTime(lastTelemetryAt)} ({timeAgo(lastTelemetryAt)}) from {displaySource}. Live controls are disabled until a device connects.
          </InlineAlert>
        </div>
      ) : null}

      {connected && config && !calibrated && readings?.soil?.enabled ? (
        <div className="mb-6">
          <InlineAlert tone="warning" title="Soil moisture is not calibrated yet">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>Automatic irrigation stays blocked until dry-soil and wet-soil reference readings are recorded. Raw ADC readings are shown until then.</span>
              <Link to="/calibration" className="btn btn-secondary btn-sm">Open calibration wizard</Link>
            </div>
          </InlineAlert>
        </div>
      ) : null}

      {/* Hero row */}
      <div className="grid gap-5 xl:grid-cols-12">
        <Card
          className="xl:col-span-4"
          title="Soil moisture"
          subtitle={calibrated ? `Calibrated device · starts at or below ${startPoint}% · stops at ${threshold}%` : 'Live soil reading from the device'}
          icon={Droplet}
          tone={soil?.ok && soil.pct <= startPoint ? 'warning' : 'success'}
          action={<ModeBadge mode={device?.mode} />}
        >
          <div className="flex flex-col items-center py-1">
            <SoilGauge
              pct={soil?.pct}
              startAt={startPoint}
              stopAt={threshold}
              valid={Boolean(soil?.ok)}
              calibrated={calibrated}
              enabled={soil ? soil.enabled : true}
            />
          </div>
          <div className="mt-5 grid grid-cols-2 gap-3 border-t border-line pt-4 text-center">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">Raw ADC</p>
              <p className="mt-1 font-mono text-sm font-semibold text-ink">{soil?.raw ?? (soil?.enabled ? '--' : 'n/a')}</p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">GPIO</p>
              <p className="mt-1 font-mono text-sm font-semibold text-ink">{soil?.gpio ?? config?.sensors?.soil?.gpio ?? '--'}</p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">Starts at or below</p>
              <p className="mt-1 font-mono text-sm font-semibold text-ink">{startPoint}%</p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">Stops at or above</p>
              <p className="mt-1 font-mono text-sm font-semibold text-ink">{threshold}%</p>
            </div>
          </div>
          {soil?.enabled && !soil?.ok && soil?.error ? (
            <p className="mt-3 text-center text-xs font-medium text-amber-600 dark:text-amber-300">
              Sensor issue: {soil.error.replace(/_/g, ' ')}
            </p>
          ) : null}
        </Card>

        <Card
          className="xl:col-span-5"
          title="Pump & irrigation mode"
          subtitle="Local rules on the ESP32 enforce every start and stop"
          icon={Power}
          tone={pump?.on ? 'brand' : device?.estop ? 'danger' : 'neutral'}
          action={<ModeBadge mode={device?.mode} />}
        >
          <div className={`relative overflow-hidden rounded-2xl border p-4 sm:p-5 ${
            pump?.on
              ? 'border-brand-400/35 bg-gradient-to-br from-brand-500/15 via-brand-500/5 to-transparent'
              : device?.estop
                ? 'border-rose-500/30 bg-rose-500/[0.07]'
                : 'border-line bg-panel-2'
          }`}>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <span className={`relative flex h-14 w-14 items-center justify-center rounded-2xl ${
                  pump?.on ? 'bg-brand-500 text-slate-950 shadow-glow' : device?.estop ? 'bg-rose-500/15 text-rose-500' : 'bg-panel text-muted'
                }`}>
                  {pump?.on ? <span className="absolute inset-0 animate-ripple rounded-2xl bg-brand-400/40" aria-hidden="true" /> : null}
                  <Power size={25} strokeWidth={2.2} className="relative" aria-hidden="true" />
                </span>
                <div>
                  <p className="eyebrow">Pump status</p>
                  <p className={`mt-1 font-display text-2xl font-semibold tracking-tight ${
                    pump?.on ? 'text-emerald-700 dark:text-emerald-300' : device?.estop ? 'text-rose-600 dark:text-rose-300' : 'text-ink'
                  }`}>
                    {!connected || !device ? 'Offline' : pump?.on ? 'RUNNING' : device.estop ? 'BLOCKED' : 'OFF'}
                  </p>
                </div>
              </div>
              <div className="text-right">
                <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">Runtime in this cycle</p>
                <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-ink">
                  {pump?.on ? formatDuration(Math.floor((pump.runtime_ms || 0) / 1000)) : '0s'}
                </p>
              </div>
            </div>
            <p className="mt-4 flex items-start gap-2 text-[13px] leading-relaxed text-muted">
              <ShieldCheck size={15} className="mt-0.5 shrink-0 text-brand-500/80" aria-hidden="true" />
              <span>
                {device ? reasonLabel(pump?.reason) : 'Connect a device to see why the pump is off.'}
                {pump?.on && pump?.lease_remaining_ms != null ? ` Remaining manual lease: ${Math.ceil(pump.lease_remaining_ms / 1000)}s.` : ''}
              </span>
            </p>
          </div>

          <div className="mt-4 grid grid-cols-3 gap-2.5">
            <div className="surface-inset p-3">
              <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-muted">Mode</p>
              <p className="mt-1 text-sm font-semibold text-ink">{MODE_LABELS[device?.mode] || '--'}</p>
            </div>
            <div className="surface-inset p-3">
              <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-muted">Max runtime</p>
              <p className="mt-1 text-sm font-semibold text-ink">{formatShortDuration(config?.auto?.max_runtime_s ?? 600)}</p>
            </div>
            <div className="surface-inset p-3">
              <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-muted">Safety state</p>
              <p className={`mt-1 text-sm font-semibold ${
                device?.estop || device?.safety?.invalid_sensor || device?.safety?.runtime_latched
                  ? 'text-rose-600 dark:text-rose-300'
                  : device?.safety?.rain_detected || device?.safety?.low_water || device?.safety?.auto_paused
                    ? 'text-amber-600 dark:text-amber-300'
                    : 'text-emerald-600 dark:text-emerald-300'
              }`}>
                {!device ? '--' : device.estop || device.safety?.runtime_latched ? 'Fault latched' : device.safety?.low_water ? 'Water low' : device.safety?.rain_detected ? 'Rain hold' : device.safety?.auto_paused ? 'Paused' : 'Clear'}
              </p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <Link to="/control" className="btn btn-secondary btn-sm flex-1">
              Manual & safety controls <ArrowUpRight size={13} aria-hidden="true" />
            </Link>
            <Link to="/schedule" className="btn btn-secondary btn-sm flex-1">
              Schedules <ArrowUpRight size={13} aria-hidden="true" />
            </Link>
          </div>
        </Card>

        <Card
          className="xl:col-span-3"
          title="Device link"
          subtitle="ESP32 connection and telemetry freshness"
          icon={Cpu}
          tone={connected ? (connection.simulated ? 'warning' : 'brand') : 'neutral'}
        >
          <div className="flex items-center justify-between gap-3">
            <span className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold ${
              connected
                ? connection.simulated
                  ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-line bg-panel-2 text-muted'
            }`}>
              <pill.Icon size={15} aria-hidden="true" />
              {pill.label}
            </span>
          </div>
          <dl className="mt-4 space-y-3">
            <div className="flex items-center justify-between gap-3 border-b border-line/70 pb-3">
              <dt className="text-xs text-muted">Data source</dt>
              <dd className="text-right text-xs font-semibold text-ink">
                {connected ? displaySource : device ? `${displaySource} (snapshot)` : 'None'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 border-b border-line/70 pb-3">
              <dt className="text-xs text-muted">Last telemetry</dt>
              <dd className={`text-right text-xs font-semibold ${stale ? 'text-amber-600 dark:text-amber-300' : 'text-ink'}`}>
                {lastTelemetryAt ? timeAgo(lastTelemetryAt) : 'No data yet'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 border-b border-line/70 pb-3">
              <dt className="text-xs text-muted">Device time</dt>
              <dd className={`text-right text-xs font-semibold ${device?.time_synced ? 'text-ink' : 'text-amber-600 dark:text-amber-300'}`}>
                {!device ? '--' : device.time_synced ? 'Synchronized' : 'Not synced'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-xs text-muted">Config version</dt>
              <dd className="text-right font-mono text-xs font-semibold text-ink">
                {device?.config_version != null ? `v${device.config_version}` : '--'} <span className="font-sans text-muted">/ app v{config?.version ?? '--'}</span>
              </dd>
            </div>
          </dl>
          {state.sync?.pending?.length ? (
            <p className="mt-4 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-700 dark:text-amber-300">
              Sync pending: {state.sync.pending.join(', ')}
            </p>
          ) : null}
          <Link to="/connectivity" className="btn btn-secondary btn-sm mt-4 w-full">
            <RadioTower size={14} aria-hidden="true" /> Manage connection
          </Link>
        </Card>
      </div>

      {/* Sensor stat cards */}
      <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          icon={Thermometer}
          label="Temperature"
          accent="amber"
          value={readings?.temperature_c?.ok ? formatNumber(readings.temperature_c.value, 1) : '--'}
          unit="°C"
          unavailable={!readings?.temperature_c?.ok}
          badge={readings?.temperature_c ? { label: readings.temperature_c.enabled ? (readings.temperature_c.ok ? 'Live' : 'Invalid') : 'Disabled', tone: readings.temperature_c.ok ? 'success' : readings.temperature_c.enabled ? 'danger' : 'neutral' } : { label: 'No data', tone: 'neutral' }}
          hint={readings?.temperature_c?.ok ? 'DHT22 air temperature near the canopy.' : 'No valid DHT22 reading.'}
        />
        <StatCard
          icon={Wind}
          label="Air humidity"
          accent="sky"
          value={readings?.humidity_pct?.ok ? formatNumber(readings.humidity_pct.value, 0) : '--'}
          unit="% RH"
          unavailable={!readings?.humidity_pct?.ok}
          badge={readings?.humidity_pct ? { label: readings.humidity_pct.enabled ? (readings.humidity_pct.ok ? 'Live' : 'Invalid') : 'Disabled', tone: readings.humidity_pct.ok ? 'success' : readings.humidity_pct.enabled ? 'danger' : 'neutral' } : { label: 'No data', tone: 'neutral' }}
          hint={readings?.humidity_pct?.ok ? 'Relative humidity reported by the DHT22.' : 'No valid DHT22 reading.'}
        />
        <StatCard
          icon={CloudRain}
          label="Rain detection"
          accent="cyan"
          value={!rain?.enabled ? 'Disabled' : rain?.ok ? (rain.value ? 'Rain' : 'Dry') : '--'}
          unavailable={!rain?.ok && rain?.enabled}
          mutedValue={!rain?.enabled}
          badge={rain ? { label: !rain.enabled ? 'Disabled' : rain.ok ? (rain.value ? 'Watering blocked' : 'Clear') : 'Invalid', tone: !rain.enabled ? 'warning' : rain.ok ? (rain.value ? 'warning' : 'success') : 'danger' } : { label: 'No data', tone: 'neutral' }}
          hint={rain?.enabled ? (rain.ok ? (rain.value ? 'Rain detected — automatic and scheduled runs are skipped.' : 'No rain detected by the digital sensor.') : 'Rain sensor reading is invalid — automatic and scheduled runs are blocked.') : 'Rain sensor is disabled — automatic and scheduled irrigation is blocked.'}
        />
        <StatCard
          icon={Waves}
          label="Water availability"
          accent={water?.enabled && water?.ok ? (water.value ? 'emerald' : 'rose') : 'slate'}
          value={!water?.enabled ? 'Disabled' : water?.ok ? (water.value ? 'Available' : 'LOW') : '--'}
          unavailable={!water?.ok && water?.enabled}
          mutedValue={!water?.enabled}
          badge={water ? { label: !water.enabled ? 'Inactive' : water.ok ? (water.value ? 'Tank OK' : 'Low water') : 'Invalid', tone: !water.enabled ? 'neutral' : !water.ok ? 'danger' : water.value ? 'success' : 'danger' } : { label: 'No data', tone: 'neutral' }}
          hint={water?.enabled ? (water.ok ? (water.value ? 'Float switch reports enough water in the tank.' : 'Low water level — pump start is blocked until refilled.') : (water.error ? `Sensor issue: ${water.error.replace(/_/g, ' ')}` : 'Float switch reading is invalid.')) : 'Float switch is disabled; pump starts are blocked.'}
        />
      </div>

      {flowEnabled ? (
        <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            icon={Gauge}
            label="Water flow"
            accent="violet"
            value={flow?.ok ? formatNumber(flow.value_lpm, 2) : '--'}
            unit="L/min"
            unavailable={!flow?.ok}
            badge={flow?.ok ? { label: pump?.on ? 'Flowing' : 'Idle', tone: pump?.on ? 'brand' : 'neutral' } : { label: 'Invalid', tone: 'danger' }}
            hint={flow?.ok ? `Total measured: ${formatNumber(flow.total_l, 2)} L` : 'Flow sensor enabled but not reporting a valid rate.'}
          />
        </div>
      ) : null}

      {/* Trend + safety */}
      <div className="mt-5 grid gap-5 xl:grid-cols-12">
        <Card
          className="xl:col-span-7"
          title="Live trend"
          subtitle={`In-session samples from ${displaySource.toLowerCase()} only · stored history lives in Analytics`}
          icon={Gauge}
          action={(
            <div className="inline-flex rounded-xl border border-line bg-panel-2 p-1" role="tablist" aria-label="Trend metric">
              {[
                { key: 'soil', label: 'Soil' },
                { key: 'temperature', label: 'Temp' },
                { key: 'humidity', label: 'Humidity' },
              ].map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={trendMetric === tab.key}
                  onClick={() => setTrendMetric(tab.key)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    trendMetric === tab.key ? 'bg-panel text-ink shadow-sm' : 'text-muted hover:text-ink'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
        >
          <LineChart
            labels={trendLabels}
            datasets={trendDatasets}
            unit={trendConfig.unit}
            yMin={trendConfig.yMin}
            yMax={trendConfig.yMax}
            digits={trendConfig.digits}
            height={300}
            ariaLabel={`Live ${trendConfig.label} chart`}
          />
          <p className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
            <span>{history.length ? `${history.length} live samples collected this session` : 'Samples appear here as telemetry arrives.'}</span>
            <span>Time labels use this computer&apos;s clock</span>
          </p>
        </Card>

        <Card
          className="xl:col-span-5"
          title="Safety interlocks"
          subtitle="What the ESP32 is enforcing right now"
          icon={ShieldCheck}
          tone={device?.estop || device?.safety?.low_water || device?.safety?.invalid_sensor ? 'danger' : 'success'}
          action={<Link to="/control" className="btn btn-ghost btn-sm">Details <ArrowUpRight size={13} aria-hidden="true" /></Link>}
        >
          <SafetyPanel compact />
          {!calibrated && readings?.soil?.enabled ? (
            <p className="mt-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
              Soil calibration is missing. Automatic mode cannot start the pump until the calibration wizard is completed.
            </p>
          ) : null}
        </Card>
      </div>

      {/* Sessions, totals, next schedule */}
      <div className="mt-5 grid gap-5 xl:grid-cols-12">
        <Card
          className="xl:col-span-5"
          title="Last irrigation session"
          subtitle={`Most recent completed or active run stored for ${sourceLabel.toLowerCase()}`}
          icon={History}
          action={<Link to="/analytics" className="btn btn-ghost btn-sm">All sessions <ArrowUpRight size={13} aria-hidden="true" /></Link>}
        >
          {overview?.last_session ? (
            <LastSession session={overview.last_session} />
          ) : (
            <EmptyState
              icon={CalendarOff}
              title="No irrigation sessions yet"
              message={`Sessions will appear here after the pump runs on ${sourceLabel.toLowerCase()}. Simulation sessions are stored separately from hardware sessions.`}
              action={<Link to="/control" className="btn btn-secondary btn-sm">Open irrigation control</Link>}
            />
          )}
        </Card>

        <Card
          className="xl:col-span-4"
          title="Usage totals"
          subtitle={`All-time stored totals for ${sourceLabel.toLowerCase()}`}
          icon={Timer}
        >
          <div className="grid grid-cols-3 gap-3">
            <div className="surface-inset p-3.5">
              <p className="eyebrow">Duration</p>
              <p className="mt-2 font-display text-lg font-semibold leading-tight text-ink">{overview ? formatDuration(overview.total_irrigation_s) : '--'}</p>
              <p className="mt-1 text-[11px] text-muted">pump on time</p>
            </div>
            <div className="surface-inset p-3.5">
              <p className="eyebrow">Sessions</p>
              <p className="mt-2 font-display text-lg font-semibold leading-tight text-ink">{overview ? overview.session_count : '--'}</p>
              <p className="mt-1 text-[11px] text-muted">stored runs</p>
            </div>
            <div className="surface-inset p-3.5">
              <p className="eyebrow">Water</p>
              <p className="mt-2 font-display text-lg font-semibold leading-tight text-ink">
                {overview?.total_water_l != null ? `${formatNumber(overview.total_water_l, 1)} L` : '--'}
              </p>
              <p className="mt-1 text-[11px] text-muted">{overview?.total_water_l != null ? 'measured by flow sensor' : anyFlowData ? 'no sessions with flow' : 'flow sensor not installed'}</p>
            </div>
          </div>
          {!flowInstalled && !anyFlowData ? (
            <p className="mt-4 flex items-start gap-2 text-xs leading-relaxed text-muted">
              <Droplets size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
              Water consumption analytics need the optional flow sensor enabled and calibrated. Total duration is tracked without it.
            </p>
          ) : null}
          <Link to="/analytics" className="btn btn-secondary btn-sm mt-4 w-full">
            Open analytics & CSV reports <ArrowUpRight size={13} aria-hidden="true" />
          </Link>
        </Card>

        <Card
          className="xl:col-span-3"
          title="Next scheduled run"
          subtitle="Executed locally by the ESP32 clock"
          icon={CalendarClock}
          tone="info"
          action={<Link to="/schedule" className="btn btn-ghost btn-sm">Edit <ArrowUpRight size={13} aria-hidden="true" /></Link>}
        >
          {nextRun ? (
            <div>
              <Badge tone="info">{nextRun.schedule.start_time} · {formatShortDuration(nextRun.schedule.duration_s)}</Badge>
              <p className="mt-3 font-display text-lg font-semibold leading-snug text-ink">{nextRun.schedule.name}</p>
              <p className="mt-1.5 text-xs leading-relaxed text-muted">
                Next run: {nextRun.at.toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}
              </p>
              {connected && !device?.time_synced ? (
                <p className="mt-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-700 dark:text-amber-300">
                  Device clock is not synchronized. Schedules need a time sync after every ESP32 reboot.
                </p>
              ) : null}
            </div>
          ) : (
            <EmptyState
              icon={CalendarClock}
              title="No enabled schedules"
              message="Create an irrigation schedule with days, start time, and duration."
              action={<Link to="/schedule" className="btn btn-secondary btn-sm">Create a schedule</Link>}
            />
          )}
        </Card>
      </div>

      <div className="mt-5">
        <FarmScene active={connected && Boolean(pump?.on)} connected={connected} />
      </div>
    </div>
  );
}

function LastSession({ session }) {
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Badge tone={session.is_open ? 'brand' : 'neutral'}>{session.is_open ? 'Active now' : 'Completed'}</Badge>
        <span className="text-xs text-muted">{formatShortTime(session.started_at)} · {formatDuration(session.duration_s)}</span>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
        <div>
          <dt className="eyebrow">Trigger</dt>
          <dd className="mt-1 text-sm font-semibold text-ink">{triggerLabel(session.trigger)}</dd>
        </div>
        <div>
          <dt className="eyebrow">Stop reason</dt>
          <dd className="mt-1 text-sm font-semibold text-ink">{reasonLabel(session.stop_reason)}</dd>
        </div>
        <div>
          <dt className="eyebrow">Started</dt>
          <dd className="mt-1 text-sm font-medium text-ink">{formatTime(session.started_at)}</dd>
        </div>
        <div>
          <dt className="eyebrow">Water used</dt>
          <dd className="mt-1 text-sm font-medium text-ink">{session.water_l != null ? `${formatNumber(session.water_l, 2)} L` : 'Not measured'}</dd>
        </div>
      </dl>
      <p className="mt-4 flex flex-wrap items-center gap-2 text-[11px] text-muted">
        <FlaskConical size={12} aria-hidden="true" />
        Source: {SOURCE_LABELS[session.source] || session.source}
        {!session.end_confirmed && !session.is_open ? ' · end confirmation unknown after link loss' : ''}
      </p>
    </div>
  );
}
