import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  BookOpen,
  CalendarClock,
  CloudRain,
  Droplet,
  Droplets,
  LoaderCircle,
  MapPin,
  Power,
  RefreshCw,
  ShieldCheck,
  Sprout,
  Thermometer,
  Waves,
  Wind,
} from 'lucide-react';
import { api } from '../services/api.js';
import { useApp } from '../hooks/useApp.jsx';
import { Badge, Card, EmptyState, InlineAlert, PageIntro } from '../components/Ui.jsx';
import FarmScene from '../components/FarmScene.jsx';
import { formatNumber, formatShortDuration, nextRunForSchedule } from '../services/format.js';

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

function acresLabel(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '--';
  return `${number % 1 === 0 ? number.toFixed(0) : number.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')} acres`;
}

function pumpDetail(connected, device, pump, pumpOn) {
  if (!connected || !device) return 'The farm device is offline. The pump status cannot be seen right now.';
  if (device.estop) return 'Emergency stop is on. Ask the farm admin to reset it.';
  if (device.safety?.runtime_latched) return 'The pump reached its run-time limit. Ask the farm admin to reset it.';
  const reason = pump?.reason;
  if (pumpOn) {
    if (reason === 'manual_start' || pump?.source === 'manual') return 'Hand watering is running.';
    if (reason === 'soil_dry') return 'Watering because the soil is dry.';
    if (reason === 'schedule') return 'Scheduled watering is running.';
    return 'The pump is watering now.';
  }
  const offText = {
    low_water: 'The water tank is low, so the pump cannot run.',
    rain_detected: 'It is raining, so watering is paused.',
    soil_ok: 'The soil has enough water. Waiting for it to dry.',
    target_reached: 'The soil has enough water now.',
    manual_stop: 'Hand watering was stopped.',
    lease_expired: 'Hand watering finished.',
    watchdog: 'Hand watering stopped.',
    schedule_complete: 'Scheduled watering is finished.',
    schedule_stopped: 'Scheduled watering was stopped.',
    mode_changed: 'Watering stopped because the watering mode changed.',
    runtime_limit: 'The pump ran for its time limit and stopped.',
    estop: 'Emergency stop is on.',
    boot: 'The pump is off and waiting.',
  };
  return offText[reason] || 'The pump is off.';
}

