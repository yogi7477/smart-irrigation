import { Bluetooth, Cable, FlaskConical, LoaderCircle, RefreshCw, Unplug, Usb } from 'lucide-react';
import { useApp } from '../hooks/useApp.jsx';

export function connectionPillModel(connection) {
  if (!connection) return { tone: 'neutral', label: 'Not connected', Icon: Unplug };
  if (connection.connected) {
    if (connection.simulated) return { tone: 'simulation', label: 'Simulation mode', Icon: FlaskConical };
    if (connection.transport === 'ble') {
      const name = connection.device_name || connection.address;
      return { tone: 'info', label: name ? `BLE · ${name}` : 'Bluetooth LE', Icon: Bluetooth };
    }
    return { tone: 'success', label: connection.port ? `USB Serial · ${connection.port}` : 'USB Serial', Icon: Usb };
  }
  if (connection.connecting) return { tone: 'warning', label: 'Connecting…', Icon: LoaderCircle, spin: true };
  if (connection.reconnecting) {
    const attempt = connection.reconnect_attempt ? ` #${connection.reconnect_attempt}` : '';
    const wait = connection.reconnect_in_s != null ? ` · retry in ${Math.max(1, Math.ceil(connection.reconnect_in_s))}s` : '';
    return { tone: 'warning', label: `Reconnecting${attempt}${wait}`, Icon: RefreshCw, spin: true };
  }
  return { tone: 'neutral', label: 'Not connected', Icon: Cable };
}

const TONE_CLASSES = {
  success: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  info: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  warning: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  simulation: 'border-amber-500/35 bg-amber-400/15 text-amber-800 dark:text-amber-200',
  neutral: 'border-line bg-panel-2 text-muted',
};

export default function ConnectionPill({ compact = false }) {
  const { state } = useApp();
  const model = connectionPillModel(state?.connection);
  const Icon = model.Icon;
  const label = compact && model.label.length > 26 ? `${model.label.slice(0, 23)}…` : model.label;
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold ${TONE_CLASSES[model.tone] || TONE_CLASSES.neutral}`}
      title={model.label}
    >
      <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
        {model.tone === 'success' || model.tone === 'info' || model.tone === 'simulation' ? (
          <span className={`absolute inline-flex h-full w-full rounded-full opacity-60 ${model.tone === 'simulation' ? 'bg-amber-400' : model.tone === 'info' ? 'bg-sky-400' : 'bg-emerald-400'} animate-ripple`} />
        ) : null}
        <span className={`relative inline-flex h-2 w-2 rounded-full ${model.tone === 'success' ? 'bg-emerald-400' : model.tone === 'info' ? 'bg-sky-400' : model.tone === 'simulation' ? 'bg-amber-400' : model.tone === 'warning' ? 'bg-amber-400' : 'bg-slate-400'}`} />
      </span>
      <Icon size={13} className={model.spin ? 'animate-spin' : ''} aria-hidden="true" />
      <span className="truncate">{label}</span>
    </span>
  );
}
