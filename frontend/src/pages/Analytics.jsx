import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CalendarDays,
  CloudRain,
  Database,
  Download,
  Droplet,
  FileSpreadsheet,
  FlaskConical,
  Gauge,
  History,
  Info,
  LoaderCircle,
  Power,
  RefreshCw,
  Thermometer,
  Timer,
  Waves,
  Wind,
} from 'lucide-react';
import { api, buildQuery, downloadFile } from '../services/api.js';
import { useApp } from '../hooks/useApp.jsx';
import {
  formatDateTime,
  formatDuration,
  formatNumber,
  formatShortTime,
  MODE_LABELS,
  reasonLabel,
  SOURCE_LABELS,
  triggerLabel,
} from '../services/format.js';
import { Badge, Card, EmptyState, InlineAlert, PageIntro } from '../components/Ui.jsx';
import LineChart from '../charts/LineChart.jsx';
import BarChart from '../charts/BarChart.jsx';
import { CHART_COLORS } from '../charts/ChartSetup.js';

const RANGES = [
  { key: '1h', label: 'Last hour', hours: 1 },
  { key: '6h', label: 'Last 6 hours', hours: 6 },
  { key: '24h', label: 'Last 24 hours', hours: 24 },
  { key: '7d', label: 'Last 7 days', hours: 168 },
];

const SERIES_SENSORS = ['soil', 'temperature', 'humidity', 'rain', 'pump'];

function rangeFrom(hours) {
  return new Date(Date.now() - hours * 3600 * 1000).toISOString();
}