export default function FarmerHome() {
  const { state, user, refresh } = useApp();
  const [lands, setLands] = useState([]);
  const [landsLoading, setLandsLoading] = useState(true);
  const [landsError, setLandsError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [clock, setClock] = useState(() => Date.now());

  const connection = state.connection || {};
  const device = state.device;
  const connected = Boolean(connection.connected);
  const readings = device?.readings;
  const soil = readings?.soil;
  const pump = device?.pump;
  const safety = device?.safety || {};
  const water = readings?.water_ok;
  const rain = readings?.rain;
  const temperature = readings?.temperature_c;
  const humidity = readings?.humidity_pct;
  const pumpOn = connected && Boolean(pump?.on);

  const threshold = Number(state.config?.auto?.soil_threshold_pct ?? 35);
  const hysteresis = Number(state.config?.auto?.hysteresis_pct ?? 5);
  const startAt = Math.max(0, threshold - hysteresis);
  const calibrated = Boolean(state.config?.calibration?.soil?.calibrated);

  // Load this farmer's own lands.
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const data = await api('/api/farm-lands');
        if (active) {
          setLands(data.items || []);
          setLandsError(null);
        }
      } catch (err) {
        if (active) setLandsError(err.message || 'Could not load your lands.');
      } finally {
        if (active) setLandsLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const nextRun = useMemo(() => {
    const candidates = (state.schedules || [])
      .filter((schedule) => schedule.enabled)
      .map((schedule) => ({ schedule, at: nextRunForSchedule(schedule) }))
      .filter((item) => item.at)
      .sort((a, b) => a.at - b.at);
    return candidates[0] || null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.schedules, clock]);

  const soilState = (() => {
    if (!connected || !device) {
      return { badge: 'Offline', tone: 'neutral', value: '--', detail: 'The farm device is offline, so there is no live soil reading right now.', pct: null };
    }
    if (soil && !soil.enabled) {
      return { badge: 'Sensor off', tone: 'neutral', value: '--', detail: 'The soil sensor is switched off. Ask the farm admin to check it.', pct: null };
    }
    if (!soil || !soil.ok) {
      const needsSetup = calibrated === false || soil?.error === 'uncalibrated';
      return {
        badge: 'Not ready',
        tone: 'info',
        value: '--',
        detail: needsSetup
          ? 'The soil sensor needs setup by the farm admin before soil moisture can be shown.'
          : 'The soil reading is not ready yet. Wait a moment and look again.',
        pct: null,
      };
    }
    const pctValue = Number(soil.pct);
    const shown = formatNumber(pctValue, 0);
    if (pctValue <= startAt) {
      return { badge: 'Dry', tone: 'warning', value: `${shown}%`, detail: 'The soil is dry enough for watering to start.', pct: pctValue };
    }
    if (pctValue < threshold) {
      return { badge: 'Getting dry', tone: 'info', value: `${shown}%`, detail: 'The soil is drying. Watering will start when it gets dry enough.', pct: pctValue };
    }
    return { badge: 'Good', tone: 'success', value: `${shown}%`, detail: 'The soil has enough water for now.', pct: pctValue };
  })();

  const waterState = (() => {
    if (!connected || !device) return { tone: 'neutral', label: 'Offline', detail: 'No live reading right now.' };
    if (!water?.enabled) return { tone: 'warning', label: 'Sensor off', detail: 'Ask the farm admin to check the water level sensor.' };
    if (!water.ok) return { tone: 'danger', label: 'Not working', detail: 'The water level sensor is not sending a good reading.' };
    if (water.value) return { tone: 'success', label: 'Enough water', detail: 'The tank has enough water for the pump.' };
    return { tone: 'danger', label: 'Low water', detail: 'Fill the tank. The pump will not run while water is low.' };
  })();

  const rainState = (() => {
    if (!connected || !device) return { tone: 'neutral', label: 'Offline', detail: 'No live reading right now.' };
    if (!rain?.enabled) return { tone: 'warning', label: 'Sensor off', detail: 'Automatic watering is paused until the farm admin turns it on.' };
    if (!rain.ok) return { tone: 'danger', label: 'Not working', detail: 'The rain sensor is not sending a good reading.' };
    if (rain.value) return { tone: 'warning', label: 'It is raining', detail: 'Automatic watering is paused while it rains.' };
    return { tone: 'success', label: 'No rain', detail: 'No rain is detected right now.' };
  })();

  const soilBadgeTone = soilState.tone === 'warning' ? 'warning' : soilState.tone;
  const landsByCrop = lands.slice(0, 3);

  const manualRefresh = async () => {
    setRefreshing(true);
    try {
      await refresh();
      const data = await api('/api/farm-lands');
      setLands(data.items || []);
      setLandsError(null);
    } catch {
      // AppShell shows connection state
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div>
      <PageIntro
        eyebrow="My farm"
        title={`${greeting()}, ${user?.username || 'farmer'}`}
        description="Here is a simple look at your soil, water, and pump right now."
        actions={(
          <>
            <button type="button" onClick={manualRefresh} className="btn btn-secondary" disabled={refreshing}>
              <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} aria-hidden="true" />
              Refresh
            </button>
            <Link to="/farmer/watering" className="btn btn-primary">
              <Droplet size={15} aria-hidden="true" />
              Water by hand
            </Link>
          </>
        )}
      />

      {!connected ? (
        <div className="mb-5">
          <InlineAlert tone="info" title="The farm device is offline">
            Live readings and watering need the device connection. Your lands and alerts are still available. Ask the farm admin to connect the device.
          </InlineAlert>
        </div>
      ) : null}

      {connected && device?.estop ? (
        <div className="mb-5">
          <InlineAlert tone="danger" title="Emergency stop is on">
            The pump cannot run. Ask the farm admin to reset the emergency stop.
          </InlineAlert>
        </div>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-12">
        <Card
          className="xl:col-span-4"
          title="Soil moisture"
          subtitle="How wet the soil is right now"
          icon={Droplet}
          tone={soilState.tone === 'warning' ? 'warning' : soilState.tone === 'neutral' ? 'neutral' : 'success'}
          action={<Badge tone={soilBadgeTone}>{soilState.badge}</Badge>}
        >
          <p className={`font-display text-4xl font-semibold tracking-tight ${soilState.pct == null ? 'text-muted' : 'text-ink'}`}>
            {soilState.value}
          </p>
          <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-panel-2" aria-hidden="true">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                soilState.tone === 'warning'
                  ? 'bg-gradient-to-r from-amber-400 to-orange-400'
                  : 'bg-gradient-to-r from-brand-400 to-aqua-500'
              }`}
              style={{ width: `${Math.min(100, Math.max(0, soilState.pct ?? 0))}%` }}
            />
          </div>
          <p className="mt-3 text-sm leading-relaxed text-muted">{soilState.detail}</p>
        </Card>

        <Card
          className="xl:col-span-4"
          title="Water pump"
          subtitle="Is water going to the plants?"
          icon={Power}
          tone={pumpOn ? 'brand' : device?.estop ? 'danger' : 'neutral'}
          action={<Badge tone={pumpOn ? 'brand' : connected ? 'neutral' : 'neutral'}>{pumpOn ? 'Watering now' : connected ? 'Pump is off' : 'Offline'}</Badge>}
        >
          <div className="flex items-center gap-3.5">
            <span className={`relative flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl ${
              pumpOn ? 'bg-brand-500 text-slate-950 shadow-glow' : 'bg-panel-2 text-muted'
            }`}>
              {pumpOn ? <span className="absolute inset-0 animate-ripple rounded-2xl bg-brand-400/40" aria-hidden="true" /> : null}
              <Power size={25} strokeWidth={2.2} className="relative" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className={`font-display text-2xl font-semibold tracking-tight ${pumpOn ? 'text-emerald-700 dark:text-emerald-300' : 'text-ink'}`}>
                {pumpOn ? 'Watering now' : connected ? 'Pump is off' : 'Offline'}
              </p>
              {pumpOn && pump?.runtime_ms != null ? (
                <p className="mt-1 text-xs text-muted">Running for {formatShortDuration(Math.floor((pump.runtime_ms || 0) / 1000))}</p>
              ) : null}
            </div>
          </div>
          <p className="mt-4 text-sm leading-relaxed text-muted">{pumpDetail(connected, device, pump, pumpOn)}</p>
          <Link to="/farmer/watering" className="btn btn-secondary btn-sm mt-4">
            {pumpOn && device?.mode === 'manual' ? 'Manage hand watering' : 'Open watering'}
            <ArrowUpRight size={13} aria-hidden="true" />
          </Link>
        </Card>

        <Card
          className="xl:col-span-4"
          title="Next watering"
          subtitle="Watering times set by the farm admin"
          icon={CalendarClock}
          tone="info"
        >
          {nextRun ? (
            <div>
              <Badge tone="info">{nextRun.schedule.start_time} · {formatShortDuration(nextRun.schedule.duration_s)}</Badge>
              <p className="mt-3 font-display text-lg font-semibold leading-snug text-ink">{nextRun.schedule.name}</p>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">
                Next run: {nextRun.at.toLocaleString(undefined, { weekday: 'long', hour: '2-digit', minute: '2-digit' })}
              </p>
              {connected && device && !device.time_synced ? (
                <p className="mt-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
                  The device clock is not set yet. Ask the farm admin to connect the device so watering times can run.
                </p>
              ) : null}
            </div>
          ) : (
            <EmptyState
              icon={CalendarClock}
              title="No watering times set"
              message="The farm admin sets the automatic watering days and times."
            />
          )}
        </Card>
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-3">
        <article className="card p-4">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/12 text-amber-600 dark:text-amber-300">
              <Thermometer size={18} aria-hidden="true" />
            </span>
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted">Air temperature</p>
          </div>
          <p className="mt-3 font-display text-2xl font-semibold text-ink">
            {connected && temperature?.ok ? `${formatNumber(temperature.value, 1)}°C` : '--'}
          </p>
          <p className="mt-1.5 flex items-center gap-1.5 text-xs leading-relaxed text-muted">
            <Wind size={13} aria-hidden="true" />
            {connected && humidity?.ok ? `Air humidity is ${formatNumber(humidity.value, 0)}%` : connected ? 'No air reading right now.' : 'Device is offline.'}
          </p>
        </article>

        <article className="card p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/12 text-sky-600 dark:text-sky-300">
                <Waves size={18} aria-hidden="true" />
              </span>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted">Water tank</p>
            </div>
            <Badge tone={waterState.tone}>{waterState.label}</Badge>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-muted">{waterState.detail}</p>
        </article>

        <article className="card p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-500/12 text-cyan-600 dark:text-cyan-300">
                <CloudRain size={18} aria-hidden="true" />
              </span>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted">Rain</p>
            </div>
            <Badge tone={rainState.tone}>{rainState.label}</Badge>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-muted">{rainState.detail}</p>
        </article>
      </div>

      <div className="mt-5">
        <Card
          title="My lands"
          subtitle="Fields and plots you have saved"
          icon={Sprout}
          action={(
            <>
              <Link to="/farmer/lands" className="btn btn-ghost btn-sm">
                See all lands <ArrowUpRight size={13} aria-hidden="true" />
              </Link>
              <Link to="/farmer/lands" className="btn btn-secondary btn-sm">
                Add a land
              </Link>
            </>
          )}
        >
          {landsLoading ? (
            <div className="flex items-center justify-center py-8 text-sm text-muted">
              <LoaderCircle size={18} className="mr-2 animate-spin text-brand-500" aria-hidden="true" />
              Loading your lands…
            </div>
          ) : landsError ? (
            <InlineAlert tone="warning" title="Could not load your lands">
              {landsError}
            </InlineAlert>
          ) : lands.length === 0 ? (
            <EmptyState
              icon={Sprout}
              title="No lands added yet"
              message="Add your fields to keep crop, area, and water details in one place."
              action={(
                <Link to="/farmer/lands" className="btn btn-primary btn-sm">
                  Add your first land
                </Link>
              )}
            />
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                {landsByCrop.map((land) => (
                  <div key={land.id} className="surface-inset p-4">
                    <div className="flex items-start justify-between gap-2">
                      <p className="truncate font-display text-sm font-semibold text-ink">{land.name}</p>
                      <Badge tone="success">{land.crop}</Badge>
                    </div>
                    <p className="mt-2 text-xs text-muted">{acresLabel(land.area_acres)}</p>
                    {land.location ? (
                      <p className="mt-1 flex items-center gap-1.5 text-xs text-muted">
                        <MapPin size={12} aria-hidden="true" /> {land.location}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
              <p className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <span>{lands.length} land{lands.length === 1 ? '' : 's'} saved</span>
                <Link to="/farmer/lands" className="font-semibold text-brand-600 hover:underline dark:text-brand-300">
                  View all details
                </Link>
              </p>
            </>
          )}
        </Card>
      </div>

      <div className="mt-5">
        <Card title="Words in plain language" subtitle="Short meanings for the words on this page" icon={BookOpen} tone="info">
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div className="flex items-start gap-2.5">
              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500/70" aria-hidden="true" />
              <div>
                <dt className="font-semibold text-ink">Soil moisture</dt>
                <dd className="text-xs leading-relaxed text-muted">How wet the soil is. A low number means the soil is dry.</dd>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500/70" aria-hidden="true" />
              <div>
                <dt className="font-semibold text-ink">Water tank check</dt>
                <dd className="text-xs leading-relaxed text-muted">A small switch in the tank tells the pump if there is enough water.</dd>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500/70" aria-hidden="true" />
              <div>
                <dt className="font-semibold text-ink">Automatic watering</dt>
                <dd className="text-xs leading-relaxed text-muted">The pump waters by itself when the soil gets dry and the water is safe to use.</dd>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500/70" aria-hidden="true" />
              <div>
                <dt className="font-semibold text-ink">Hand watering</dt>
                <dd className="text-xs leading-relaxed text-muted">You start the pump for a short time. It stops by itself when the time is over.</dd>
              </div>
            </div>
          </dl>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            <span className="flex items-center gap-2 text-xs text-muted">
              <ShieldCheck size={14} className="text-brand-500" aria-hidden="true" />
              The pump has safety rules that keep working even if this app closes.
            </span>
            <Link to="/farmer/help" className="text-xs font-semibold text-brand-600 hover:underline dark:text-brand-300">
              Open help
            </Link>
          </div>
        </Card>
      </div>

      <div className="mt-5">
        <FarmScene active={pumpOn} connected={connected} />
      </div>
    </div>
  );
}
