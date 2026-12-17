import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bluetooth,
  Bug,
  Cable,
  CheckCircle2,
  CloudRain,
  Droplet,
  FlaskConical,
  LoaderCircle,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Thermometer,
  Unplug,
  Usb,
  Waves,
  Wifi,
  Wind,
} from 'lucide-react';
import { api } from '../services/api.js';
import { useApp } from '../hooks/useApp.jsx';
import { formatDateTime, reasonLabel } from '../services/format.js';
import { Badge, Card, EmptyState, Field, InlineAlert, Modal, PageIntro, Toggle } from '../components/Ui.jsx';

const FAULT_KEYS = [
  { key: 'soil', label: 'Soil sensor', hint: 'Reports out-of-range / missing raw value' },
  { key: 'dht', label: 'DHT22', hint: 'Temperature and humidity reads fail' },
  { key: 'float', label: 'Float switch', hint: 'Low-water sensor fault' },
  { key: 'rain', label: 'Rain sensor', hint: 'Rain sensor fault' },
  { key: 'flow', label: 'Flow sensor', hint: 'Flow sensor fault (when enabled)' },
];

function transportLabel(connection) {
  if (!connection) return 'None';
  if (connection.simulated) return 'Built-in simulator';
  if (connection.transport === 'serial') return 'USB Serial';
  if (connection.transport === 'ble') return 'Bluetooth Low Energy';
  return connection.transport || 'None';
}

