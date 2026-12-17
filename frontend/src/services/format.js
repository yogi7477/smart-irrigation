/** Display helpers shared by pages. All timestamps from the API are UTC ISO strings. */

export const SOURCE_LABELS = {
  hardware: 'Real hardware',
  simulation: 'Simulation',
  system: 'System',
};

export function sourceOf(state) {
  return state?.live_source || state?.telemetry_source || 'hardware';
}

export function formatNumber(value, digits = 1, fallback = '--') {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return fallback;
  return Number(value).toFixed(digits);
}

export function formatDuration(seconds, fallback = '--') {
  if (seconds === null || seconds === undefined || Number.isNaN(Number(seconds))) return fallback;
  const total = Math.max(0, Math.round(Number(seconds)));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) return `${hours}h ${minutes}m ${secs}s`;
  if (minutes > 0) return `${minutes}m ${secs}s`;
  return `${secs}s`;
}

export function formatShortDuration(seconds) {
  const rounded = Math.round(Number(seconds || 0));
  if (rounded < 60) return `${rounded}s`;
  const minutes = Math.floor(rounded / 60);
  const secs = rounded % 60;
  if (minutes < 60) return secs ? `${minutes}m ${secs}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

export function formatDateTime(iso, { year = false } = {}) {
  if (!iso) return '--';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '--';
  const options = {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  };
  if (year) options.year = 'numeric';
  return new Intl.DateTimeFormat(undefined, options).format(date);
}

export function formatTime(iso) {
  if (!iso) return '--';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '--';
  return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(date);
}

export function formatShortTime(iso) {
  if (!iso) return '--';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '--';
  return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(date);
}

export function timeAgo(iso) {
  if (!iso) return 'never';
  const ms = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(ms)) return 'unknown';
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export const MODE_LABELS = {
  auto: 'Automatic',
  manual: 'Manual',
  scheduled: 'Scheduled',
};

export const MODE_DESCRIPTIONS = {
  auto: 'Run locally from calibrated soil moisture: starts at or below threshold − hysteresis and stops at the threshold, with rain and low-water protection.',
  manual: 'Start the pump with a timed lease. It stops automatically on expiry, low water, or link loss.',
  scheduled: 'Run local schedules stored on the ESP32. Each run stops at its duration or on any safety trip.',
};

export const REASON_LABELS = {
  boot: 'Pump is OFF after startup',
  soil_ok: 'Waiting for soil to dry',
  soil_dry: 'Soil moisture is below the start point',
  manual_start: 'Manual start',
  schedule: 'Scheduled run',
  manual_stop: 'Stopped by the operator',
  operator_stop: 'Automatic irrigation paused by the operator',
  lease_expired: 'Manual run lease expired',
  watchdog: 'Communication watchdog timeout',
  target_reached: 'Soil moisture target reached',
  low_water: 'Low water level',
  rain_detected: 'Rain detected',
  invalid_sensor: 'A required sensor reading is invalid',
  safety_sensor_disabled: 'A required safety sensor is disabled',
  runtime_limit: 'Maximum pump runtime reached',
  estop: 'Emergency stop active',
  mode_changed: 'Operating mode changed',
  schedule_complete: 'Schedule duration complete',
  schedule_stopped: 'Schedule run stopped by the operator',
  schedule_cancelled: 'Schedule was changed or disabled',
  link_lost: 'Device link was lost',
  config_changed: 'Configuration changed; pump stopped safely',
  simulation_stopped: 'Simulation stopped',
  unknown_after_disconnect: 'Stopped while the link was down (end time not confirmed)',
  state_resync: 'Stale session resynchronized',
  unknown: 'Unknown',
};

export function reasonLabel(reason) {
  if (!reason) return 'Unknown';
  return REASON_LABELS[reason] || String(reason).replace(/_/g, ' ');
}

export const ERROR_LABELS = {
  disabled: 'Sensor is disabled',
  uncalibrated: 'Needs dry and wet calibration',
  out_of_range: 'Reading is out of range (check wiring)',
  dht_read_failed: 'DHT22 read failed (check data pin and pull-up)',
  sensor_fault: 'Sensor fault (check wiring)',
  unconfigured: 'Sensor is enabled but not configured',
  no_reading: 'Waiting for the first reading',
};

export function errorLabel(code) {
  if (!code) return '';
  return ERROR_LABELS[code] || String(code).replace(/_/g, ' ');
}

export function triggerLabel(trigger) {
  const labels = { auto: 'Automatic', manual: 'Manual', schedule: 'Schedule', unknown: 'Unknown' };
  return labels[trigger] || trigger || 'Unknown';
}

export const DAY_LABELS = {
  1: 'Mon',
  2: 'Tue',
  3: 'Wed',
  4: 'Thu',
  5: 'Fri',
  6: 'Sat',
  7: 'Sun',
};

export function compactDays(days) {
  if (!Array.isArray(days) || days.length === 0) return 'No days';
  return days.map((day) => DAY_LABELS[day] || day).join(', ');
}

/** ISO weekday 1=Mon..7=Sun for a JS Date. */
export function isoWeekday(date) {
  return ((date.getDay() + 6) % 7) + 1;
}

/** Local next run for a schedule (UI preview only; the ESP32 executes schedules). */
export function nextRunForSchedule(schedule, from = new Date()) {
  if (!schedule?.enabled || !Array.isArray(schedule.days) || schedule.days.length === 0) return null;
  const [hour, minute] = schedule.start_time.split(':').map(Number);
  for (let offset = 0; offset < 8; offset += 1) {
    const candidate = new Date(from);
    candidate.setDate(from.getDate() + offset);
    candidate.setHours(hour, minute, 0, 0);
    if (schedule.days.includes(isoWeekday(candidate)) && candidate > from) {
      return candidate;
    }
  }
  return null;
}

/** Server-side settings validation mirrors these limits; used for input hints only. */
export const AUTO_LIMITS = {
  threshold: { min: 5, max: 95 },
  hysteresis: { min: 1, max: 30 },
  maxRuntime: { min: 5, max: 3600 },
  minOff: { min: 0, max: 3600 },
  watchdog: { min: 3, max: 60 },
};
