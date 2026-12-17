import { AlertTriangle, CheckCircle2, CircleSlash, MinusCircle, Power, ShieldAlert, ShieldCheck, Siren, TimerReset, Waves } from 'lucide-react';
import { useApp } from '../hooks/useApp.jsx';
import { errorLabel, MODE_LABELS, reasonLabel } from '../services/format.js';

function statusFor(tone) {
  if (tone === 'danger') return { Icon: ShieldAlert, wrap: 'bg-rose-500/12 text-rose-600 dark:text-rose-300' };
  if (tone === 'warning') return { Icon: AlertTriangle, wrap: 'bg-amber-500/12 text-amber-600 dark:text-amber-300' };
  if (tone === 'success') return { Icon: CheckCircle2, wrap: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-300' };
  if (tone === 'brand') return { Icon: ShieldCheck, wrap: 'bg-brand-500/12 text-brand-600 dark:text-brand-300' };
  return { Icon: CircleSlash, wrap: 'bg-panel-2 text-muted' };
}

/** Build the safety checklist from telemetry. Exported so other pages can reuse it. */
export function buildSafetyItems(device, connected, autoConfig = null) {
  if (!connected || !device) {
    return [
      { key: 'pump', label: 'Pump output', value: 'No live data', tone: 'neutral', detail: 'Connect the ESP32 or start simulation mode to see safety state.' },
      { key: 'water', label: 'Low-water interlock', value: 'Unknown', tone: 'neutral', detail: 'The float switch is checked locally on every start.' },
      { key: 'rain', label: 'Rain interlock', value: 'Unknown', tone: 'neutral', detail: 'Rain blocks automatic and scheduled irrigation.' },
      { key: 'estop', label: 'Emergency stop', value: 'Unknown', tone: 'neutral', detail: 'Emergency stop is latched in device memory.' },
      { key: 'runtime', label: 'Runtime guard', value: 'Unknown', tone: 'neutral', detail: 'Maximum pump runtime is enforced by the ESP32.' },
    ];
  }

  const readings = device.readings || {};
  const safety = device.safety || {};
  const pump = device.pump || {};
  const soil = readings.soil || {};
  const rain = readings.rain || {};
  const water = readings.water_ok || {};
  const maxRuntime = safety.max_runtime_s ?? 600;
  const threshold = Number(autoConfig?.soil_threshold_pct ?? 35);
  const hysteresis = Number(autoConfig?.hysteresis_pct ?? 5);
  const startPoint = Math.max(0, threshold - hysteresis);
  const items = [];

  // 1. Pump output
  let pumpDetail = reasonLabel(pump.reason);
  if (pump.on && pump.lease_remaining_ms != null) {
    pumpDetail = `${pumpDetail} · lease ${Math.ceil(pump.lease_remaining_ms / 1000)}s left`;
  } else if (device.estop) {
    pumpDetail = `${pumpDetail} · emergency stop active`;
  }
  items.push({
    key: 'pump',
    label: 'Pump output',
    value: pump.on ? 'RUNNING' : device.estop ? 'BLOCKED' : 'OFF',
    tone: pump.on ? 'brand' : device.estop ? 'danger' : 'neutral',
    detail: pumpDetail,
    Icon: Power,
  });

  // 2. Low-water interlock
  if (!water.enabled) {
    items.push({ key: 'water', label: 'Low-water interlock', value: 'Disabled', tone: 'warning', detail: 'Float switch is disabled; pump starts are blocked until it is enabled and valid.', Icon: Waves });
  } else if (!water.ok || water.value === null || water.value === undefined) {
    items.push({ key: 'water', label: 'Low-water interlock', value: 'Sensor invalid', tone: 'danger', detail: errorLabel(water.error) || 'The float switch reading is invalid; pump starts are blocked.', Icon: Waves });
  } else if (water.value) {
    items.push({ key: 'water', label: 'Low-water interlock', value: 'Water available', tone: 'success', detail: 'Float switch reports enough water in the tank.', Icon: Waves });
  } else {
    items.push({ key: 'water', label: 'Low-water interlock', value: 'LOW WATER', tone: 'danger', detail: 'Water level is low. Irrigation is blocked until the tank is refilled.', Icon: Waves });
  }

  // 3. Rain interlock
  if (!rain.enabled) {
    items.push({ key: 'rain', label: 'Rain interlock', value: 'Disabled', tone: 'warning', detail: 'Rain sensor is disabled. Automatic and scheduled irrigation are blocked until it is enabled and valid.', Icon: Waves });
  } else if (!rain.ok || rain.value === null || rain.value === undefined) {
    items.push({ key: 'rain', label: 'Rain interlock', value: 'Sensor invalid', tone: 'danger', detail: errorLabel(rain.error) || 'Rain state is unavailable; automatic and scheduled runs are blocked.', Icon: Waves });
  } else if (rain.value) {
    items.push({ key: 'rain', label: 'Rain interlock', value: 'Rain detected', tone: 'warning', detail: 'Automatic and scheduled irrigation is skipped while rain is detected.', Icon: Waves });
  } else {
    items.push({ key: 'rain', label: 'Rain interlock', value: 'No rain', tone: 'success', detail: 'Rain sensor is dry; watering is allowed when other checks pass.', Icon: Waves });
  }

  // 4. Soil sensor / automatic logic
  if (!soil.enabled) {
    items.push({ key: 'soil', label: 'Automatic control', value: 'Unavailable', tone: 'neutral', detail: 'Soil moisture sensor is disabled; automatic irrigation cannot run.', Icon: TimerReset });
  } else if (!soil.ok || soil.pct === null || soil.pct === undefined) {
    items.push({ key: 'soil', label: 'Automatic control', value: 'Sensor invalid', tone: 'danger', detail: errorLabel(soil.error) || 'Soil reading is invalid; irrigation will not start.', Icon: TimerReset });
  } else if (device.estop) {
    items.push({ key: 'soil', label: 'Automatic control', value: 'Blocked', tone: 'danger', detail: 'Emergency stop is active; automatic irrigation is blocked until it is cleared.', Icon: TimerReset });
  } else if (safety.runtime_latched || safety.runtime_limit_reached) {
    items.push({ key: 'soil', label: 'Automatic control', value: 'Blocked', tone: 'danger', detail: 'The runtime fault is latched; reset faults before automatic irrigation can run.', Icon: TimerReset });
  } else if (!rain.enabled || !rain.ok || !water.enabled || !water.ok) {
    items.push({ key: 'soil', label: 'Automatic control', value: 'Blocked', tone: 'warning', detail: 'Automatic mode needs an enabled, valid float switch and rain sensor. Check the interlocks above.', Icon: TimerReset });
  } else if (safety.auto_paused) {
    items.push({ key: 'soil', label: 'Automatic control', value: 'Paused', tone: 'warning', detail: 'Automatic mode is paused by the operator. Use Resume auto to continue.', Icon: TimerReset });
  } else if (device.mode === 'auto') {
    items.push({ key: 'soil', label: 'Automatic control', value: pump.on ? 'Watering' : 'Monitoring', tone: pump.on ? 'brand' : 'success', detail: pump.on ? `Soil at ${Number(soil.pct).toFixed(1)}%. The pump stops when soil reaches ${threshold}% or a safety stop occurs.` : `Soil at ${Number(soil.pct).toFixed(1)}%. Starts at or below ${startPoint}% (stop point ${threshold}% − hysteresis ${hysteresis}%) and stops at ${threshold}%.`, Icon: TimerReset });
  } else {
    items.push({ key: 'soil', label: 'Automatic control', value: 'Standby', tone: 'neutral', detail: `Device is in ${MODE_LABELS[device.mode] || device.mode} mode; automatic soil rules are not driving the pump.`, Icon: TimerReset });
  }

  // 5. Runtime guard
  if (safety.runtime_latched || safety.runtime_limit_reached) {
    items.push({ key: 'runtime', label: 'Runtime guard', value: 'Latched', tone: 'danger', detail: `Maximum runtime of ${maxRuntime}s was reached. Reset faults on the Irrigation Control page.`, Icon: TimerReset });
  } else {
    items.push({ key: 'runtime', label: 'Runtime guard', value: 'Armed', tone: 'success', detail: `The ESP32 stops the pump after ${maxRuntime}s of continuous runtime.`, Icon: TimerReset });
  }

  // 6. Emergency stop
  items.push({
    key: 'estop',
    label: 'Emergency stop',
    value: device.estop ? 'ACTIVE' : 'Clear',
    tone: device.estop ? 'danger' : 'success',
    detail: device.estop ? 'Pump is latched OFF. Clear it explicitly with Reset emergency stop after the hazard is removed.' : 'No emergency stop latched. It stays in effect across reconnects and resets.',
    Icon: Siren,
  });

  // 7. Invalid readings
  items.push({
    key: 'invalid',
    label: 'Sensor validity',
    value: safety.invalid_sensor ? 'Fault present' : 'All enabled sensors OK',
    tone: safety.invalid_sensor ? 'danger' : 'success',
    detail: safety.invalid_sensor ? 'An enabled sensor is returning an invalid reading. Failed readings can never trigger irrigation.' : 'Enabled sensors pass local validation checks.',
    Icon: CheckCircle2,
  });

  return items;
}

export default function SafetyPanel({ compact = false }) {
  const { state } = useApp();
  const connection = state?.connection;
  const items = buildSafetyItems(state?.device, Boolean(connection?.connected), state?.config?.auto);
  const list = compact ? items.slice(0, 5) : items;

  return (
    <div className="space-y-2">
      {list.map((item) => {
        const status = statusFor(item.tone);
        const Icon = item.Icon || status.Icon;
        return (
          <div key={item.key} className="surface-inset flex items-start gap-3 p-3 sm:px-3.5">
            <span className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${status.wrap}`}>
              <Icon size={16} aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <p className="text-[13px] font-semibold text-ink">{item.label}</p>
                <p className={`text-[11px] font-bold uppercase tracking-[0.08em] ${
                  item.tone === 'danger' ? 'text-rose-600 dark:text-rose-300'
                    : item.tone === 'warning' ? 'text-amber-600 dark:text-amber-300'
                      : item.tone === 'success' ? 'text-emerald-600 dark:text-emerald-300'
                        : item.tone === 'brand' ? 'text-brand-600 dark:text-brand-300'
                          : 'text-muted'
                }`}>
                  {item.value}
                </p>
              </div>
              {!compact ? <p className="mt-1 text-xs leading-relaxed text-muted">{item.detail}</p> : null}
            </div>
          </div>
        );
      })}
      {compact ? (
        <p className="flex items-center gap-1.5 pt-1 text-[11px] text-muted">
          <MinusCircle size={12} aria-hidden="true" />
          Full interlock detail is on the Irrigation Control page.
        </p>
      ) : null}
    </div>
  );
}
