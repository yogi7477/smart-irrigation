import { useEffect, useState } from 'react';
import { Droplet, LoaderCircle, Power, RotateCcw, ShieldCheck, Waves, CloudRain } from 'lucide-react';
import { api } from '../services/api.js';
import { useApp } from '../hooks/useApp.jsx';
import { Badge, Card, InlineAlert, PageIntro } from '../components/Ui.jsx';
import { formatShortDuration } from '../services/format.js';

function pumpDetail(connected, device, pump, pumpOn) {
  if (!connected || !device) return 'The farm device is offline. Hand watering needs the device connection.';
  if (device.estop) return 'Emergency stop is on. Ask the farm admin to reset it before watering.';
  if (device.safety?.runtime_latched) return 'The pump reached its time limit. Ask the farm admin to reset it.';
  if (pumpOn) {
    if (device.mode === 'manual') return 'Hand watering is running. It stops by itself when the time is over, or tap Stop watering to finish now.';
    if (pump?.reason === 'soil_dry') return 'Automatic watering is running because the soil is dry.';
    if (pump?.reason === 'schedule') return 'Scheduled watering is running.';
    return 'The pump is watering automatically.';
  }
  const reason = pump?.reason;
  if (device.mode === 'manual') return 'Hand watering has finished. Automatic watering is not watching the soil right now.';
  if (reason === 'low_water') return 'The water tank is low, so the pump cannot start.';
  if (reason === 'rain_detected') return 'It is raining, so automatic watering is paused.';
  if (reason === 'soil_ok') return 'The soil has enough water. The pump is off and waiting.';
  if (reason === 'target_reached') return 'The soil has enough water now. The pump is off.';
  if (reason === 'schedule_complete') return 'Scheduled watering is finished.';
  return 'The pump is off and ready.';
}

