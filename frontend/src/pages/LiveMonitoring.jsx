import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  CloudRain,
  Cpu,
  Droplet,
  FlaskConical,
  Gauge,
  RadioTower,
  RefreshCw,
  SlidersHorizontal,
  Thermometer,
  Waves,
  Wind,
} from 'lucide-react';
import { useApp } from '../hooks/useApp.jsx';
import { useLiveHistory } from '../hooks/useLiveHistory.js';
import { errorLabel, formatDuration, formatNumber, formatTime, MODE_LABELS, SOURCE_LABELS, timeAgo } from '../services/format.js';
import { Badge, Card, InlineAlert, PageIntro } from '../components/Ui.jsx';
import LineChart from '../charts/LineChart.jsx';
import { CHART_COLORS } from '../charts/ChartSetup.js';

function SensorCard({ icon: Icon, tone = 'brand', label, value, unit, status, statusTone, hint, error, raw, calibration }) {
  return (
    <article className="card card-pad relative overflow-hidden">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className={`inline-flex h-9 w-9 items-center justify-center rounded-xl ${
            tone === 'amber' ? 'bg-amber-500/12 text-amber-600 dark:text-amber-300'
              : tone === 'sky' ? 'bg-sky-500/12 text-sky-600 dark:text-sky-300'
                : tone === 'cyan' ? 'bg-cyan-500/12 text-cyan-600 dark:text-cyan-300'
                  : tone === 'rose' ? 'bg-rose-500/12 text-rose-600 dark:text-rose-300'
                    : tone === 'neutral' ? 'bg-panel-2 text-muted'
                      : 'bg-brand-500/12 text-brand-600 dark:text-brand-300'
          }`}>
            <Icon size={18} aria-hidden="true" />
          </span>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted">{label}</p>
        </div>
        <Badge tone={statusTone}>{status}</Badge>
      </div>
      <div className="mt-4 flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className={`font-display text-[30px] font-semibold leading-none tracking-tight ${status === 'Invalid' || status === 'Disabled' ? 'text-muted' : 'text-ink'}`}>
          {value}
        </span>
        {unit && value !== '--' ? <span className="text-sm font-semibold text-muted">{unit}</span> : null}
      </div>
      {hint ? <p className="mt-2.5 text-xs leading-relaxed text-muted">{hint}</p> : null}
      {error ? (
        <p className="mt-3 flex items-start gap-1.5 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs font-medium leading-relaxed text-rose-700 dark:text-rose-300">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
          {error}
        </p>
      ) : null}
      {(raw !== undefined || calibration) ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-[11px] text-muted">
          {raw !== undefined ? <span>Raw ADC: <span className="font-mono font-semibold text-ink">{raw ?? '--'}</span></span> : <span />}
          {calibration || null}
        </div>
      ) : null}
    </article>
  );
}