function pointLabel(iso, rangeKey) {
  if (rangeKey === '7d') {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '--';
    return new Intl.DateTimeFormat(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(date);
  }
  return formatShortTime(iso);
}

function numericStats(points) {
  if (!points?.length) return null;
  const values = points.map((point) => Number(point.v)).filter((value) => Number.isFinite(value));
  if (!values.length) return null;
  return {
    last: values[values.length - 1],
    min: Math.min(...values),
    max: Math.max(...values),
    avg: values.reduce((sum, value) => sum + value, 0) / values.length,
    count: values.length,
  };
}

function binaryStats(points) {
  if (!points?.length) return null;
  const total = points.length;
  const on = points.filter((point) => Number(point.v) >= 0.5).length;
  return { on, total, pct: Math.round((on / total) * 100) };
}

function StatPill({ label, value }) {
  return (
    <div className="surface-inset px-3 py-2">
      <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-muted">{label}</p>
      <p className="mt-0.5 text-sm font-semibold text-ink">{value}</p>
    </div>
  );
}

export default function Analytics() {
  const { state, pushToast } = useApp();
  const connection = state.connection || {};
  const liveSource = state.live_source || state.telemetry_source || null;
  const [source, setSource] = useState(() => state.live_source || state.telemetry_source || 'hardware');
  const [rangeKey, setRangeKey] = useState('24h');
  const [period, setPeriod] = useState('daily');
  const [tick, setTick] = useState(0);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState(null);
  const [exporting, setExporting] = useState('');
  const requestId = useRef(0);

  const range = RANGES.find((item) => item.key === rangeKey) || RANGES[2];
  const fromIso = useMemo(() => rangeFrom(range.hours), [range.hours, tick]);
  const selectedLabel = SOURCE_LABELS[source] || source;
  const liveLabel = liveSource ? SOURCE_LABELS[liveSource] : null;
  const sourceMismatch = liveSource && liveSource !== source;

  const load = async (quiet = false) => {
    const id = ++requestId.current;
    if (!quiet) setLoading(true);
    setUpdating(true);
    setError(null);
    try {
      const seriesQuery = (sensor) => buildQuery({ sensor, source, from: fromIso, max_points: 360 });
      const [soil, temperature, humidity, rain, pump, summary, overview, sessions, events, errors] = await Promise.all([
        api(`/api/analytics/series${seriesQuery('soil')}`),
        api(`/api/analytics/series${seriesQuery('temperature')}`),
        api(`/api/analytics/series${seriesQuery('humidity')}`),
        api(`/api/analytics/series${seriesQuery('rain')}`),
        api(`/api/analytics/series${seriesQuery('pump')}`),
        api(`/api/analytics/summary${buildQuery({ period, source })}`),
        api(`/api/analytics/overview${buildQuery({ source })}`),
        api(`/api/irrigation/sessions${buildQuery({ source, limit: 25 })}`),
        api(`/api/pump/events${buildQuery({ source, limit: 20 })}`),
        api('/api/errors?limit=10'),
      ]);
      if (id !== requestId.current) return;
      setData({
        series: { soil, temperature, humidity, rain, pump },
        summary,
        overview,
        sessions: sessions.items || [],
        events: events.items || [],
        errors: errors.items || [],
      });
    } catch (err) {
      if (id !== requestId.current) return;
      setError(err.message || 'Could not load analytics data.');
    } finally {
      if (id === requestId.current) {
        setLoading(false);
        setUpdating(false);
      }
    }
  };

  useEffect(() => {
    load(Boolean(data));
    const timer = window.setInterval(() => setTick((value) => value + 1), 20000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, rangeKey, period, tick]);

  const refresh = () => setTick((value) => value + 1);

  const series = data?.series;
  const summary = data?.summary;
  const overview = data?.overview;
  const totals = summary?.totals;
  const buckets = summary?.buckets || [];

  const chartModels = useMemo(() => {
    if (!series) return null;
    const make = (sensor, color, { binary = false, fill = true } = {}) => {
      const points = series[sensor]?.points || [];
      return {
        labels: points.map((point) => pointLabel(point.t, rangeKey)),
        datasets: [{
          label: sensor === 'pump' ? 'Pump running' : sensor === 'rain' ? 'Rain detected' : sensor === 'temperature' ? 'Temperature' : sensor === 'humidity' ? 'Humidity' : 'Soil moisture',
          data: points.map((point) => (point.v === null || point.v === undefined ? null : Number(point.v))),
          borderColor: color.line,
          backgroundColor: color.fill,
          fill: !binary && fill,
          stepped: binary,
        }],
        binary,
        points,
      };
    };
    return {
      soil: make('soil', CHART_COLORS.soil),
      temperature: make('temperature', CHART_COLORS.temperature),
      humidity: make('humidity', CHART_COLORS.humidity),
      rain: make('rain', CHART_COLORS.rain, { binary: true }),
      pump: make('pump', CHART_COLORS.pump, { binary: true }),
    };
  }, [series, rangeKey]);

  const soilStats = numericStats(series?.soil?.points);
  const tempStats = numericStats(series?.temperature?.points);
  const humStats = numericStats(series?.humidity?.points);
  const rainStats = binaryStats(series?.rain?.points);
  const pumpStats = binaryStats(series?.pump?.points);

  const reportLabels = buckets.map((bucket) => bucket.label);
  const durationData = buckets.map((bucket) => Math.round((Number(bucket.irrigation_s || 0) / 60) * 100) / 100);
  const waterObserved = buckets.some((bucket) => bucket.water_l !== null && bucket.water_l !== undefined);
  const waterData = buckets.map((bucket) => (bucket.water_l === null || bucket.water_l === undefined ? null : Number(bucket.water_l)));

  const exportBase = buildQuery({ source });
  const readingsExport = `/api/export/readings.csv${buildQuery({ source, from: fromIso })}`;
  const sessionsExport = `/api/export/sessions.csv${exportBase}`;
  const eventsExport = `/api/export/pump-events.csv${exportBase}`;
  const reportExport = `/api/export/report.csv${buildQuery({ period, source })}`;

  const runExport = async (key, path, fallback) => {
    if (exporting) return;
    setExporting(key);
    try {
      await downloadFile(path, fallback);
    } catch (downloadError) {
      pushToast({ tone: 'danger', title: 'Export failed', message: downloadError.message || 'Could not download the CSV file.' });
    } finally {
      setExporting('');
    }
  };

  return (
    <div>
      <PageIntro
        eyebrow="Analytics & reports"
        title="Stored history, reports, and CSV exports"
        description="Charts and reports read from SQLite history for one selected source at a time. Real hardware and simulated readings are stored separately and are never combined in a chart, report, or export."
        actions={(
          <button type="button" onClick={refresh} className="btn btn-secondary" disabled={updating}>
            <RefreshCw size={15} className={updating ? 'animate-spin' : ''} aria-hidden="true" />
            {updating ? 'Refreshing…' : 'Refresh data'}
          </button>
        )}
      />

      {/* Source and range controls */}
      <Card className="mb-5" padded={false}>
        <div className="flex flex-col gap-4 p-4 sm:p-5 xl:flex-row xl:items-center xl:justify-between">
          <div>
            <p className="eyebrow mb-2">Data source — never mixed</p>
            <div className="inline-flex rounded-xl border border-line bg-panel-2 p-1" role="tablist" aria-label="Analytics data source">
              {['hardware', 'simulation'].map((key) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={source === key}
                  onClick={() => setSource(key)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                    source === key
                      ? key === 'simulation'
                        ? 'bg-amber-400/20 text-amber-800 shadow-sm dark:text-amber-200'
                        : 'bg-panel text-ink shadow-sm'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  {key === 'simulation' ? <FlaskConical size={13} aria-hidden="true" /> : <Database size={13} aria-hidden="true" />}
                  {SOURCE_LABELS[key]}
                </button>
              ))}
            </div>
            <p className="mt-2 max-w-xl text-xs leading-relaxed text-muted">
              Showing stored data for <strong className="font-semibold text-ink">{selectedLabel}</strong>.
              {sourceMismatch ? ` The live link is currently ${liveLabel}; this page keeps showing ${selectedLabel} until you switch the source above.` : liveSource ? ' This matches the active live link.' : ' No live link is active; history is still available.'}
            </p>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:gap-5">
            <div>
              <p className="eyebrow mb-2">Chart time range</p>
              <div className="flex flex-wrap gap-1.5">
                {RANGES.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setRangeKey(item.key)}
                    aria-pressed={rangeKey === item.key}
                    className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                      rangeKey === item.key
                        ? 'border-brand-400/60 bg-brand-500/15 text-brand-700 dark:text-brand-200'
                        : 'border-line bg-panel-2 text-muted hover:border-brand-400/40 hover:text-ink'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="eyebrow mb-2">Report period</p>
              <div className="inline-flex rounded-xl border border-line bg-panel-2 p-1" role="tablist" aria-label="Report period">
                {[['daily', 'Daily'], ['weekly', 'Weekly']].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={period === key}
                    onClick={() => setPeriod(key)}
                    className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                      period === key ? 'bg-panel text-ink shadow-sm' : 'text-muted hover:text-ink'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </Card>

      {error ? (
        <div className="mb-5">
          <InlineAlert tone="danger" title="Could not load analytics data">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>{error}</span>
              <button type="button" onClick={refresh} className="btn btn-secondary btn-sm">Try again</button>
            </div>
          </InlineAlert>
        </div>
      ) : null}

      {loading && !data ? (
        <div className="card flex flex-col items-center justify-center px-6 py-16 text-center">
          <LoaderCircle size={28} className="animate-spin text-brand-500" aria-hidden="true" />
          <p className="mt-3 text-sm font-semibold text-ink">Loading stored history…</p>
          <p className="mt-1 text-xs text-muted">Reading SQLite history for {selectedLabel.toLowerCase()}.</p>
        </div>
      ) : data ? (
        <>
          {/* All-time overview for source */}
          <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="card card-pad">
              <div className="flex items-center justify-between gap-2">
                <p className="eyebrow">Total sessions</p>
                <History size={16} className="text-brand-500" aria-hidden="true" />
              </div>
              <p className="mt-3 font-display text-3xl font-semibold leading-none text-ink">{overview?.session_count ?? 0}</p>
              <p className="mt-2 text-xs text-muted">All-time runs stored for {selectedLabel.toLowerCase()}</p>
            </div>
            <div className="card card-pad">
              <div className="flex items-center justify-between gap-2">
                <p className="eyebrow">Total irrigation time</p>
                <Timer size={16} className="text-amber-500" aria-hidden="true" />
              </div>
              <p className="mt-3 font-display text-3xl font-semibold leading-none text-ink">{formatDuration(overview?.total_irrigation_s || 0)}</p>
              <p className="mt-2 text-xs text-muted">Pump run time across stored sessions</p>
            </div>
            <div className="card card-pad">
              <div className="flex items-center justify-between gap-2">
                <p className="eyebrow">Total water used</p>
                <Waves size={16} className="text-sky-500" aria-hidden="true" />
              </div>
              <p className="mt-3 font-display text-3xl font-semibold leading-none text-ink">
                {overview?.total_water_l != null ? `${formatNumber(overview.total_water_l, 1)} L` : '--'}
              </p>
              <p className="mt-2 text-xs text-muted">
                {overview?.total_water_l != null ? 'Measured by the optional flow sensor' : overview?.flow_data_available ? 'Flow readings exist, but no session total yet' : 'No flow sensor data for this source'}
              </p>
            </div>
            <div className="card card-pad">
              <div className="flex items-center justify-between gap-2">
                <p className="eyebrow">Last session</p>
                <Power size={16} className="text-violet-500" aria-hidden="true" />
              </div>
              <p className="mt-3 font-display text-lg font-semibold leading-tight text-ink">
                {overview?.last_session ? formatDateTime(overview.last_session.started_at) : 'No sessions yet'}
              </p>
              <p className="mt-2 text-xs text-muted">
                {overview?.last_session ? `${formatDuration(overview.last_session.duration_s)} · ${reasonLabel(overview.last_session.stop_reason)}` : `Run the pump in ${selectedLabel.toLowerCase()} to create history`}
              </p>
            </div>
          </div>

          {/* Time-series charts */}
          <div className="mb-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="section-title">Sensor and pump history</h2>
                <p className="mt-0.5 text-xs text-muted">{range.label} · {selectedLabel} source only · auto-refreshes every 20 seconds</p>
              </div>
              <Badge tone={source === 'simulation' ? 'simulation' : 'success'}>
                {source === 'simulation' ? 'Simulation history' : 'Hardware history'}
              </Badge>
            </div>

            {chartModels ? (
              <div className="grid gap-5 xl:grid-cols-2">
                <Card
                  className="xl:col-span-2"
                  title="Soil moisture history"
                  subtitle="Valid calibrated soil readings only; invalid or uncalibrated samples are omitted"
                  icon={Droplet}
                  tone="success"
                  action={(
                    <div className="flex flex-wrap justify-end gap-1.5">
                      <Badge tone="neutral">Latest {soilStats ? `${formatNumber(soilStats.last, 1)}%` : '--'}</Badge>
                      <Badge tone="neutral">Min {soilStats ? `${formatNumber(soilStats.min, 1)}%` : '--'}</Badge>
                      <Badge tone="neutral">Max {soilStats ? `${formatNumber(soilStats.max, 1)}%` : '--'}</Badge>
                      <Badge tone="neutral">Avg {soilStats ? `${formatNumber(soilStats.avg, 1)}%` : '--'}</Badge>
                    </div>
                  )}
                >
                  <LineChart
                    labels={chartModels.soil.labels}
                    datasets={chartModels.soil.datasets}
                    unit="%"
                    yMin={0}
                    yMax={100}
                    height={270}
                    ariaLabel="Stored soil moisture history chart"
                  />
                </Card>

                <Card
                  title="Temperature history"
                  subtitle="Valid DHT22 temperature readings"
                  icon={Thermometer}
                  tone="warning"
                  action={(
                    <div className="flex flex-wrap gap-1.5">
                      <Badge tone="neutral">Last {tempStats ? `${formatNumber(tempStats.avg, 1)} °C avg` : '--'}</Badge>
                      <Badge tone="neutral">Min {tempStats ? `${formatNumber(tempStats.min, 1)} °C` : '--'}</Badge>
                      <Badge tone="neutral">Max {tempStats ? `${formatNumber(tempStats.max, 1)} °C` : '--'}</Badge>
                    </div>
                  )}
                >
                  <LineChart
                    labels={chartModels.temperature.labels}
                    datasets={chartModels.temperature.datasets}
                    unit="°C"
                    height={240}
                    ariaLabel="Stored temperature history chart"
                  />
                </Card>

                <Card
                  title="Humidity history"
                  subtitle="Valid DHT22 relative humidity readings"
                  icon={Wind}
                  tone="info"
                  action={(
                    <div className="flex flex-wrap gap-1.5">
                      <Badge tone="neutral">Last {humStats ? `${formatNumber(humStats.avg, 0)} %RH avg` : '--'}</Badge>
                      <Badge tone="neutral">Min {humStats ? `${formatNumber(humStats.min, 0)}%` : '--'}</Badge>
                      <Badge tone="neutral">Max {humStats ? `${formatNumber(humStats.max, 0)}%` : '--'}</Badge>
                    </div>
                  )}
                >
                  <LineChart
                    labels={chartModels.humidity.labels}
                    datasets={chartModels.humidity.datasets}
                    unit="%RH"
                    yMin={0}
                    yMax={100}
                    digits={0}
                    height={240}
                    ariaLabel="Stored humidity history chart"
                  />
                </Card>

                <Card
                  title="Rain detection history"
                  subtitle="Recorded digital rain state (No = dry, Yes = rain detected)"
                  icon={CloudRain}
                  tone="info"
                  action={<Badge tone={rainStats?.on ? 'warning' : 'neutral'}>{rainStats ? `Rain in ${rainStats.on}/${rainStats.total} samples` : 'No samples'}</Badge>}
                >
                  <LineChart
                    labels={chartModels.rain.labels}
                    datasets={chartModels.rain.datasets}
                    binaryLabels={['No', 'Yes']}
                    height={230}
                    showLegend={false}
                    ariaLabel="Stored rain detection history chart"
                  />
                </Card>

                <Card
                  title="Pump activation history"
                  subtitle="Recorded pump state over time (On = running, Off = stopped)"
                  icon={Power}
                  tone="brand"
                  action={<Badge tone={pumpStats?.on ? 'brand' : 'neutral'}>{pumpStats ? `Pump on in ${pumpStats.on}/${pumpStats.total} samples` : 'No samples'}</Badge>}
                >
                  <LineChart
                    labels={chartModels.pump.labels}
                    datasets={chartModels.pump.datasets}
                    binaryLabels={['Off', 'On']}
                    height={230}
                    showLegend={false}
                    ariaLabel="Stored pump activation history chart"
                  />
                </Card>
              </div>
            ) : null}
          </div>

          {/* Daily / weekly report */}
          <Card
            className="mb-5"
            title={summary?.label || (period === 'daily' ? 'Daily report' : 'Weekly report')}
            subtitle={`Stored data for ${selectedLabel.toLowerCase()} from ${summary ? formatDateTime(summary.from) : '--'} to ${summary ? formatDateTime(summary.to) : '--'}`}
            icon={BarChart3}
            tone="brand"
            action={(
              <div className="inline-flex rounded-xl border border-line bg-panel-2 p-1" role="tablist" aria-label="Report period">
                {[['daily', 'Daily'], ['weekly', 'Weekly']].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={period === key}
                    onClick={() => setPeriod(key)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${period === key ? 'bg-panel text-ink shadow-sm' : 'text-muted hover:text-ink'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          >
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <div className="surface-inset p-3.5">
                <p className="eyebrow">Irrigation runs</p>
                <p className="mt-1.5 font-display text-xl font-semibold text-ink">{totals?.irrigation_count ?? 0}</p>
                <p className="mt-1 text-[11px] text-muted">{formatDuration(totals?.total_duration_s || 0)} total pump time</p>
              </div>
              <div className="surface-inset p-3.5">
                <p className="eyebrow">Water used</p>
                <p className="mt-1.5 font-display text-xl font-semibold text-ink">{totals?.total_water_l != null ? `${formatNumber(totals.total_water_l, 2)} L` : '--'}</p>
                <p className="mt-1 text-[11px] text-muted">{totals?.total_water_l != null ? 'measured by flow sensor' : 'no flow data in this period'}</p>
              </div>
              <div className="surface-inset p-3.5">
                <p className="eyebrow">Average conditions</p>
                <p className="mt-1.5 font-display text-xl font-semibold text-ink">
                  {totals?.avg_soil_pct != null ? `${formatNumber(totals.avg_soil_pct, 1)}%` : '--'}
                  <span className="ml-1 text-sm font-semibold text-muted">soil</span>
                </p>
                <p className="mt-1 text-[11px] text-muted">
                  {totals?.avg_temperature_c != null ? `${formatNumber(totals.avg_temperature_c, 1)} °C` : '-- °C'} · {totals?.avg_humidity_pct != null ? `${formatNumber(totals.avg_humidity_pct, 0)} %RH` : '-- %RH'}
                </p>
              </div>
              <div className="surface-inset p-3.5">
                <p className="eyebrow">Samples / rain</p>
                <p className="mt-1.5 font-display text-xl font-semibold text-ink">{totals?.samples ?? 0} <span className="text-sm font-semibold text-muted">readings</span></p>
                <p className="mt-1 text-[11px] text-muted">{totals?.rain_observed ? 'Rain detected during this period' : 'No rain detected during this period'}</p>
              </div>
            </div>

            <div className="mt-5 grid gap-5 xl:grid-cols-2">
              <div className="surface-inset p-4 sm:p-5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-ink">Irrigation time by {period === 'daily' ? 'hour' : 'day'}</h3>
                    <p className="mt-0.5 text-[11px] text-muted">Pump minutes per {period === 'daily' ? 'hour bucket' : 'day'} for this source</p>
                  </div>
                  <Badge tone="neutral">minutes</Badge>
                </div>
                <BarChart
                  labels={reportLabels}
                  datasets={[{ label: 'Irrigation minutes', data: durationData, backgroundColor: CHART_COLORS.duration.fill, borderColor: CHART_COLORS.duration.line }]}
                  unit="min"
                  height={240}
                  digits={2}
                  showLegend={false}
                  ariaLabel={`${period} irrigation duration chart`}
                />
              </div>
              <div className="surface-inset p-4 sm:p-5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-ink">Water consumption by {period === 'daily' ? 'hour' : 'day'}</h3>
                    <p className="mt-0.5 text-[11px] text-muted">Litres recorded from the optional flow sensor</p>
                  </div>
                  <Badge tone={waterObserved ? 'info' : 'neutral'}>{waterObserved ? 'litres' : 'No flow data'}</Badge>
                </div>
                {waterObserved ? (
                  <BarChart
                    labels={reportLabels}
                    datasets={[{ label: 'Water used (L)', data: waterData, backgroundColor: CHART_COLORS.water.fill, borderColor: CHART_COLORS.water.line }]}
                    unit="L"
                    height={240}
                    digits={2}
                    showLegend={false}
                    ariaLabel={`${period} water consumption chart`}
                  />
                ) : (
                  <div className="flex h-[240px] flex-col items-center justify-center rounded-xl border border-dashed border-line bg-panel-2/50 px-5 text-center">
                    <Gauge size={22} className="text-muted" aria-hidden="true" />
                    <p className="mt-2 text-sm font-semibold text-ink">Water consumption is not available yet</p>
                    <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted">
                      The flow sensor is optional and disabled by default. Once enabled and recording during irrigation, litres per session and per {period === 'daily' ? 'hour' : 'day'} appear here.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </Card>

          {/* Sessions table */}
          <Card
            className="mb-5"
            title="Irrigation session logs"
            subtitle={`Latest ${data.sessions.length} session${data.sessions.length === 1 ? '' : 's'} for ${selectedLabel.toLowerCase()} · newest first`}
            icon={CalendarDays}
            tone="info"
            padded={false}
          >
            {data.sessions.length ? (
              <div className="overflow-x-auto">
                <table className="table-base">
                  <thead>
                    <tr>
                      <th>Started</th>
                      <th>Duration</th>
                      <th>Trigger</th>
                      <th>Mode</th>
                      <th>Stop reason</th>
                      <th>Water</th>
                      <th>End</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.sessions.map((session) => (
                      <tr key={session.id}>
                        <td>
                          <p className="font-semibold text-ink">{formatDateTime(session.started_at)}</p>
                          <p className="mt-0.5 text-[11px] text-muted">{session.ended_at ? `ended ${formatDateTime(session.ended_at)}` : 'no end timestamp'}</p>
                        </td>
                        <td className="whitespace-nowrap font-mono text-[13px] font-semibold text-ink">
                          {session.is_open ? <Badge tone="brand">Active now</Badge> : formatDuration(session.duration_s)}
                        </td>
                        <td><Badge tone={session.trigger === 'schedule' ? 'info' : session.trigger === 'auto' ? 'success' : 'warning'}>{triggerLabel(session.trigger)}</Badge></td>
                        <td className="text-[13px] text-muted">{MODE_LABELS[session.mode] || session.mode || '--'}</td>
                        <td className="text-[13px] text-ink">{reasonLabel(session.stop_reason)}</td>
                        <td className="whitespace-nowrap text-[13px] text-ink">{session.water_l != null ? `${formatNumber(session.water_l, 2)} L` : <span className="text-muted">--</span>}</td>
                        <td>
                          <Badge tone={session.end_confirmed ? 'success' : 'warning'}>{session.end_confirmed ? 'Confirmed' : 'Unconfirmed'}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-5 sm:p-6">
                <EmptyState
                  icon={CalendarDays}
                  title={`No irrigation sessions stored for ${selectedLabel.toLowerCase()}`}
                  message="A session is created each time the pump starts. Complete a manual, automatic, or scheduled run to see it logged here."
                />
              </div>
            )}
          </Card>

          {/* Pump events, errors, exports */}
          <div className="grid gap-5 xl:grid-cols-12">
            <Card
              className="xl:col-span-5"
              title="Recent pump activity"
              subtitle={`Newest pump ON/OFF events for ${selectedLabel.toLowerCase()}`}
              icon={Power}
              tone="brand"
            >
              {data.events.length ? (
                <ul className="space-y-2">
                  {data.events.map((event) => (
                    <li key={event.id} className="surface-inset flex items-start gap-3 px-3.5 py-2.5">
                      <span className={`mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${event.on ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-300' : 'bg-slate-500/12 text-muted'}`}>
                        <Power size={14} aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-ink">
                            Pump {event.on ? 'ON' : 'OFF'} <span className="font-normal text-muted">· {reasonLabel(event.reason)}</span>
                          </p>
                          <Badge tone={event.on ? 'brand' : 'neutral'}>{event.on ? 'ON' : 'OFF'}</Badge>
                        </div>
                        <p className="mt-0.5 text-[11px] text-muted">{formatDateTime(event.at)} · origin {event.origin || '--'} · mode {MODE_LABELS[event.mode] || event.mode || '--'}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm leading-relaxed text-muted">No pump ON/OFF events have been recorded for {selectedLabel.toLowerCase()} yet.</p>
              )}
            </Card>

            <Card
              className="xl:col-span-4"
              title="Error log"
              subtitle="Recent protocol, transport, and device errors"
              icon={AlertTriangle}
              tone="warning"
            >
              {data.errors.length ? (
                <ul className="space-y-2">
                  {data.errors.map((item) => (
                    <li key={item.id} className="surface-inset px-3.5 py-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-mono text-[11px] font-semibold text-ink">{item.component} · {item.code}</p>
                        <span className="text-[10px] text-muted">{formatShortTime(item.created_at)}</span>
                      </div>
                      <p className="mt-1 break-words text-xs leading-relaxed text-muted">{item.message}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm leading-relaxed text-muted">No errors recorded. Protocol rejections, heartbeat failures, sync failures, and link-loss events appear here.</p>
              )}
            </Card>

            <Card
              className="xl:col-span-3"
              title="CSV export"
              subtitle={`Downloads contain only ${selectedLabel.toLowerCase()} data`}
              icon={FileSpreadsheet}
              tone="success"
            >
              <div className="flex flex-col gap-2.5">
                <button type="button" onClick={() => runExport('readings', readingsExport, 'irrigation-readings.csv')} disabled={Boolean(exporting)} className="btn btn-secondary justify-start">
                  <Download size={14} aria-hidden="true" /> Sensor readings ({range.label.toLowerCase()})
                </button>
                <button type="button" onClick={() => runExport('report', reportExport, 'irrigation-report.csv')} disabled={Boolean(exporting)} className="btn btn-secondary justify-start">
                  <Download size={14} aria-hidden="true" /> {period === 'daily' ? 'Daily' : 'Weekly'} report
                </button>
                <button type="button" onClick={() => runExport('sessions', sessionsExport, 'irrigation-sessions.csv')} disabled={Boolean(exporting)} className="btn btn-secondary justify-start">
                  <Download size={14} aria-hidden="true" /> Irrigation sessions
                </button>
                <button type="button" onClick={() => runExport('events', eventsExport, 'pump-events.csv')} disabled={Boolean(exporting)} className="btn btn-secondary justify-start">
                  <Download size={14} aria-hidden="true" /> Pump events
                </button>
              </div>
              <p className="mt-3 text-[11px] leading-relaxed text-muted">
                The readings export covers {range.label.toLowerCase()}, starting {formatDateTime(fromIso)}. CSV files open in Excel, LibreOffice, or Google Sheets.
              </p>
            </Card>
          </div>

          <div className="mt-5">
            <InlineAlert tone="neutral" title="Reading these analytics">
              <span className="flex flex-wrap items-center gap-2">
                <Info size={13} aria-hidden="true" />
                Hardware and simulation histories are stored in the same SQLite file but tagged with a source column. Every chart, report, table, and CSV export on this page filters to the selected source; switching the source reloads everything. Invalid or uncalibrated sensor samples are excluded from sensor series, and rain/pump series record binary states.
              </span>
            </InlineAlert>
          </div>
        </>
      ) : null}
    </div>
  );
}
