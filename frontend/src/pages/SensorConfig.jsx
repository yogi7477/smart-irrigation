import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CloudRain,
  Droplet,
  FlaskConical,
  Gauge,
  Info,
  Lock,
  Save,
  SlidersHorizontal,
  Thermometer,
  Waves,
  Zap,
} from 'lucide-react';
import { useApp } from '../hooks/useApp.jsx';
import { errorLabel, formatDateTime, formatNumber } from '../services/format.js';
import { Badge, Card, Field, InlineAlert, PageIntro, Toggle } from '../components/Ui.jsx';

const OUTPUT_PINS = [4, 5, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33];
const INPUT_PINS = [...OUTPUT_PINS, 34, 35].sort((a, b) => a - b);
const ADC1_PINS = [32, 33, 34, 35, 36, 39];

const SENSOR_META = {
  soil: {
    icon: Droplet,
    tone: 'brand',
    role: 'Capacitive soil moisture sensor',
    pinHint: `Must be an ADC1 pin: ${ADC1_PINS.join(', ')}. GPIO34 is the Plan A default.`,
    description: 'Analog reading is converted to a percentage only after you record dry-soil and wet-soil calibration points. No universal calibration values are built in.',
  },
  dht22: {
    icon: Thermometer,
    tone: 'warning',
    role: 'DHT22 temperature and humidity sensor',
    pinHint: `Must be an output-capable GPIO: ${OUTPUT_PINS.join(', ')}. GPIO27 is the Plan A default.`,
    description: 'One data pin carries both temperature and humidity. Requires a 4.7 kΩ–10 kΩ pull-up resistor from DATA to 3.3 V.',
  },
  float: {
    icon: Waves,
    tone: 'info',
    role: 'Float switch for low-water detection',
    pinHint: `Must be an input-capable GPIO: ${INPUT_PINS.join(', ')}. GPIO26 is the Plan A default.`,
    description: 'Wired closed to GND when water is available and read with the internal pull-up (LOW = water available). Disabling it blocks pump starts for safety.',
  },
  rain: {
    icon: CloudRain,
    tone: 'info',
    role: 'Digital rain detection module',
    pinHint: `Must be an input-capable GPIO: ${INPUT_PINS.join(', ')}. GPIO25 is the Plan A default.`,
    description: 'LOW means rain detected (wet sensor board). Rain detected blocks automatic and scheduled irrigation, and stops an active automatic or scheduled run.',
  },
  flow: {
    icon: Gauge,
    tone: 'violet',
    role: 'Optional pulse water flow sensor',
    pinHint: `Must be an output-capable GPIO: ${OUTPUT_PINS.join(', ')}. Not installed in Plan A.`,
    description: 'Only enable this if a pulse flow sensor is physically wired. Enter the datasheet pulses-per-litre value for your exact sensor model.',
  },
};