export default function FarmerWatering() {
  const { state, pushToast, refresh } = useApp();
  const connection = state.connection || {};
  const device = state.device;
  const connected = Boolean(connection.connected);
  const pump = device?.pump;
  const safety = device?.safety || {};
  const readings = device?.readings || {};
  const water = readings.water_ok;
  const rain = readings.rain;
  const pumpOn = connected && Boolean(pump?.on);
  const mode = device?.mode;
  const estop = Boolean(device?.estop);
  const latched = Boolean(safety?.runtime_latched);
  const lowWater = Boolean(safety?.low_water);

  const maxRuntime = Number(state.config?.auto?.max_runtime_s) || 600;
  const presets = [1, 3, 5, 10].filter((minutes) => minutes * 60 <= Math.max(60, maxRuntime));
  const safePresets = presets.length ? presets : [1];
  const [minutes, setMinutes] = useState(safePresets.includes(5) ? 5 : safePresets[safePresets.length - 1]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!safePresets.includes(minutes)) setMinutes(safePresets[safePresets.length - 1]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maxRuntime]);

  let blockedReason = '';
  if (!connected) blockedReason = 'The farm device is offline. Ask the farm admin to connect it before using hand watering.';
  else if (!device) blockedReason = 'Wait a moment for the device to report its status.';
  else if (estop) blockedReason = 'Emergency stop is on. Ask the farm admin to reset it first.';
  else if (latched) blockedReason = 'The pump reached its time limit. Ask the farm admin to reset it first.';
  else if (lowWater || (water?.enabled && water?.ok && water.value === false)) blockedReason = 'The water tank is low. Fill it before starting the pump.';
  else if (water && !water.enabled) blockedReason = 'The water level sensor is switched off, so the pump cannot start. Ask the farm admin to check it.';
  else if (water && water.enabled && !water.ok) blockedReason = 'The water level sensor is not working, so the pump cannot start. Ask the farm admin to check it.';

  const canStart = connected && Boolean(device) && !pumpOn && !blockedReason;

  const runAction = async (action) => {
    if (busy) return;
    setBusy(action);
    setError('');
    try {
      const data = await api('/api/farmer/water', { method: 'POST', body: { action, minutes } });
      const title = action === 'start' ? 'Watering started' : action === 'stop' ? 'Watering stopped' : 'Automatic watering on';
      pushToast({ tone: 'success', title, message: data.message || 'Done.' });
      await refresh().catch(() => {});
    } catch (err) {
      const message = err.message || 'The watering action did not complete. Try again.';
      setError(message);
      pushToast({ tone: 'danger', title: 'Watering not changed', message });
    } finally {
      setBusy('');
    }
  };

  const tankText = (() => {
    if (!connected || !device) return 'Offline';
    if (!water?.enabled) return 'Sensor off';
    if (!water.ok) return 'Not working';
    return water.value ? 'Enough water' : 'Low water';
  })();
  const tankTone = !connected ? 'neutral' : !water?.enabled ? 'warning' : !water?.ok || !water.value ? 'danger' : 'success';
  const rainText = (() => {
    if (!connected || !device) return 'Offline';
    if (!rain?.enabled) return 'Sensor off';
    if (!rain.ok) return 'Not working';
    return rain.value ? 'It is raining' : 'No rain';
  })();
  const rainTone = !connected ? 'neutral' : !rain?.enabled ? 'warning' : !rain?.ok ? 'danger' : rain.value ? 'warning' : 'success';
  const stopBusy = busy === 'stop';
  const startBusy = busy === 'start';
  const autoBusy = busy === 'auto';

  return (
    <div>
      <PageIntro
        eyebrow="Watering"
        title="Water by hand"
        description="Choose a short time and start the pump. It stops by itself when the time is over, so you do not need to watch the clock."
      />

      {!connected ? (
        <div className="mb-5">
          <InlineAlert tone="info" title="The farm device is offline">
            Hand watering needs the device connection. Ask the farm admin to connect it.
          </InlineAlert>
        </div>
      ) : null}
      <div className="grid gap-5 xl:grid-cols-12">
        <Card className="xl:col-span-7" title="Pump control" subtitle="Start or stop water for the plants" icon={Power} tone={pumpOn ? 'brand' : 'neutral'}>
          <div className={`rounded-2xl border p-4 sm:p-5 ${
            pumpOn
              ? 'border-brand-400/35 bg-gradient-to-br from-brand-500/15 via-brand-500/5 to-transparent'
              : 'border-line bg-panel-2'
          }`}>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <span className={`relative flex h-14 w-14 items-center justify-center rounded-2xl ${
                  pumpOn ? 'bg-brand-500 text-slate-950 shadow-glow' : 'bg-panel text-muted'
                }`}>
                  {pumpOn ? <span className="absolute inset-0 animate-ripple rounded-2xl bg-brand-400/40" aria-hidden="true" /> : null}
                  <Power size={25} strokeWidth={2.2} className="relative" aria-hidden="true" />
                </span>
                <div>
                  <p className="eyebrow">Pump status</p>
                  <p className={`mt-1 font-display text-2xl font-semibold tracking-tight ${
                    pumpOn ? 'text-emerald-700 dark:text-emerald-300' : 'text-ink'
                  }`}>
                    {pumpOn ? 'Watering now' : connected ? 'Pump is off' : 'Offline'}
                  </p>
                </div>
              </div>
              {pumpOn && pump?.runtime_ms != null ? (
                <div className="text-right">
                  <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">Running for</p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-ink">{formatShortDuration(Math.floor((pump.runtime_ms || 0) / 1000))}</p>
                </div>
              ) : null}
            </div>
            <p className="mt-4 text-sm leading-relaxed text-muted">{pumpDetail(connected, device, pump, pumpOn)}</p>
          </div>

          {error ? (
            <p role="alert" className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium leading-relaxed text-rose-700 dark:text-rose-300">
              {error}
            </p>
          ) : null}

          {pumpOn && mode === 'manual' ? (
            <div className="mt-5">
              <button type="button" onClick={() => runAction('stop')} className="btn btn-danger w-full" disabled={Boolean(busy)}>
                {stopBusy ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <Power size={16} aria-hidden="true" />}
                {stopBusy ? 'Stopping…' : 'Stop watering'}
              </button>
              <p className="mt-2 text-center text-xs leading-relaxed text-muted">
                Stopping early turns automatic watering back on so the soil is watched again.
              </p>
            </div>
          ) : null}

          {pumpOn && mode !== 'manual' ? (
            <div className="mt-5">
              <InlineAlert tone="info" title="Automatic watering is running">
                It stops by itself when the time is over or when the soil has enough water. You do not need to do anything.
              </InlineAlert>
            </div>
          ) : null}

          {!pumpOn ? (
            <div className="mt-5">
              {mode === 'manual' && connected ? (
                <div className="mb-5 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4">
                  <p className="text-sm font-semibold text-amber-800 dark:text-amber-200">Automatic watering is off</p>
                  <p className="mt-1 text-xs leading-relaxed text-amber-800/85 dark:text-amber-100/80">
                    Hand watering has finished. Turn automatic watering back on so the system watches the soil again.
                  </p>
                  <button type="button" onClick={() => runAction('auto')} className="btn btn-secondary btn-sm mt-3" disabled={Boolean(busy) || estop || latched}>
                    {autoBusy ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true" /> : <RotateCcw size={14} aria-hidden="true" />}
                    {autoBusy ? 'Turning on…' : 'Turn automatic watering back on'}
                  </button>
                </div>
              ) : null}

              <fieldset disabled={Boolean(busy) || !canStart}>
                <legend className="label">How long should the pump run?</legend>
                <div className="grid grid-cols-4 gap-2">
                  {safePresets.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setMinutes(preset)}
                      aria-pressed={minutes === preset}
                      className={`rounded-xl border px-2 py-2.5 text-sm font-semibold transition ${
                        minutes === preset
                          ? 'border-brand-400/70 bg-brand-500/15 text-brand-700 dark:text-brand-200'
                          : 'border-line bg-panel-2 text-muted hover:border-brand-400/40 hover:text-ink'
                      } disabled:cursor-not-allowed disabled:opacity-50`}
                    >
                      {preset} min
                    </button>
                  ))}
                </div>
              </fieldset>
              <button
                type="button"
                onClick={() => runAction('start')}
                className="btn btn-primary mt-4 w-full"
                disabled={!canStart || Boolean(busy)}
              >
                {startBusy ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <Droplet size={16} aria-hidden="true" />}
                {startBusy ? 'Starting…' : `Start watering for ${minutes} minute${minutes === 1 ? '' : 's'}`}
              </button>
              {blockedReason ? (
                <p className="mt-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
                  {blockedReason}
                </p>
              ) : (
                <p className="mt-2 text-center text-xs leading-relaxed text-muted">
                  The pump stops by itself after {minutes} minute{minutes === 1 ? '' : 's'}. The farm limit is {formatShortDuration(maxRuntime)}.
                </p>
              )}
            </div>
          ) : null}
        </Card>

        <div className="space-y-5 xl:col-span-5">
          <Card title="Water and rain" subtitle="Safety checks before the pump can run" icon={Waves} tone="info">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-panel-2 px-3.5 py-3">
                <div className="flex items-center gap-2.5">
                  <Waves size={16} className="text-sky-500" aria-hidden="true" />
                  <span className="text-sm font-medium text-ink">Water tank</span>
                </div>
                <Badge tone={tankTone}>{tankText}</Badge>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-panel-2 px-3.5 py-3">
                <div className="flex items-center gap-2.5">
                  <CloudRain size={16} className="text-cyan-500" aria-hidden="true" />
                  <span className="text-sm font-medium text-ink">Rain</span>
                </div>
                <Badge tone={rainTone}>{rainText}</Badge>
              </div>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-muted">
              If the tank is low, the pump will not start. If it rains, automatic watering pauses.
            </p>
          </Card>

          <Card title="Good to know" subtitle="The pump has safety rules that work on its own" icon={ShieldCheck} tone="success">
            <ul className="space-y-2.5 text-xs leading-relaxed text-muted">
              <li className="flex items-start gap-2.5">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500/70" aria-hidden="true" />
                The pump stops by itself when the watering time is over.
              </li>
              <li className="flex items-start gap-2.5">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500/70" aria-hidden="true" />
                Low water or invalid sensors stop the pump safely.
              </li>
              <li className="flex items-start gap-2.5">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500/70" aria-hidden="true" />
                If the pump runs longer than its limit, it stops and stays off until the farm admin resets it.
              </li>
              <li className="flex items-start gap-2.5">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500/70" aria-hidden="true" />
                Emergency stop stays on until the farm admin resets it.
              </li>
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