export default function Connectivity() {
  const { state, refresh, run, pushToast } = useApp();
  const connection = state.connection || {};
  const config = state.config;
  const simEnv = state.sim_environment;
  const connected = Boolean(connection.connected);
  const activeTransport = connected ? (connection.simulated ? 'simulation' : connection.transport) : null;

  const [ports, setPorts] = useState([]);
  const [portsLoaded, setPortsLoaded] = useState(false);
  const [scanningSerial, setScanningSerial] = useState(false);
  const [bleDevices, setBleDevices] = useState([]);
  const [hasScannedBle, setHasScannedBle] = useState(false);
  const [scanningBle, setScanningBle] = useState(false);
  const [busy, setBusy] = useState('');
  const [confirmSwitch, setConfirmSwitch] = useState(null);
  const [draft, setDraft] = useState({ soil_pct: 55, temperature_c: 24.5, humidity_pct: 52 });
  const [draftDirty, setDraftDirty] = useState(false);
  const [applyingEnv, setApplyingEnv] = useState(false);

  const loadPorts = async (announce = false) => {
    setScanningSerial(true);
    try {
      const result = await run('/api/connections/scan/serial', { method: 'POST' });
      if (result.ok) {
        setPorts(result.data?.ports || []);
        setPortsLoaded(true);
        if (announce) {
          const count = result.data?.ports?.length || 0;
          pushToast({
            tone: count ? 'info' : 'warning',
            title: count ? `${count} serial port${count === 1 ? '' : 's'} found` : 'No serial ports found',
            message: count ? 'Select the port that belongs to your ESP32 and connect.' : 'Connect the ESP32 by USB and check the cable and driver.',
          });
        }
      }
    } finally {
      setScanningSerial(false);
    }
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const data = await api('/api/connections/ports');
        if (active) {
          setPorts(data?.ports || []);
          setPortsLoaded(true);
        }
      } catch {
        if (active) setPortsLoaded(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Initialize environmental sliders once per simulation session (soil drifts continuously, so do not overwrite edits).
  useEffect(() => {
    if (simEnv) {
      setDraft({
        soil_pct: Number(simEnv.soil_pct ?? 55),
        temperature_c: Number(simEnv.temperature_c ?? 24.5),
        humidity_pct: Number(simEnv.humidity_pct ?? 52),
      });
      setDraftDirty(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection.session_id, Boolean(simEnv)]);

  const scanBle = async () => {
    setScanningBle(true);
    try {
      const result = await run('/api/connections/scan/ble', { method: 'POST' });
      if (result.ok) {
        setBleDevices(result.data?.devices || []);
        setHasScannedBle(true);
      }
    } finally {
      setScanningBle(false);
    }
  };

  const afterConnectionAction = async () => {
    try {
      await refresh();
    } catch {
      // provider banner shows backend state
    }
  };

  const perform = async (busyKey, path, body, title, successTone = 'success') => {
    setBusy(busyKey);
    setConfirmSwitch(null);
    try {
      const result = await run(path, { method: 'POST', body: body ?? {} });
      if (result.ok) {
        pushToast({ tone: successTone, title, message: result.data?.message || 'Done.' });
      }
      await afterConnectionAction();
      return result.ok;
    } finally {
      setBusy('');
    }
  };

  const guardSwitch = (description, action) => {
    if (connected) {
      setConfirmSwitch({ description, action });
    } else {
      action();
    }
  };

  const connectSerial = (port) => guardSwitch(
    `This closes the active ${transportLabel(connection)} session${connection.simulated ? '' : ` (${connection.port || connection.address || 'connected device'})`} and opens USB Serial on ${port.port}.`,
    () => perform(`serial:${port.port}`, '/api/connections/connect', { transport: 'serial', port: port.port }, `Connecting on ${port.port}`, 'success'),
  );

  const connectBle = (device) => guardSwitch(
    `This closes the active ${transportLabel(connection)} session and connects to ${device.name} (${device.address}) over Bluetooth Low Energy.`,
    () => perform(`ble:${device.address}`, '/api/connections/connect', { transport: 'ble', address: device.address }, `Connecting to ${device.name}`, 'success'),
  );

  const startSimulation = () => guardSwitch(
    `This closes the active ${transportLabel(connection)} session and starts the built-in simulated ESP32. Simulated readings are stored separately from hardware readings.`,
    () => perform('simulation:start', '/api/simulation/start', {}, 'Simulation started', 'warning'),
  );

  const disconnect = async () => {
    await perform('disconnect', '/api/connections/disconnect', {}, 'Disconnected', 'info');
  };

  const stopSimulation = async () => {
    await perform('simulation:stop', '/api/simulation/stop', {}, 'Simulation stopped', 'info');
  };

  const updateEnv = async (payload, title, silent = false) => {
    const result = await run('/api/simulation/environment', { method: 'PUT', body: payload });
    if (result.ok) {
      if (!silent) pushToast({ tone: 'info', title, message: 'Simulation environment updated (simulation only).' });
      try {
        await refresh();
      } catch {
        // ignore
      }
    }
    return result.ok;
  };

  const toggleEnv = async (payload, title) => {
    setBusy('env');
    try {
      await updateEnv(payload, title);
    } finally {
      setBusy('');
    }
  };

  const applyDraft = async () => {
    setApplyingEnv(true);
    try {
      const ok = await updateEnv({
        soil_pct: Number(draft.soil_pct),
        temperature_c: Number(draft.temperature_c),
        humidity_pct: Number(draft.humidity_pct),
      }, 'Environment values applied');
      if (ok) setDraftDirty(false);
    } finally {
      setApplyingEnv(false);
    }
  };

  const zeroEnv = () => {
    setDraft({
      soil_pct: Number(simEnv?.soil_pct ?? 55),
      temperature_c: Number(simEnv?.temperature_c ?? 24.5),
      humidity_pct: Number(simEnv?.humidity_pct ?? 52),
    });
    setDraftDirty(false);
  };

  const reconnecting = Boolean(connection.reconnecting);
  const connecting = Boolean(connection.connecting);

  return (
    <div>
      <PageIntro
        eyebrow="Device connectivity"
        title="Connect your ESP32 over USB, Bluetooth, or simulation"
        description="Only one control session can be active at a time. The app uses a shared transport interface, so live monitoring, settings sync, commands, and safety work identically over USB Serial, BLE, and the clearly labeled simulator."
        actions={(
          <Badge tone={connected ? (connection.simulated ? 'simulation' : 'success') : reconnecting || connecting ? 'warning' : 'neutral'} icon={Cable}>
            {connected ? `${transportLabel(connection)} active` : reconnecting ? 'Reconnecting…' : connecting ? 'Connecting…' : 'No active session'}
          </Badge>
        )}
      />

      {/* Active connection */}
      <Card
        className="mb-5"
        title="Active connection"
        subtitle="Current session, health, and automatic reconnection state"
        icon={Cable}
        tone={connected ? (connection.simulated ? 'warning' : 'success') : reconnecting || connecting ? 'warning' : 'neutral'}
        action={connected || reconnecting || connecting ? (
          <button type="button" onClick={disconnect} disabled={busy === 'disconnect'} className="btn btn-outline-danger btn-sm">
            <Unplug size={14} aria-hidden="true" />
            {busy === 'disconnect' ? 'Closing…' : reconnecting ? 'Stop reconnecting' : connection.simulated && connected ? 'Stop simulation' : connection.simulated ? 'Stop simulation' : 'Disconnect'}
          </button>
        ) : null}
      >
        {connected ? (
          <div className="grid gap-4 lg:grid-cols-4">
            <div className="surface-inset p-4 lg:col-span-2">
              <div className="flex items-start gap-3">
                <span className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${connection.simulated ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300' : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'}`}>
                  {connection.simulated ? <FlaskConical size={21} aria-hidden="true" />
                    : connection.transport === 'ble' ? <Bluetooth size={21} aria-hidden="true" />
                      : <Usb size={21} aria-hidden="true" />}
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-display text-lg font-semibold text-ink">{transportLabel(connection)}</p>
                    {connection.simulated ? <Badge tone="simulation">Simulation — not real hardware</Badge> : <Badge tone="success">Live hardware</Badge>}
                  </div>
                  <p className="mt-1 break-all text-sm text-muted">
                    {connection.simulated
                      ? 'Simulated ESP32 with virtual sensors and the same safety rules. Data is stored with source = simulation.'
                      : connection.transport === 'serial'
                        ? `${connection.port || 'Serial port'} at ${connection.baudrate || 115200} baud · newline-framed JSON`
                        : `${connection.device_name || 'ESP32 BLE device'} · ${connection.address || 'address unknown'}`}
                  </p>
                  <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
                    <span>Connected {connection.connected_at ? formatDateTime(connection.connected_at) : 'just now'}</span>
                    <span>Session #{connection.session_id ?? '--'}</span>
                    {!connection.simulated ? <span>Auto-reconnect enabled</span> : null}
                  </p>
                </div>
              </div>
            </div>
            <div className="surface-inset p-4">
              <p className="eyebrow">Device</p>
              <p className="mt-1.5 text-sm font-semibold text-ink">{state.device ? 'Telemetry flowing' : 'Waiting for first telemetry'}</p>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                {state.device
                  ? `Mode ${state.device.mode} · pump ${state.device.pump?.on ? 'ON' : 'OFF'} · sync ${state.sync?.in_progress ? 'in progress' : state.sync?.pending?.length ? 'pending' : 'complete'}`
                  : 'Settings sync starts automatically once the link opens.'}
              </p>
            </div>
            <div className="surface-inset p-4">
              <p className="eyebrow">Sync</p>
              <p className={`mt-1.5 text-sm font-semibold ${state.sync?.pending?.length ? 'text-amber-600 dark:text-amber-300' : 'text-emerald-600 dark:text-emerald-300'}`}>
                {state.sync?.in_progress ? 'Syncing settings…' : state.sync?.pending?.length ? 'Incomplete' : 'Settings synchronized'}
              </p>
              <p className="mt-1 break-words text-xs leading-relaxed text-muted">
                {state.sync?.message || 'Time, pins, calibration, automatic rules, and schedules are sent on connect.'}
                {state.sync?.pending?.length ? ` Pending: ${state.sync.pending.join(', ')}.` : ''}
              </p>
            </div>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-3">
            <div className="surface-inset flex items-start gap-3 p-4 md:col-span-2">
              <span className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${reconnecting || connecting ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300' : 'bg-panel text-muted'}`}>
                {reconnecting || connecting ? <LoaderCircle size={21} className="animate-spin" aria-hidden="true" /> : <Unplug size={21} aria-hidden="true" />}
              </span>
              <div>
                <p className="font-display text-lg font-semibold text-ink">
                  {reconnecting ? `Reconnecting — attempt ${connection.reconnect_attempt || 1}` : connecting ? 'Opening connection…' : 'No device is connected'}
                </p>
                <p className="mt-1 text-sm leading-relaxed text-muted">
                  {reconnecting
                    ? `The link was lost${connection.last_error ? ` (${connection.last_error})` : ''}. The app retries automatically${connection.reconnect_in_s != null ? ` in about ${Math.ceil(connection.reconnect_in_s)}s` : ''}. The ESP32 keeps local pump safety while disconnected.`
                    : 'Choose USB Serial for the ESP32, scan for BLE devices, or start simulation mode to test without hardware.'}
                </p>
                {connection.disconnected_at && !reconnecting ? (
                  <p className="mt-1.5 text-[11px] text-muted">Last disconnected {formatDateTime(connection.disconnected_at)}</p>
                ) : null}
              </div>
            </div>
            <div className="surface-inset p-4">
              <p className="eyebrow">Last known state</p>
              <p className="mt-1.5 text-sm font-semibold text-ink">{state.device ? `Pump ${state.device.pump?.on ? 'ON' : 'OFF'}` : 'No telemetry snapshot'}</p>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                {state.device ? reasonLabel(state.device.pump?.reason) : 'Connect a device to see live pump state.'}
              </p>
            </div>
          </div>
        )}

        {connection.last_error && (connected || reconnecting) ? (
          <p className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            Last link message: {connection.last_error}. Auto-reconnect keeps trying while the ESP32 is plugged in and powered.
          </p>
        ) : null}
        {!connected && connection.last_error && !reconnecting ? (
          <p className="mt-3 flex items-start gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-rose-700 dark:text-rose-300">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            Last error: {connection.last_error}
          </p>
        ) : null}

        <div className="mt-4 flex flex-wrap items-start justify-between gap-3 border-t border-line pt-4">
          <p className="flex max-w-2xl items-start gap-2 text-xs leading-relaxed text-muted">
            <ShieldCheck size={14} className="mt-0.5 shrink-0 text-brand-500/80" aria-hidden="true" />
            Only one session can control the ESP32 at a time. Disconnecting closes the control link: automatic and scheduled safety continue on the ESP32, and a manual pump run stops through the watchdog timeout.
          </p>
          {connected && !connection.simulated ? (
            <Badge tone="success" icon={CheckCircle2}>Auto-reconnect arm when link drops</Badge>
          ) : null}
        </div>
      </Card>

      <div className="mb-5 grid gap-4 lg:grid-cols-3">
        {/* USB Serial */}
        <Card
          title="USB Serial"
          subtitle="Detect serial ports and connect at 115200 baud"
          icon={Usb}
          tone="brand"
          action={(
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => loadPorts(true)} disabled={scanningSerial}>
              <RefreshCw size={13} className={scanningSerial ? 'animate-spin' : ''} aria-hidden="true" />
              {scanningSerial ? 'Scanning…' : 'Scan ports'}
            </button>
          )}
        >
          {!portsLoaded ? (
            <p className="flex items-center gap-2 text-sm text-muted"><LoaderCircle size={15} className="animate-spin" aria-hidden="true" /> Looking for serial ports…</p>
          ) : ports.length === 0 ? (
            <EmptyState
              icon={Usb}
              title="No serial ports detected"
              message="Connect the ESP32 with a data-capable USB cable. On Windows, install the USB-UART bridge driver (CP210x or CH340) if no port appears."
              action={<button type="button" className="btn btn-secondary btn-sm" onClick={() => loadPorts(true)} disabled={scanningSerial}><Search size={13} aria-hidden="true" /> Scan again</button>}
            />
          ) : (
            <ul className="space-y-2.5">
              {ports.map((port) => {
                const isActive = connected && !connection.simulated && connection.transport === 'serial' && connection.port === port.port;
                return (
                  <li key={port.port} className={`rounded-2xl border p-3.5 ${isActive ? 'border-emerald-500/35 bg-emerald-500/[0.07]' : 'border-line bg-panel-2'}`}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-mono text-sm font-bold text-ink">{port.port}</p>
                          {port.likely_esp32 ? <Badge tone="success">ESP32 likely</Badge> : <Badge tone="neutral">Other device</Badge>}
                          {isActive ? <Badge tone="success" icon={CheckCircle2}>Active</Badge> : null}
                        </div>
                        <p className="mt-1 break-words text-xs text-muted">{port.description || 'Serial device'}</p>
                        <p className="mt-0.5 break-all text-[11px] text-muted">
                          {port.manufacturer ? `${port.manufacturer} · ` : ''}
                          {port.vid || port.pid ? `VID ${port.vid || '----'}:PID ${port.pid || '----'}` : ''}
                          {!port.manufacturer && !port.vid && !port.pid && port.hwid ? port.hwid : ''}
                        </p>
                      </div>
                      {isActive ? null : (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm shrink-0"
                          disabled={Boolean(busy) || scanningSerial}
                          onClick={() => connectSerial(port)}
                        >
                          {busy === `serial:${port.port}` ? <LoaderCircle size={13} className="animate-spin" aria-hidden="true" /> : <Usb size={13} aria-hidden="true" />}
                          {busy === `serial:${port.port}` ? 'Connecting…' : activeTransport ? 'Switch to USB' : 'Connect'}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-4 text-[11px] leading-relaxed text-muted">
            The app sends newline-framed JSON commands at 115200 baud and parses telemetry, acknowledgements, and events. Close the Arduino IDE Serial Monitor and any other serial program before connecting.
          </p>
        </Card>

        {/* BLE */}
        <Card
          title="Bluetooth Low Energy"
          subtitle="Scan for nearby SmartIrrigation ESP32 devices"
          icon={Bluetooth}
          tone="info"
          action={(
            <button type="button" className="btn btn-secondary btn-sm" onClick={scanBle} disabled={scanningBle}>
              {scanningBle ? <LoaderCircle size={13} className="animate-spin" aria-hidden="true" /> : <Search size={13} aria-hidden="true" />}
              {scanningBle ? 'Scanning…' : hasScannedBle ? 'Scan again' : 'Scan for devices'}
            </button>
          )}
        >
          {scanningBle ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-line bg-panel-2/50 px-6 py-10 text-center">
              <LoaderCircle size={26} className="animate-spin text-sky-500" aria-hidden="true" />
              <p className="mt-3 text-sm font-semibold text-ink">Scanning for BLE advertisers…</p>
              <p className="mt-1 text-xs text-muted">Keep the ESP32 powered and within a few metres. Scanning can take several seconds.</p>
            </div>
          ) : !hasScannedBle ? (
            <EmptyState
              icon={Bluetooth}
              title="Scan to discover BLE devices"
              message="The ESP32 advertises as SmartIrrigation-ESP32 with the Nordic UART service UUID. Your computer needs a working Bluetooth adapter."
              action={<button type="button" className="btn btn-primary btn-sm" onClick={scanBle}><Search size={13} aria-hidden="true" /> Scan now</button>}
            />
          ) : bleDevices.length === 0 ? (
            <EmptyState
              icon={Bluetooth}
              title="No BLE devices found"
              message="Check that the ESP32 firmware is running, Bluetooth is enabled on this computer, and the board is in range. Then scan again."
              action={<button type="button" className="btn btn-secondary btn-sm" onClick={scanBle}><Search size={13} aria-hidden="true" /> Scan again</button>}
            />
          ) : (
            <ul className="space-y-2.5">
              {bleDevices.map((device) => {
                const isActive = connected && !connection.simulated && connection.transport === 'ble' && connection.address === device.address;
                return (
                  <li key={device.address} className={`rounded-2xl border p-3.5 ${isActive ? 'border-sky-500/35 bg-sky-500/[0.07]' : 'border-line bg-panel-2'}`}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-semibold text-ink">{device.name}</p>
                          {device.compatible ? <Badge tone="success">Compatible</Badge> : <Badge tone="neutral">Other BLE device</Badge>}
                          {isActive ? <Badge tone="success" icon={CheckCircle2}>Active</Badge> : null}
                        </div>
                        <p className="mt-1 font-mono text-xs text-muted">{device.address}</p>
                        <p className="mt-0.5 text-[11px] text-muted">
                          {device.rssi != null ? `Signal ${device.rssi} dBm` : 'Signal strength unavailable'}
                          {device.service_uuids?.length ? ` · ${device.service_uuids.length} service UUID${device.service_uuids.length === 1 ? '' : 's'}` : ''}
                        </p>
                      </div>
                      {isActive ? null : (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm shrink-0"
                          disabled={Boolean(busy) || scanningBle}
                          onClick={() => connectBle(device)}
                        >
                          {busy === `ble:${device.address}` ? <LoaderCircle size={13} className="animate-spin" aria-hidden="true" /> : <Bluetooth size={13} aria-hidden="true" />}
                          {busy === `ble:${device.address}` ? 'Connecting…' : activeTransport ? 'Switch to BLE' : 'Connect'}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-4 text-[11px] leading-relaxed text-muted">
            BLE uses the Nordic UART service UUIDs: service 6e400001-…, RX write 6e400002-…, TX notify 6e400003-…. JSON messages are chunked into 20-byte packets and reassembled by newline framing. A BLE connection can take a few seconds to stabilize.
          </p>
        </Card>

        {/* Simulation */}
        <Card
          title="Simulation mode"
          subtitle="Test every workflow without physical hardware"
          icon={FlaskConical}
          tone="warning"
          action={connected && connection.simulated ? <Badge tone="simulation">Simulation active</Badge> : <Badge tone="neutral">Simulation only</Badge>}
          className={connected && connection.simulated ? 'border-amber-500/40' : ''}
        >
          <div className="rounded-2xl border border-amber-500/25 bg-amber-500/[0.07] p-3.5">
            <p className="text-xs leading-relaxed text-amber-800 dark:text-amber-200">
              The simulator behaves like an ESP32 speaking the same JSON protocol, including pump safety, latches, watchdog, low-water, rain, and schedules. Its readings are marked <strong className="font-semibold">Simulation</strong> everywhere and are stored with <span className="font-mono">source = simulation</span>. They are never mixed with real hardware data.
            </p>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {connected && connection.simulated ? (
              <button type="button" onClick={stopSimulation} disabled={busy === 'simulation:stop'} className="btn btn-outline-danger btn-sm">
                <Square size={13} aria-hidden="true" />
                {busy === 'simulation:stop' ? 'Stopping…' : 'Stop simulation'}
              </button>
            ) : (
              <button type="button" onClick={startSimulation} disabled={busy === 'simulation:start'} className="btn btn-primary btn-sm">
                {busy === 'simulation:start' ? <LoaderCircle size={13} className="animate-spin" aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
                {busy === 'simulation:start' ? 'Starting…' : connected ? 'Switch to simulation' : 'Start simulation mode'}
              </button>
            )}
            {connected && !connection.simulated ? (
              <span className="self-center text-[11px] text-muted">Switching closes the real hardware link.</span>
            ) : null}
          </div>

          <ul className="mt-4 space-y-2 border-t border-line pt-4 text-xs leading-relaxed text-muted">
            <li className="flex items-start gap-2"><CheckCircle2 size={13} className="mt-0.5 shrink-0 text-brand-500" aria-hidden="true" /> Simulated soil dries about 0.2%/s when idle and wets about 1.5%/s while the pump runs.</li>
            <li className="flex items-start gap-2"><CheckCircle2 size={13} className="mt-0.5 shrink-0 text-brand-500" aria-hidden="true" /> Virtual soil ADC endpoints are 3500 (dry) and 1000 (wet). These are simulation-only and are not used as calibration defaults.</li>
            <li className="flex items-start gap-2"><CheckCircle2 size={13} className="mt-0.5 shrink-0 text-brand-500" aria-hidden="true" /> Use the environment controls below to force rain, low water, or sensor failures and watch the safety interlocks react.</li>
          </ul>
        </Card>
      </div>

      {/* Simulation environment */}
      {connected && connection.simulated ? (
        <Card
          title="Simulation environment controls"
          subtitle="Change the simulated world only. These controls have no effect on real hardware."
          icon={SlidersHorizontal}
          tone="warning"
          action={<Badge tone="simulation">Simulation only</Badge>}
        >
          <div className="grid gap-5 lg:grid-cols-3">
            <div className="surface-inset p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-2 text-xs font-semibold text-ink"><Droplet size={14} className="text-brand-500" aria-hidden="true" /> Soil moisture</p>
                <span className="font-mono text-sm font-semibold text-ink">{Number(draft.soil_pct).toFixed(1)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={0.5}
                value={Number(draft.soil_pct)}
                onChange={(event) => {
                  setDraft((previous) => ({ ...previous, soil_pct: Number(event.target.value) }));
                  setDraftDirty(true);
                }}
                className="mt-3 w-full"
                aria-label="Simulated soil moisture percentage"
              />
              <div className="mt-1 flex justify-between text-[10px] font-medium text-muted"><span>0% dry</span><span>100% wet</span></div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">Current simulated physics value: {simEnv ? Number(simEnv.soil_pct).toFixed(2) : '--'}%.</p>
            </div>
            <div className="surface-inset p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-2 text-xs font-semibold text-ink"><Thermometer size={14} className="text-amber-500" aria-hidden="true" /> Air temperature</p>
                <span className="font-mono text-sm font-semibold text-ink">{Number(draft.temperature_c).toFixed(1)} °C</span>
              </div>
              <input
                type="range"
                min={-10}
                max={50}
                step={0.5}
                value={Number(draft.temperature_c)}
                onChange={(event) => {
                  setDraft((previous) => ({ ...previous, temperature_c: Number(event.target.value) }));
                  setDraftDirty(true);
                }}
                className="mt-3 w-full"
                aria-label="Simulated air temperature in Celsius"
              />
              <div className="mt-1 flex justify-between text-[10px] font-medium text-muted"><span>-10 °C</span><span>50 °C</span></div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">Reported by the virtual DHT22.</p>
            </div>
            <div className="surface-inset p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-2 text-xs font-semibold text-ink"><Wind size={14} className="text-sky-500" aria-hidden="true" /> Air humidity</p>
                <span className="font-mono text-sm font-semibold text-ink">{Number(draft.humidity_pct).toFixed(0)}% RH</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={Number(draft.humidity_pct)}
                onChange={(event) => {
                  setDraft((previous) => ({ ...previous, humidity_pct: Number(event.target.value) }));
                  setDraftDirty(true);
                }}
                className="mt-3 w-full"
                aria-label="Simulated relative humidity percentage"
              />
              <div className="mt-1 flex justify-between text-[10px] font-medium text-muted"><span>0%</span><span>100%</span></div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">Reported by the virtual DHT22.</p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-primary btn-sm" onClick={applyDraft} disabled={applyingEnv || !draftDirty || Boolean(busy)}>
              {applyingEnv ? <LoaderCircle size={13} className="animate-spin" aria-hidden="true" /> : <SlidersHorizontal size={13} aria-hidden="true" />}
              {applyingEnv ? 'Applying…' : 'Apply environment values'}
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={zeroEnv} disabled={applyingEnv || !draftDirty}>
              Reset sliders to current simulation values
            </button>
           {draftDirty ? <span className="text-xs font-medium text-amber-600 dark:text-amber-300">Sliders changed — apply to update the simulator.</span> : null}
          </div>

          <div className="mt-5 grid gap-4 border-t border-line pt-5 lg:grid-cols-2">
            <div>
              <p className="mb-2 text-xs font-bold uppercase tracking-[0.12em] text-muted">Conditions</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="surface-inset flex items-center justify-between gap-3 p-3">
                  <div>
                    <p className="flex items-center gap-1.5 text-sm font-semibold text-ink"><CloudRain size={14} className="text-cyan-500" aria-hidden="true" /> Rain detected</p>
                    <p className="mt-0.5 text-[11px] text-muted">Blocks auto & scheduled runs</p>
                  </div>
                  <Toggle
                    checked={Boolean(simEnv?.rain)}
                    onChange={(next) => toggleEnv({ rain: next }, next ? 'Simulated rain detected' : 'Simulated rain cleared')}
                    disabled={busy === 'env'}
                    label="Simulate rain detected"
                  />
                </div>
                <div className="surface-inset flex items-center justify-between gap-3 p-3">
                  <div>
                    <p className="flex items-center gap-1.5 text-sm font-semibold text-ink"><Waves size={14} className="text-brand-500" aria-hidden="true" /> Tank has water</p>
                    <p className="mt-0.5 text-[11px] text-muted">OFF reports low water and blocks starts</p>
                  </div>
                  <Toggle
                    checked={Boolean(simEnv?.water_ok)}
                    onChange={(next) => toggleEnv({ water_ok: next }, next ? 'Simulated tank refilled' : 'Simulated low water')}
                    disabled={busy === 'env'}
                    label="Simulate water available in tank"
                  />
                </div>
              </div>
            </div>
            <div>
              <p className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.12em] text-muted"><Bug size={13} aria-hidden="true" /> Sensor fault injection</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {FAULT_KEYS.map((fault) => (
                  <div key={fault.key} className="surface-inset flex items-center justify-between gap-3 p-3">
                    <div>
                      <p className="text-sm font-semibold text-ink">{fault.label}</p>
                      <p className="mt-0.5 text-[11px] text-muted">{fault.hint}</p>
                    </div>
                    <Toggle
                      checked={Boolean(simEnv?.faults?.[fault.key])}
                      onChange={(next) => toggleEnv({ faults: { ...(simEnv?.faults || {}), [fault.key]: next } }, next ? `${fault.label} fault injected` : `${fault.label} fault cleared`)}
                      disabled={busy === 'env'}
                      label={`Simulate ${fault.label} fault`}
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
          <p className="mt-4 flex items-start gap-2 text-xs leading-relaxed text-muted">
            <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-500/90" aria-hidden="true" />
            Fault injection makes the affected sensor report an invalid reading. Use it to confirm that failed readings never trigger irrigation and that low-water, rain, and runtime protections respond correctly.
          </p>
        </Card>
      ) : null}

      {/* About transports / help */}
      <div className="mt-5 grid gap-3 lg:grid-cols-2">
        <InlineAlert tone="neutral" title="Troubleshooting checklist">
          <span className="flex flex-wrap items-center gap-2">
            <Wifi size={13} aria-hidden="true" />
            If no COM port appears, try another USB data cable, check Device Manager, and install the CP210x or CH340 driver. If BLE scanning finds nothing, confirm Bluetooth is enabled and the ESP32 is powered. The full guide is in docs/TROUBLESHOOTING.md.
          </span>
        </InlineAlert>
        <InlineAlert tone="neutral" title="What happens on a dropped link?">
          The ESP32 keeps automatic irrigation, rain skip, low-water protection, maximum runtime, latches, and emergency stop running locally. Manual pump runs rely on a lease and heartbeat watchdog, so they stop when the app link is lost. The app retries the same USB port or BLE address automatically.
        </InlineAlert>
      </div>

      <Modal
        open={Boolean(confirmSwitch)}
        onClose={() => setConfirmSwitch(null)}
        title="Switch the active control session?"
        subtitle="Only one transport can control the ESP32 at a time."
        footer={(
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirmSwitch(null)}>Keep current session</button>
            <button type="button" className="btn btn-primary" onClick={() => confirmSwitch?.action?.()}>Close current & switch</button>
          </>
        )}
      >
        <p className="text-sm leading-relaxed text-muted">{confirmSwitch?.description}</p>
        <p className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          Closing a live hardware session ends host control. The ESP32 keeps local pump safety; a manual run stops through the watchdog, while automatic and scheduled runs continue on the device.
        </p>
      </Modal>
    </div>
  );
}