function readingSummary(sensorId, readings) {
  if (!readings) return { value: '--', sub: 'No telemetry received yet', status: 'No data', tone: 'neutral', error: null };
  if (sensorId === 'soil') {
    const soil = readings.soil || {};
    return {
      value: soil.enabled ? (soil.ok && soil.pct != null ? `${formatNumber(soil.pct, 1)} %` : '--') : 'Disabled',
      sub: soil.enabled ? `Raw ADC ${soil.raw ?? '--'} · ${soil.gpio != null ? `GPIO${soil.gpio}` : 'no pin'}` : 'Sensor is not sampled',
      status: !soil.enabled ? 'Disabled' : soil.ok ? 'Valid' : 'Invalid',
      tone: !soil.enabled ? 'neutral' : soil.ok ? 'success' : 'danger',
      error: soil.enabled && !soil.ok ? (errorLabel(soil.error) || 'The soil reading is invalid.') : null,
    };
  }
  if (sensorId === 'dht22') {
    const temp = readings.temperature_c || {};
    const hum = readings.humidity_pct || {};
    const enabled = Boolean(temp.enabled || hum.enabled);
    const ok = Boolean(temp.ok && hum.ok);
    return {
      value: !enabled ? 'Disabled' : ok ? `${formatNumber(temp.value, 1)} °C · ${formatNumber(hum.value, 0)} %RH` : '--',
      sub: enabled ? `Temperature ${temp.ok ? 'OK' : 'failed'} · Humidity ${hum.ok ? 'OK' : 'failed'}` : 'Sensor is not sampled',
      status: !enabled ? 'Disabled' : ok ? 'Valid' : 'Invalid',
      tone: !enabled ? 'neutral' : ok ? 'success' : 'danger',
      error: enabled && !ok ? (errorLabel(temp.error || hum.error) || 'The DHT22 reading failed. Check power, data pin, and pull-up resistor.') : null,
    };
  }
  if (sensorId === 'float') {
    const water = readings.water_ok || {};
    return {
      value: !water.enabled ? 'Disabled' : water.ok ? (water.value ? 'Water available' : 'LOW WATER') : '--',
      sub: water.enabled ? `Float switch on ${water.gpio != null ? `GPIO${water.gpio}` : 'unassigned pin'}` : 'Sensor is not sampled',
      status: !water.enabled ? 'Disabled' : water.ok ? (water.value ? 'Tank OK' : 'Low water') : 'Invalid',
      tone: !water.enabled ? 'neutral' : !water.ok ? 'danger' : water.value ? 'success' : 'danger',
      error: water.enabled && !water.ok ? (errorLabel(water.error) || 'Float switch reading is invalid. Pump starts are blocked.') : null,
    };
  }
  if (sensorId === 'rain') {
    const rain = readings.rain || {};
    return {
      value: !rain.enabled ? 'Disabled' : rain.ok ? (rain.value ? 'Rain detected' : 'Dry') : '--',
      sub: rain.enabled ? `Digital sensor on ${rain.gpio != null ? `GPIO${rain.gpio}` : 'unassigned pin'}` : 'Sensor is not sampled',
      status: !rain.enabled ? 'Disabled' : rain.ok ? (rain.value ? 'Rain' : 'Valid') : 'Invalid',
      tone: !rain.enabled ? 'neutral' : !rain.ok ? 'danger' : rain.value ? 'warning' : 'success',
      error: rain.enabled && !rain.ok ? (errorLabel(rain.error) || 'Rain sensor reading is invalid.') : null,
    };
  }
  const flow = readings.flow || {};
  return {
    value: !flow.enabled ? 'Disabled' : flow.ok ? `${formatNumber(flow.value_lpm, 2)} L/min` : '--',
    sub: flow.enabled ? `Total ${formatNumber(flow.total_l, 2)} L · ${flow.gpio != null ? `GPIO${flow.gpio}` : 'no pin'}` : 'Optional sensor is not enabled',
    status: !flow.enabled ? 'Disabled' : flow.ok ? 'Valid' : 'Invalid',
    tone: !flow.enabled ? 'neutral' : flow.ok ? 'success' : 'danger',
    error: flow.enabled && !flow.ok ? (errorLabel(flow.error) || 'Flow sensor is enabled but not reporting a valid rate.') : null,
  };
}