export default function LiveMonitoring() {
  const { state, refresh } = useApp();
  const connection = state.connection || {};
  const device = state.device;
  const connected = Boolean(connection.connected);
  const stale = Boolean(state.telemetry_stale);
  const readings = device?.readings;
  const soil = readings?.soil;
  const temperature = readings?.temperature_c;
  const humidity = readings?.humidity_pct;
  const rain = readings?.rain;
  const water = readings?.water_ok;
  const flow = readings?.flow;
  const config = state.config;
  const threshold = config?.auto?.soil_threshold_pct ?? 35;
  const hysteresis = config?.auto?.hysteresis_pct ?? 5;
  const startPoint = Math.max(0, threshold - hysteresis);
  const calibrated = Boolean(config?.calibration?.soil?.calibrated);
  const history = useLiveHistory(state, 60);
  const sourceKey = state.live_source || state.telemetry_source;
  const sourceLabel = sourceKey ? SOURCE_LABELS[sourceKey] : 'No telemetry';
  const live = connected && device && !stale;

  const labels = history.map((sample) => formatTime(sample.t));
  const binaryLabels = ['No', 'Yes'];

  const sensorRows = (() => {
    if (!readings) return [];
    const rows = [];
    rows.push({
      id: 'soil',
      name: config?.sensors?.soil?.label || 'Soil Moisture',
      type: config?.sensors?.soil?.sensor_type || 'Capacitive analog',
      gpio: soil?.gpio ?? config?.sensors?.soil?.gpio,
      enabled: Boolean(soil?.enabled),
      reading: soil?.ok && soil?.pct != null ? `${formatNumber(soil.pct, 1)} %` : '--',
      extra: soil?.enabled ? `raw ADC ${soil?.raw ?? '--'}` : 'sensor disabled',
      unit: '%',
      ok: Boolean(soil?.ok),
      error: soil?.error,
    });
    const dhtEnabled = Boolean(temperature?.enabled || humidity?.enabled);
    const dhtOk = Boolean(temperature?.ok && humidity?.ok);
    rows.push({
      id: 'dht22',
      name: config?.sensors?.dht22?.label || 'DHT22 Temperature & Humidity',
      type: config?.sensors?.dht22?.sensor_type || 'DHT22 digital',
      gpio: temperature?.gpio ?? humidity?.gpio ?? config?.sensors?.dht22?.gpio,
      enabled: dhtEnabled,
      reading: dhtOk ? `${formatNumber(temperature?.value, 1)} °C / ${formatNumber(humidity?.value, 0)} %RH` : '--',
      extra: dhtOk ? 'temperature and humidity valid' : 'one DHT22 on the shared data pin',
      unit: '°C / %RH',
      ok: dhtOk,
      error: temperature?.error || humidity?.error,
    });
    rows.push({
      id: 'float',
      name: config?.sensors?.float?.label || 'Float Switch',
      type: config?.sensors?.float?.sensor_type || 'Digital switch',
      gpio: water?.gpio ?? config?.sensors?.float?.gpio,
      enabled: Boolean(water?.enabled),
      reading: water?.enabled ? (water.ok ? (water.value ? 'Available' : 'LOW') : '--') : '--',
      extra: water?.enabled ? 'tank level interlock' : 'sensor disabled',
      unit: 'state',
      ok: Boolean(water?.ok) && Boolean(water?.value === undefined ? false : water.value !== null),
      error: water?.error,
    });
    rows.push({
      id: 'rain',
      name: config?.sensors?.rain?.label || 'Rain Sensor',
      type: config?.sensors?.rain?.sensor_type || 'Digital rain module',
      gpio: rain?.gpio ?? config?.sensors?.rain?.gpio,
      enabled: Boolean(rain?.enabled),
      reading: rain?.enabled ? (rain.ok ? (rain.value ? 'Rain' : 'Dry') : '--') : '--',
      extra: rain?.enabled ? 'rain skip interlock' : 'sensor disabled',
      unit: 'state',
      ok: Boolean(rain?.ok),
      error: rain?.error,
    });
    rows.push({
      id: 'flow',
      name: config?.sensors?.flow?.label || 'Water Flow Sensor',
      type: config?.sensors?.flow?.sensor_type || 'Pulse flow sensor (optional)',
      gpio: flow?.gpio ?? config?.sensors?.flow?.gpio,
      enabled: Boolean(flow?.enabled),
      reading: flow?.enabled && flow?.ok ? `${formatNumber(flow.value_lpm, 2)} L/min` : '--',
      extra: flow?.enabled ? `total ${formatNumber(flow?.total_l, 2)} L` : 'optional sensor not enabled',
      unit: 'L/min',
      ok: Boolean(flow?.ok),
      error: flow?.error,
    });
    return rows;
  })();

  return (
    <div>
      <PageIntro
        eyebrow="Live monitoring"
        title="Every sensor, straight from the device"
        description={connected
          ? `Streaming telemetry from the ${sourceLabel.toLowerCase()} over ${connection.simulated ? 'the built-in simulator' : connection.transport === 'ble' ? 'Bluetooth Low Energy' : `USB Serial (${connection.port || 'serial'})`}. Values update as each telemetry frame arrives.`
          : 'No device is connected. The values below are the last stored snapshot and are clearly marked when stale.'}
        actions={(
          <>
            <button type="button" onClick={() => refresh().catch(() => {})} className="btn btn-secondary">
              <RefreshCw size={15} aria-hidden="true" /> Refresh
            </button>
            <Link to="/connectivity" className="btn btn-primary">
              <RadioTower size={15} aria-hidden="true" /> Connectivity
            </Link>
          </>
        )}
      />

      {!connected ? (
        <div className="mb-6">
          <InlineAlert
            tone={device ? 'warning' : 'info'}
            title={device ? 'Showing the latest saved telemetry snapshot' : 'No telemetry yet'}
          >
            {device
              ? `Last received ${state.telemetry_at ? `${formatTime(state.telemetry_at)} (${timeAgo(state.telemetry_at)})` : 'recently'} from ${sourceLabel}. Connect a device or start simulation mode for live updates.`
              : 'Connect the ESP32 over USB or Bluetooth, or start simulation mode on the Connectivity page to see sensor data.'}
          </InlineAlert>
        </div>
      ) : null}

      {connected && sourceKey === 'simulation' ? (
        <div className="mb-6">
          <InlineAlert tone="simulation" title="These readings are simulated">
            The simulated ESP32 uses the same JSON protocol and safety rules, but the values are generated by the app. They are stored with source = simulation and never mixed with real hardware history.
          </InlineAlert>
        </div>
      ) : null}

      {/* Source strip */}
      <div className="card mb-5 grid gap-px overflow-hidden bg-line sm:grid-cols-2 xl:grid-cols-4">
        <div className="bg-panel px-4 py-3.5">
          <p className="eyebrow">Data source</p>
          <p className="mt-1.5 flex items-center gap-1.5 text-sm font-semibold text-ink">
            {sourceKey === 'simulation' ? <FlaskConical size={14} className="text-amber-500" aria-hidden="true" />
              : sourceKey === 'hardware' ? <Cpu size={14} className="text-brand-500" aria-hidden="true" />
                : <Activity size={14} className="text-muted" aria-hidden="true" />}
            {sourceLabel}{connected ? '' : device ? ' (last snapshot)' : ''}
          </p>
        </div>
        <div className="bg-panel px-4 py-3.5">
          <p className="eyebrow">Last telemetry</p>
          <p className={`mt-1.5 text-sm font-semibold ${live ? 'text-ink' : 'text-amber-600 dark:text-amber-300'}`}>
            {state.telemetry_at ? `${formatTime(state.telemetry_at)} · ${timeAgo(state.telemetry_at)}` : '--'}
          </p>
        </div>
        <div className="bg-panel px-4 py-3.5">
          <p className="eyebrow">Device mode</p>
          <p className="mt-1.5 flex items-center gap-2 text-sm font-semibold text-ink">
            {MODE_LABELS[device?.mode] || '--'}
            {device?.pump?.on ? <Badge tone="brand">Pump ON</Badge> : null}
          </p>
        </div>
        <div className="bg-panel px-4 py-3.5">
          <p className="eyebrow">Sequence / uptime</p>
          <p className="mt-1.5 font-mono text-sm font-semibold text-ink">
            {device ? `#${device.seq} · ${formatDuration(Math.floor((device.uptime_ms || 0) / 1000))}` : '--'}
          </p>
        </div>
      </div>

      {/* Measurement cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <SensorCard
          icon={Droplet}
          label="Soil moisture"
          tone={!soil?.enabled ? 'neutral' : soil?.ok && soil.pct <= startPoint ? 'amber' : 'brand'}
          value={soil?.ok && soil?.pct != null ? formatNumber(soil.pct, 1) : '--'}
          unit="%"
          status={!soil ? 'No data' : !soil.enabled ? 'Disabled' : soil.ok ? (soil.pct <= startPoint ? 'At/below start point' : soil.pct >= threshold ? 'At/above stop point' : 'Valid (in hysteresis band)') : 'Invalid'}
          statusTone={!soil ? 'neutral' : !soil.enabled ? 'neutral' : soil.ok ? (soil.pct <= startPoint ? 'warning' : 'success') : 'danger'}
          hint={!soil ? 'No soil reading has been received.' : !soil.enabled ? 'Soil sensor is disabled in Sensor Configuration.' : soil.ok ? 'Converted from raw ADC using your recorded dry and wet soil calibration.' : (errorLabel(soil.error) || 'Soil reading failed validation.')}
          error={soil?.enabled && !soil?.ok ? (errorLabel(soil.error) || 'The soil reading is invalid and cannot trigger irrigation.') : null}
          raw={soil?.enabled ? soil?.raw : undefined}
          calibration={<span>Starts at or below <span className="font-semibold text-ink">{startPoint}%</span> · stops at <span className="font-semibold text-ink">{threshold}%</span> · {calibrated ? 'calibrated' : 'not calibrated'}</span>}
        />
        <SensorCard
          icon={Thermometer}
          label="Temperature"
          tone="amber"
          value={temperature?.ok ? formatNumber(temperature.value, 1) : '--'}
          unit="°C"
          status={!temperature ? 'No data' : !temperature.enabled ? 'Disabled' : temperature.ok ? 'Valid' : 'Invalid'}
          statusTone={!temperature ? 'neutral' : !temperature.enabled ? 'neutral' : temperature.ok ? 'success' : 'danger'}
          hint={temperature?.ok ? `DHT22 on GPIO ${temperature.gpio ?? config?.sensors?.dht22?.gpio ?? '--'} · accepted range -40 to 80 °C.` : !temperature?.enabled ? 'DHT22 is disabled in Sensor Configuration.' : 'The DHT22 did not return a valid temperature.'}
          error={temperature?.enabled && !temperature?.ok ? (errorLabel(temperature.error) || 'DHT22 temperature reading failed. Check the 4.7 kΩ–10 kΩ pull-up and data wire.') : null}
        />
        <SensorCard
          icon={Wind}
          label="Air humidity"
          tone="sky"
          value={humidity?.ok ? formatNumber(humidity.value, 0) : '--'}
          unit="% RH"
          status={!humidity ? 'No data' : !humidity.enabled ? 'Disabled' : humidity.ok ? 'Valid' : 'Invalid'}
          statusTone={!humidity ? 'neutral' : !humidity.enabled ? 'neutral' : humidity.ok ? 'success' : 'danger'}
          hint={humidity?.ok ? 'Relative humidity from the same DHT22 reading cycle.' : !humidity?.enabled ? 'DHT22 is disabled in Sensor Configuration.' : 'The DHT22 did not return a valid humidity value.'}
          error={humidity?.enabled && !humidity?.ok ? (errorLabel(humidity.error) || 'DHT22 humidity reading failed.') : null}
        />
        <SensorCard
          icon={CloudRain}
          label="Rain detection"
          tone="cyan"
          value={!rain?.enabled ? '--' : rain.ok ? (rain.value ? 'RAIN' : 'Dry') : '--'}
          unit=""
          status={!rain ? 'No data' : !rain.enabled ? 'Disabled' : rain.ok ? (rain.value ? 'Rain detected' : 'Valid') : 'Invalid'}
          statusTone={!rain ? 'neutral' : !rain.enabled ? 'warning' : rain.ok ? (rain.value ? 'warning' : 'success') : 'danger'}
          hint={rain?.enabled && rain?.ok ? (rain.value ? 'Wet sensor board detected — automatic and scheduled irrigation is skipped.' : 'Rain board is dry — automatic and scheduled watering is allowed when other checks pass.') : !rain?.enabled ? 'Rain sensor is disabled — automatic and scheduled irrigation is blocked. Manual starts are still possible when the float switch is valid.' : 'Rain reading is invalid — automatic and scheduled irrigation is blocked.'}
          error={rain?.enabled && !rain?.ok ? (errorLabel(rain.error) || 'Rain sensor reading is invalid; automatic and scheduled irrigation is blocked.') : null}
        />
        <SensorCard
          icon={Waves}
          label="Water availability"
          tone={water?.enabled && water?.ok && !water?.value ? 'rose' : 'brand'}
          value={!water?.enabled ? '--' : water.ok ? (water.value ? 'Available' : 'LOW') : '--'}
          unit=""
          status={!water ? 'No data' : !water.enabled ? 'Disabled' : water.ok ? (water.value ? 'Tank OK' : 'Low water') : 'Invalid'}
          statusTone={!water ? 'neutral' : !water.enabled ? 'neutral' : !water.ok ? 'danger' : water.value ? 'success' : 'danger'}
          hint={water?.enabled && water?.ok ? (water.value ? `Float switch on GPIO ${water.gpio ?? '--'} reports water in the tank.` : 'Float switch reports low water. Pump starts are blocked until the tank is refilled.') : !water?.enabled ? 'Float switch is disabled; pump starts are blocked for safety.' : 'Float switch state is not available.'}
          error={water?.enabled && !water?.ok ? (errorLabel(water.error) || 'Float switch reading is invalid. Pump starts are blocked.') : null}
        />
        <SensorCard
          icon={Gauge}
          label="Water flow (optional)"
          tone={flow?.enabled ? 'brand' : 'neutral'}
          value={flow?.enabled && flow?.ok ? formatNumber(flow.value_lpm, 2) : '--'}
          unit="L/min"
          status={!flow ? 'No data' : !flow.enabled ? 'Not installed' : flow.ok ? 'Valid' : 'Invalid'}
          statusTone={!flow ? 'neutral' : !flow.enabled ? 'neutral' : flow.ok ? 'success' : 'danger'}
          hint={flow?.enabled && flow?.ok ? `Total measured volume: ${formatNumber(flow.total_l, 2)} L.` : !flow?.enabled ? 'Enable the optional pulse flow sensor in Sensor Configuration to measure water consumption.' : 'Flow sensor is enabled but not reporting a valid rate.'}
          error={flow?.enabled && !flow?.ok ? (errorLabel(flow.error) || 'Flow reading is invalid.') : null}
          calibration={<Link to="/sensors" className="inline-flex items-center gap-1 font-semibold text-brand-600 hover:underline dark:text-brand-300"><SlidersHorizontal size={12} aria-hidden="true" /> Configure sensors</Link>}
        />
      </div>

      {/* Live charts */}
      <div className="mt-5 grid gap-5 xl:grid-cols-2">
        <Card
          title="Soil moisture"
          subtitle="Live samples received while this window has been open"
          icon={Activity}
          action={<Badge tone={live ? 'success' : 'neutral'}>{live ? 'Live' : 'Inactive'}</Badge>}
        >
          <LineChart
            labels={labels}
            datasets={[{ label: 'Soil moisture', data: history.map((sample) => sample.soil), borderColor: CHART_COLORS.soil.line, backgroundColor: CHART_COLORS.soil.fill, fill: true }]}
            unit="%"
            yMin={0}
            yMax={100}
            height={230}
            ariaLabel="Live soil moisture chart"
          />
        </Card>
        <Card
          title="Temperature"
          subtitle="Air temperature reported by the DHT22"
          icon={Thermometer}
          tone="warning"
          action={<Badge tone={temperature?.ok ? 'success' : 'neutral'}>{temperature?.ok ? `${formatNumber(temperature.value, 1)} °C` : 'No data'}</Badge>}
        >
          <LineChart
            labels={labels}
            datasets={[{ label: 'Temperature', data: history.map((sample) => sample.temperature), borderColor: CHART_COLORS.temperature.line, backgroundColor: CHART_COLORS.temperature.fill, fill: true }]}
            unit="°C"
            height={230}
            ariaLabel="Live temperature chart"
          />
        </Card>
        <Card
          title="Air humidity"
          subtitle="Relative humidity reported by the DHT22"
          icon={Wind}
          tone="info"
          action={<Badge tone={humidity?.ok ? 'success' : 'neutral'}>{humidity?.ok ? `${formatNumber(humidity.value, 0)} %RH` : 'No data'}</Badge>}
        >
          <LineChart
            labels={labels}
            datasets={[{ label: 'Humidity', data: history.map((sample) => sample.humidity), borderColor: CHART_COLORS.humidity.line, backgroundColor: CHART_COLORS.humidity.fill, fill: true }]}
            unit="%RH"
            yMin={0}
            yMax={100}
            digits={0}
            height={230}
            ariaLabel="Live humidity chart"
          />
        </Card>
        <Card
          title="Rain & pump state"
          subtitle="Binary state history: 1 = detected or running"
          icon={CloudRain}
          tone="info"
          action={(
            <div className="flex flex-wrap gap-1.5">
              <Badge tone={rain?.enabled && rain?.ok ? (rain.value ? 'warning' : 'success') : 'neutral'}>{rain?.enabled && rain?.ok ? (rain.value ? 'Rain' : 'Dry') : 'Rain n/a'}</Badge>
              <Badge tone={device?.pump?.on ? 'brand' : 'neutral'}>{device?.pump?.on ? 'Pump ON' : 'Pump OFF'}</Badge>
            </div>
          )}
        >
          <LineChart
            labels={labels}
            datasets={[
              { label: 'Rain detected', data: history.map((sample) => sample.rain), borderColor: CHART_COLORS.rain.line, backgroundColor: CHART_COLORS.rain.fill, stepped: true },
              { label: 'Pump running', data: history.map((sample) => sample.pump), borderColor: CHART_COLORS.pump.line, backgroundColor: 'rgba(52, 211, 153, 0.10)', stepped: true },
            ]}
            binaryLabels={binaryLabels}
            height={230}
            showLegend
            ariaLabel="Live rain and pump state chart"
          />
        </Card>
      </div>

      {/* Sensor table */}
      <Card
        className="mt-5"
        title="Configured sensors and diagnostics"
        subtitle="Sensor enable state, GPIO pin, reading, and error reported by the device"
        icon={SlidersHorizontal}
        padded={false}
        action={<Link to="/sensors" className="btn btn-secondary btn-sm">Sensor configuration</Link>}
      >
        {sensorRows.length ? (
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th>Sensor</th>
                  <th>Type</th>
                  <th>GPIO</th>
                  <th>Reading</th>
                  <th>Status</th>
                  <th>Error / note</th>
                </tr>
              </thead>
              <tbody>
                {sensorRows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <p className="font-semibold text-ink">{row.name}</p>
                      <p className="mt-0.5 text-[11px] text-muted">{row.extra}</p>
                    </td>
                    <td className="text-[13px] text-muted">{row.type}</td>
                    <td>
                      <span className="code-chip">{row.gpio !== null && row.gpio !== undefined ? `GPIO${row.gpio}` : 'not assigned'}</span>
                    </td>
                    <td className="font-mono text-[13px] font-semibold text-ink">{row.reading}</td>
                    <td>
                      <Badge tone={!row.enabled ? 'neutral' : row.ok ? 'success' : row.id === 'float' && row.reading === 'LOW' ? 'danger' : 'danger'}>
                        {!row.enabled ? 'Disabled' : row.ok ? 'Valid' : row.id === 'float' && row.reading === 'LOW' ? 'Low water' : 'Invalid'}
                      </Badge>
                    </td>
                    <td className="max-w-[260px] text-xs text-muted">
                      {!row.enabled ? 'Not sampled by the firmware.' : row.ok ? (row.id === 'float' && row.reading === 'LOW' ? 'Pump start blocked until the tank is refilled.' : 'Passed local validation.') : (errorLabel(row.error) || 'Reading failed local validation.')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-5 text-sm text-muted sm:p-6">No telemetry has been received yet. Connect a device to populate the diagnostics table.</div>
        )}
      </Card>
    </div>
  );
}