function SensorCard({ sensorId, sensor, reading, saving, onToggle, onSave }) {
  const meta = SENSOR_META[sensorId];
  const Icon = meta.icon;
  const isFlow = sensorId === 'flow';
  const [gpio, setGpio] = useState(sensor.gpio != null ? String(sensor.gpio) : '');
  const [pulses, setPulses] = useState(sensor.pulses_per_litre != null ? String(sensor.pulses_per_litre) : '0');
  const savedKey = JSON.stringify({ gpio: sensor.gpio, pulses: sensor.pulses_per_litre });
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    setGpio(sensor.gpio != null ? String(sensor.gpio) : '');
    setPulses(sensor.pulses_per_litre != null ? String(sensor.pulses_per_litre) : '0');
    setDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);

  const summary = reading;
  const gpioNumber = gpio === '' ? null : Number(gpio);
  const gpioError = gpio !== '' && (!Number.isInteger(gpioNumber) || gpioNumber < 0 || gpioNumber > 39)
    ? 'GPIO must be a whole number between 0 and 39.'
    : !isFlow && gpio === '' ? 'GPIO is required for this sensor.' : '';
  const pulsesNumber = Number(pulses);
  const pulsesError = isFlow && pulses !== '' && (!Number.isInteger(pulsesNumber) || pulsesNumber < 0 || pulsesNumber > 1000000)
    ? 'Pulses per litre must be a whole number between 0 and 1,000,000.'
    : '';
  const canSave = dirty && !gpioError && !pulsesError && !saving;

  const changeGpio = (value) => {
    setGpio(value);
    setDirty(true);
  };
  const changePulses = (value) => {
    setPulses(value);
    setDirty(true);
  };

  const save = async () => {
    const payload = { gpio: gpioNumber };
    if (isFlow) payload.pulses_per_litre = pulses === '' ? 0 : Number(pulses);
    const ok = await onSave(sensorId, payload, sensor.label);
    if (ok) setDirty(false);
  };

  return (
    <Card
      title={sensor.label}
      subtitle={sensor.sensor_type || meta.role}
      icon={Icon}
      tone={meta.tone}
      action={(
        <div className="flex items-center gap-2">
          <span className={`text-[11px] font-bold uppercase tracking-[0.1em] ${sensor.enabled ? 'text-emerald-600 dark:text-emerald-300' : 'text-muted'}`}>
            {sensor.enabled ? 'Enabled' : 'Disabled'}
          </span>
          <Toggle
            checked={Boolean(sensor.enabled)}
            onChange={(next) => onToggle(sensorId, next, sensor.label)}
            disabled={saving}
            label={`Enable ${sensor.label}`}
          />
        </div>
      )}
    >
      <div className="surface-inset p-3.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="eyebrow">Current reading</p>
            <p className={`mt-1.5 font-display text-xl font-semibold leading-tight ${summary.status === 'Disabled' || summary.value === '--' ? 'text-muted' : summary.tone === 'danger' ? 'text-rose-600 dark:text-rose-300' : summary.tone === 'warning' ? 'text-amber-600 dark:text-amber-300' : 'text-ink'}`}>
              {summary.value}
            </p>
            <p className="mt-1 text-[11px] text-muted">{summary.sub}</p>
          </div>
          <Badge tone={summary.tone}>{summary.status}</Badge>
        </div>
        {summary.error ? (
          <p className="mt-3 flex items-start gap-1.5 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs font-medium leading-relaxed text-rose-700 dark:text-rose-300">
            <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
            {summary.error}
          </p>
        ) : null}
      </div>

      {sensorId === 'soil' ? (
        <div className="mt-4 rounded-2xl border border-line bg-panel-2 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-ink">
              <FlaskConical size={14} className="text-brand-500" aria-hidden="true" />
              Soil calibration
            </p>
            <Badge tone={sensor.calibrated ? 'success' : 'warning'}>{sensor.calibrated ? 'Calibrated' : 'Not calibrated'}</Badge>
          </div>
          {sensor.calibrated ? (
            <p className="mt-2 text-xs leading-relaxed text-muted">
              Dry reference <span className="font-mono font-semibold text-ink">{sensor.dry_raw}</span> · Wet reference <span className="font-mono font-semibold text-ink">{sensor.wet_raw}</span>
              {sensor.calibrated_at ? ` · saved ${formatDateTime(sensor.calibrated_at)}` : ''}
            </p>
          ) : (
            <p className="mt-2 text-xs leading-relaxed text-muted">Automatic irrigation stays blocked until dry-soil and wet-soil reference readings are recorded.</p>
          )}
          <Link to="/calibration" className="btn btn-secondary btn-sm mt-3">
            Open calibration wizard
          </Link>
        </div>
      ) : null}

      <div className="mt-4 grid gap-3 sm:grid-cols-[140px_1fr]">
        <Field label="GPIO pin" hint={isFlow ? 'Leave empty if not wired.' : undefined} htmlFor={`gpio-${sensorId}`}>
          <input
            id={`gpio-${sensorId}`}
            type="number"
            min={0}
            max={39}
            step={1}
            placeholder={isFlow ? 'not assigned' : 'e.g. 34'}
            value={gpio}
            onChange={(event) => changeGpio(event.target.value)}
            className="input font-mono"
          />
        </Field>
        {isFlow ? (
          <Field label="Pulses per litre" hint="Use the exact datasheet value for your flow sensor model." htmlFor="flow-pulses">
            <input
              id="flow-pulses"
              type="number"
              min={0}
              max={1000000}
              step={1}
              value={pulses}
              onChange={(event) => changePulses(event.target.value)}
              className="input font-mono"
            />
          </Field>
        ) : (
          <div className="flex items-end">
            <p className="w-full rounded-xl border border-line bg-panel-2 px-3.5 py-2.5 text-xs leading-relaxed text-muted">
              {meta.description}
            </p>
          </div>
        )}
      </div>
      {isFlow ? <p className="mt-2 text-xs leading-relaxed text-muted">{meta.description}</p> : null}
      <p className="mt-2.5 text-[11px] leading-relaxed text-muted">{meta.pinHint}</p>
      {gpioError ? <p className="mt-2 text-xs font-medium text-rose-600 dark:text-rose-300">{gpioError}</p> : null}
      {pulsesError ? <p className="mt-2 text-xs font-medium text-rose-600 dark:text-rose-300">{pulsesError}</p> : null}
      {isFlow && sensor.enabled && Number(sensor.pulses_per_litre) <= 0 ? (
        <p className="mt-2 flex items-start gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-300">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
          Flow sensor is enabled with pulses per litre = 0, so flow readings are invalid. Set the correct value or disable the sensor.
        </p>
      ) : null}

      <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-4">
        <p className="text-[11px] leading-relaxed text-muted">
          {sensor.updated_at ? `Last changed ${formatDateTime(sensor.updated_at)}` : 'Saved with the device configuration'}
        </p>
        <button type="button" className="btn btn-primary btn-sm shrink-0" onClick={save} disabled={!canSave}>
          <Save size={14} aria-hidden="true" />
          {saving ? 'Saving…' : 'Save pin'}
        </button>
      </div>
    </Card>
  );
}

export default function SensorConfig() {
  const { state, run, pushToast } = useApp();
  const config = state.config;
  const readings = state.device?.readings;
  const connection = state.connection || {};
  const sensors = config?.sensors || {};
  const relay = config?.relay || { gpio: 33, active_low: true };

  const [savingId, setSavingId] = useState('');
  const [relayGpio, setRelayGpio] = useState(String(relay.gpio ?? 33));
  const [relayActiveLow, setRelayActiveLow] = useState(Boolean(relay.active_low));
  const [relayDirty, setRelayDirty] = useState(false);
  const [savingRelay, setSavingRelay] = useState(false);
  const relayKey = JSON.stringify({ gpio: relay.gpio, active_low: relay.active_low });

  useEffect(() => {
    setRelayGpio(String(relay.gpio ?? 33));
    setRelayActiveLow(Boolean(relay.active_low));
    setRelayDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [relayKey]);

  const toastSave = (label, data) => {
    const synced = data?.synced !== false;
    pushToast({
      tone: synced ? 'success' : 'warning',
      title: `${label} updated`,
      message: data?.message || (synced ? 'Applied on the device.' : 'Saved locally. It will sync on the next connection.'),
    });
  };

  const updateSensor = async (sensorId, body, label) => {
    setSavingId(sensorId);
    try {
      const result = await run(`/api/sensors/${sensorId}`, { method: 'PUT', body });
      if (result.ok) {
        toastSave(label, result.data);
        return true;
      }
      return false;
    } finally {
      setSavingId('');
    }
  };

  const saveRelay = async () => {
    setSavingRelay(true);
    try {
      const result = await run('/api/config/relay', {
        method: 'PUT',
        body: { gpio: Number(relayGpio), active_low: Boolean(relayActiveLow) },
      });
      if (result.ok) {
        setRelayDirty(false);
        toastSave('Relay output', result.data);
      }
    } finally {
      setSavingRelay(false);
    }
  };

  const relayGpioNumber = relayGpio === '' ? null : Number(relayGpio);
  const relayError = relayGpio === '' || !Number.isInteger(relayGpioNumber) || relayGpioNumber < 0 || relayGpioNumber > 39
    ? 'Relay GPIO must be a whole number between 0 and 39.'
    : '';
  const relaySaveDisabled = !relayDirty || Boolean(relayError) || savingRelay;
  const offLevel = relayActiveLow ? 'HIGH' : 'LOW';
  const onLevel = relayActiveLow ? 'LOW' : 'HIGH';

  return (
    <div>
      <PageIntro
        eyebrow="Sensor configuration"
        title="Configure sensors, pins, and the relay output"
        description="Each change is validated against safe ESP32 pins and pin conflicts, saved in SQLite, and sent to the device over the active link. If no device is connected for hardware, changes are saved locally and synced on the next connection."
        actions={(
          <Badge tone={connection.connected ? (connection.simulated ? 'simulation' : 'success') : 'neutral'}>
            {connection.connected ? (connection.simulated ? 'Editing simulated device' : 'Synced with hardware') : 'Saved locally (no device)'}
          </Badge>
        )}
      />

      <div className="mb-6 grid gap-3 lg:grid-cols-2">
        <InlineAlert tone="info" title="Only safe pins are accepted">
          Pin validation rejects boot-strapping, flash, and UART pins, input-only pins where an output is needed, and any GPIO used twice. The firmware repeats the same checks before applying a configuration.
        </InlineAlert>
        <InlineAlert tone="warning" title="Sensor enable/disable affects safety">
          Disabling the float switch blocks all pump starts. Disabling the soil sensor blocks automatic mode. Disabling the rain sensor blocks automatic and scheduled irrigation (manual starts still need a valid float switch). Invalid readings never trigger irrigation.
        </InlineAlert>
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        {['soil', 'dht22', 'float', 'rain', 'flow'].map((sensorId) => {
          const sensor = sensors[sensorId];
          if (!sensor) return null;
          return (
            <SensorCard
              key={sensorId}
              sensorId={sensorId}
              sensor={sensor}
              reading={readingSummary(sensorId, readings)}
              saving={savingId === sensorId}
              onToggle={(id, next, label) => updateSensor(id, { enabled: next }, label)}
              onSave={(id, payload, label) => updateSensor(id, payload, label)}
            />
          );
        })}

        {/* Relay output card */}
        <Card
          title="Pump relay output"
          subtitle="Relay module control pin and active polarity"
          icon={Zap}
          tone="rose"
          action={<Badge tone="danger">Safety critical</Badge>}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Relay GPIO" hint={`Output-capable pins only: ${OUTPUT_PINS.join(', ')}.`} htmlFor="relay-gpio">
              <input
                id="relay-gpio"
                type="number"
                min={0}
                max={39}
                step={1}
                value={relayGpio}
                onChange={(event) => {
                  setRelayGpio(event.target.value);
                  setRelayDirty(true);
                }}
                className="input font-mono"
              />
            </Field>
            <div>
              <span className="label">Relay polarity</span>
              <div className="surface-inset flex items-center justify-between gap-3 p-3">
                <div>
                  <p className="text-sm font-semibold text-ink">Active LOW relay</p>
                  <p className="mt-0.5 text-[11px] text-muted">ON = GPIO {onLevel} · OFF = GPIO {offLevel}</p>
                </div>
                <Toggle
                  checked={relayActiveLow}
                  onChange={(next) => {
                    setRelayActiveLow(next);
                    setRelayDirty(true);
                  }}
                  disabled={savingRelay}
                  label="Active LOW relay output"
                />
              </div>
            </div>
          </div>
          {relayError ? <p className="mt-2 text-xs font-medium text-rose-600 dark:text-rose-300">{relayError}</p> : null}

          <div className="mt-4 rounded-2xl border border-amber-500/25 bg-amber-500/[0.07] p-3.5">
            <p className="flex items-start gap-2 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>
                Most relay modules are active LOW: a LOW input energizes the coil. The firmware drives the relay OFF before loading saved settings at boot and whenever the configuration changes. Confirm your relay module&apos;s trigger polarity before changing this setting, and never change the relay pin while the pump is running unless you can see the output.
              </span>
            </p>
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-muted">
            Boot-safe behavior uses the stored polarity. If the stored polarity does not match your relay board, the relay input may be energized briefly at boot. Verify with a dry test (pump disconnected or powered separately) first.
          </p>

          <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-4">
            <p className="text-[11px] leading-relaxed text-muted">
              Current: GPIO{relay.gpio} · {relay.active_low ? 'active LOW' : 'active HIGH'} · OFF = GPIO {relay.active_low ? 'HIGH' : 'LOW'}
            </p>
            <button type="button" className="btn btn-primary btn-sm shrink-0" onClick={saveRelay} disabled={relaySaveDisabled}>
              <Save size={14} aria-hidden="true" />
              {savingRelay ? 'Saving…' : 'Save relay'}
            </button>
          </div>
        </Card>
      </div>

      <div className="mt-5 grid gap-3 lg:grid-cols-2">
        <InlineAlert tone="neutral" title="GPIO changes take effect after validation">
          The backend checks the complete pin map (relay, soil, DHT22, float, rain, flow) for conflicts and pin roles before saving. The ESP32 validates again and rejects unsafe configurations; rejected changes are rolled back in the app.
        </InlineAlert>
        <InlineAlert tone="neutral" title="Real hardware still needs physical verification">
          <span className="flex flex-wrap items-center gap-2">
            <Lock size={13} aria-hidden="true" />
            After editing pins, check the wiring guide and test each sensor in Live Monitoring before relying on automatic irrigation.
            <Link to="/monitor" className="font-semibold text-brand-700 underline-offset-2 hover:underline dark:text-brand-300">Open Live Monitoring</Link>
          </span>
        </InlineAlert>
      </div>

      {!connection.connected ? (
        <p className="mt-4 flex items-center gap-2 text-xs text-muted">
          <Info size={14} aria-hidden="true" />
          No live device is connected right now, so current readings and sync confirmations are unavailable until you connect the ESP32 or start simulation mode.
        </p>
      ) : null}
    </div>
  );
}
