import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Bluetooth,
  BookOpen,
  CheckCircle2,
  CloudRain,
  Code2,
  Cpu,
  Database,
  Droplet,
  Droplets,
  FlaskConical,
  Gauge,
  Info,
  Layers,
  ShieldCheck,
  Terminal,
  Thermometer,
  Timer,
  Usb,
  Waves,
  Zap,
} from 'lucide-react';
import { useApp } from '../hooks/useApp.jsx';
import { Badge, Card, InlineAlert, PageIntro } from '../components/Ui.jsx';

const STACK = [
  { label: 'ESP32 Arduino framework', detail: 'C++ firmware, PlatformIO, JSON protocol, NVS persistence' },
  { label: 'Python 3.12 + FastAPI', detail: 'REST API, WebSockets, Pydantic validation' },
  { label: 'PySerial + Bleak', detail: 'USB Serial and Bluetooth Low Energy transports behind one interface' },
  { label: 'SQLite + SQLAlchemy', detail: 'Persistent readings, sessions, events, config, notifications, logs' },
  { label: 'React + Vite', detail: 'Single-page desktop-style control center' },
  { label: 'Tailwind CSS + Chart.js + Lucide', detail: 'Responsive light/dark UI, interactive charts, icons' },
];

const PAGES = [
  ['/', 'Home Dashboard'],
  ['/monitor', 'Live Sensor Monitoring'],
  ['/control', 'Irrigation Control'],
  ['/lands', 'Farm Lands'],
  ['/sensors', 'Sensor Configuration'],
  ['/connectivity', 'Device Connectivity'],
  ['/schedule', 'Irrigation Scheduling'],
  ['/analytics', 'Analytics and Reports'],
  ['/notifications', 'Notification Center'],
  ['/calibration', 'Calibration Settings'],
  ['/settings', 'General Settings'],
];

const DATA_TABLES = [
  ['Sensor readings', 'Timestamped soil, temperature, humidity, rain, water, flow, mode, pump state, source'],
  ['Irrigation sessions', 'Start/end, duration, trigger, mode, stop reason, water used, source, confirmation'],
  ['Pump activity', 'Every ON and OFF transition with reason, origin, mode, source'],
  ['Device configuration', 'Automatic rules, relay polarity, sensor pins, version and confirmation time'],
  ['Sensor calibration', 'Sensor metadata plus measured dry and wet soil references'],
  ['Irrigation schedules', 'Name, time, ISO weekdays, duration, enabled flag, device-sync flag'],
  ['Notifications', 'Severity, category, title, message, read state, source, dedupe key, extra data'],
  ['Application settings', 'Theme and other key/value preferences'],
  ['Error logs', 'Component, error code, message, timestamp'],
];

function StructureBlock() {
  return (
    <pre className="overflow-x-auto rounded-2xl border border-line bg-panel-2 p-4 font-mono text-[11.5px] leading-relaxed text-ink sm:text-xs">{`smart-irrigation/
├── frontend/            React + Vite + Tailwind UI
│   └── src/
│       ├── components/  shell, sidebar, UI primitives, toasts
│       ├── pages/       11 application pages
│       ├── dashboard/   stat cards, soil gauge, safety panel
│       ├── charts/      Chart.js setup + line/bar wrappers
│       ├── hooks/       app state/WebSocket + live history
│       ├── services/    API client + formatters
│       └── styles/      Tailwind layers (index.css)
├── backend/             FastAPI service
│   └── app/
│       ├── api/         REST routes + WebSocket
│       ├── communication/ shared transport, USB, BLE, simulator
│       ├── sensors/     calibration + pin-map validation
│       ├── database/    SQLAlchemy engine/session
│       ├── models/      ORM tables + protocol/API schemas
│       └── services/    telemetry, config, schedules, analytics, export
├── firmware/            ESP32 Arduino firmware (PlatformIO)
│   ├── include/         config, types, safety, sensors, protocol headers
│   └── src/             main, protocol, safety, sensors, BLE, NVS store
├── tests/               backend + protocol + simulation tests
├── docs/                architecture, wiring, troubleshooting, checklist
├── scripts/             Windows setup / run helpers
├── .env.example
└── README.md`}</pre>
  );
}

export default function About() {
  const { state } = useApp();
  const config = state.config;
  const sensors = config?.sensors || {};
  const relay = config?.relay || { gpio: 33, active_low: true };
  const auto = config?.auto || {};
  const calibrated = Boolean(config?.calibration?.soil?.calibrated);

  const hardware = [
    { icon: Droplet, label: 'Capacitive soil moisture sensor', pin: sensors.soil?.gpio != null ? `GPIO${sensors.soil.gpio}` : 'GPIO34', detail: 'Analog ADC1 input; percentage comes only from your recorded dry/wet calibration.' },
    { icon: Thermometer, label: 'DHT22 temperature & humidity', pin: sensors.dht22?.gpio != null ? `GPIO${sensors.dht22.gpio}` : 'GPIO27', detail: 'One digital data pin; requires a 4.7 kΩ–10 kΩ pull-up from DATA to 3.3 V.' },
    { icon: Waves, label: 'Float switch (low water)', pin: sensors.float?.gpio != null ? `GPIO${sensors.float.gpio}` : 'GPIO26', detail: 'Closed to GND when water is available; internal pull-up; LOW = water available.' },
    { icon: CloudRain, label: 'Rain detection module', pin: sensors.rain?.gpio != null ? `GPIO${sensors.rain.gpio}` : 'GPIO25', detail: 'Digital output; LOW = rain detected. Rain blocks automatic and scheduled irrigation.' },
    { icon: Gauge, label: 'Water flow sensor (optional)', pin: sensors.flow?.gpio != null ? `GPIO${sensors.flow.gpio}` : 'Not installed', detail: sensors.flow?.enabled ? `Enabled at ${sensors.flow.pulses_per_litre || 0} pulses/L.` : 'Not installed in the Plan A prototype. Enable only if physically wired.' },
    { icon: Zap, label: 'Relay module + DC pump', pin: `GPIO${relay.gpio ?? 33}`, detail: `Configured ${relay.active_low ? 'active LOW' : 'active HIGH'} (ON = GPIO ${relay.active_low ? 'LOW' : 'HIGH'}). Most relay boards are active LOW.` },
  ];

  return (
    <div>
      <PageIntro
        eyebrow="About project"
        title="ESP32 Smart Irrigation System"
        description="A complete college working prototype: ESP32 firmware, a local Python backend, and a desktop-style React control center for real hardware and a clearly separated simulation mode."
      />

      {/* Hero */}
      <section className="card relative mb-5 overflow-hidden border-brand-500/20 bg-gradient-to-br from-[#07130f] via-[#0b1b17] to-[#0a1b20] p-6 text-slate-100 sm:p-8">
        <div className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-brand-500/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 left-1/3 h-64 w-64 rounded-full bg-aqua-500/15 blur-3xl" />
        <div className="grid-pattern pointer-events-none absolute inset-0 opacity-40" aria-hidden="true" />
        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-400 via-brand-500 to-aqua-500 text-slate-950 shadow-glow">
                <Droplets size={25} strokeWidth={2.2} aria-hidden="true" />
              </span>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-emerald-200/70">College working prototype</p>
                <h2 className="font-display text-2xl font-semibold tracking-tight text-white sm:text-3xl">Smart Irrigation System</h2>
              </div>
            </div>
            <p className="mt-4 text-sm leading-relaxed text-emerald-50/75">
              The ESP32 owns critical pump safety: it reads the sensors, applies automatic rules and schedules locally, enforces runtime limits, latches emergency stop, and keeps protecting the pump even when the desktop application is disconnected. The app adds calibration, live monitoring, manual leases, analytics, alerts, and CSV reporting.
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-[11px] font-semibold text-emerald-100">Version 1.0.0</span>
              <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-[11px] font-semibold text-emerald-100">ESP32 DevKit V1 · 30-pin</span>
              <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-[11px] font-semibold text-emerald-100">USB Serial + BLE</span>
              <span className="rounded-full border border-brand-400/25 bg-brand-400/10 px-3 py-1.5 text-[11px] font-semibold text-brand-200">Local-first · offline history</span>
            </div>
          </div>
          <div className="grid shrink-0 grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-2">
            {[
              { icon: Cpu, label: 'Firmware', value: 'PlatformIO · Arduino' },
              { icon: Terminal, label: 'Backend', value: 'FastAPI · WebSockets' },
              { icon: Layers, label: 'Frontend', value: 'React · Vite · Tailwind' },
              { icon: Database, label: 'Database', value: 'SQLite · SQLAlchemy' },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.label} className="rounded-2xl border border-white/10 bg-white/[0.05] p-3.5 backdrop-blur">
                  <Icon size={17} className="text-brand-300" aria-hidden="true" />
                  <p className="mt-2 text-[10px] font-bold uppercase tracking-[0.12em] text-emerald-200/55">{item.label}</p>
                  <p className="mt-0.5 text-xs font-semibold text-emerald-50">{item.value}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <div className="grid gap-5 xl:grid-cols-12">
        <div className="space-y-5 xl:col-span-7">
          {/* Hardware */}
          <Card
            title="Hardware architecture"
            subtitle="Confirmed Plan A wiring for the ESP32 DevKit V1 30-pin prototype"
            icon={Cpu}
            tone="brand"
            action={<Badge tone={calibrated ? 'success' : 'warning'}>{calibrated ? 'Soil calibrated' : 'Soil not calibrated'}</Badge>}
          >
            <div className="space-y-2.5">
              {hardware.map((item) => {
                const Icon = item.icon;
                return (
                  <div key={item.label} className="surface-inset flex items-start gap-3 p-3.5">
                    <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand-500/12 text-brand-600 dark:text-brand-300">
                      <Icon size={16} aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[13px] font-semibold text-ink">{item.label}</p>
                        <span className="code-chip">{item.pin}</span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-muted">{item.detail}</p>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="mt-4 rounded-2xl border border-amber-500/25 bg-amber-500/[0.07] p-3.5">
              <p className="flex items-start gap-2 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
                <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  The DHT22 pull-up resistor was not confirmed during planning. Fit a 4.7 kΩ–10 kΩ resistor from DATA to 3.3 V if your DHT22 module does not already include one. Verify relay polarity and test with the pump power disconnected before connecting the pump. Full wiring and safety checks are in <span className="font-mono">docs/WIRING.md</span> and <span className="font-mono">docs/HARDWARE_CHECKLIST.md</span>.
                </span>
              </p>
            </div>
          </Card>

          {/* Connectivity & protocol */}
          <Card title="Connectivity and shared protocol" subtitle="One command and telemetry model over three transports" icon={Usb} tone="info">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="surface-inset p-3.5">
                <p className="flex items-center gap-2 text-xs font-semibold text-ink"><Usb size={15} className="text-brand-500" aria-hidden="true" /> USB Serial</p>
                <p className="mt-2 text-xs leading-relaxed text-muted">115200 baud, newline-framed JSON. The app detects ports, connects, reads telemetry, sends commands, and auto-reconnects to the same port.</p>
              </div>
              <div className="surface-inset p-3.5">
                <p className="flex items-center gap-2 text-xs font-semibold text-ink"><Bluetooth size={15} className="text-sky-500" aria-hidden="true" /> Bluetooth LE</p>
                <p className="mt-2 text-xs leading-relaxed text-muted">Nordic UART style service. 20-byte chunks, newline reassembly, notification stream, command writes, discovery scan, and auto-reconnect.</p>
              </div>
              <div className="surface-inset p-3.5">
                <p className="flex items-center gap-2 text-xs font-semibold text-ink"><FlaskConical size={15} className="text-amber-500" aria-hidden="true" /> Simulation</p>
                <p className="mt-2 text-xs leading-relaxed text-muted">A virtual ESP32 speaking the same JSON protocol and implementing the same safety rules, clearly marked and stored as simulation data.</p>
              </div>
            </div>
            <ul className="mt-4 space-y-2 text-xs leading-relaxed text-muted">
              <li className="flex items-start gap-2"><CheckCircle2 size={13} className="mt-0.5 shrink-0 text-brand-500" aria-hidden="true" /> Only one session can be active. Connecting another transport closes the current one first.</li>
              <li className="flex items-start gap-2"><CheckCircle2 size={13} className="mt-0.5 shrink-0 text-brand-500" aria-hidden="true" /> Every command carries an ID; the device de-duplicates repeats and returns an acknowledgement that the app waits for.</li>
              <li className="flex items-start gap-2"><CheckCircle2 size={13} className="mt-0.5 shrink-0 text-brand-500" aria-hidden="true" /> On connect, the app syncs time, pin configuration, calibration, automatic rules, and schedules to the device.</li>
            </ul>
          </Card>

          {/* Safety model */}
          <Card title="Safety model" subtitle="Critical pump safety lives on the ESP32, not in this browser tab" icon={ShieldCheck} tone="success">
            <div className="grid gap-2.5 sm:grid-cols-2">
              {[
                'Pump forced OFF before anything else at boot; relay OFF level uses the stored polarity.',
                `Maximum continuous pump runtime (${auto.max_runtime_s ?? 600}s default) stops and latches; reset is explicit.`,
                'Emergency stop forces the pump OFF and is stored in ESP32 flash memory across reconnects and resets.',
                'Low-water float switch blocks starts and stops a running pump immediately.',
                `Rain detected blocks automatic and scheduled starts and stops those runs; ${auto.manual_watchdog_s ?? 5}s watchdog stops manual runs on link loss.`,
                'Invalid, uncalibrated, or disabled safety sensors block starts; failed readings never trigger irrigation.',
                'Automatic mode uses hysteresis and a minimum off time to avoid rapid cycling.',
                'Duplicate command IDs return the original acknowledgement without repeating the action.',
              ].map((line) => (
                <div key={line} className="surface-inset flex items-start gap-2.5 p-3 text-xs leading-relaxed text-muted">
                  <ShieldCheck size={14} className="mt-0.5 shrink-0 text-brand-500" aria-hidden="true" />
                  <span>{line}</span>
                </div>
              ))}
            </div>
          </Card>

          {/* Software stack */}
          <Card title="Software stack" subtitle="Technologies used across the project" icon={Code2} tone="brand">
            <div className="grid gap-2.5 sm:grid-cols-2">
              {STACK.map((item) => (
                <div key={item.label} className="surface-inset p-3.5">
                  <p className="text-[13px] font-semibold text-ink">{item.label}</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted">{item.detail}</p>
                </div>
              ))}
            </div>
          </Card>

          {/* Structure */}
          <Card title="Project structure" subtitle="Editable source layout in VS Code" icon={Layers} tone="neutral">
            <StructureBlock />
          </Card>
        </div>

        <div className="space-y-5 xl:col-span-5">
          {/* Pages */}
          <Card title="Application pages" subtitle="All eleven pages included in this build" icon={BookOpen} tone="info">
            <div className="grid gap-1.5 sm:grid-cols-2">
              {PAGES.map(([path, label]) => (
                <Link
                  key={path}
                  to={path}
                  className="flex items-center justify-between gap-2 rounded-xl border border-transparent px-3 py-2.5 text-[13px] font-medium text-muted transition hover:border-line hover:bg-panel-2 hover:text-ink"
                >
                  <span>{label}</span>
                  <span className="font-mono text-[10px] text-muted/70">{path}</span>
                </Link>
              ))}
              <Link
                to="/about"
                className="flex items-center justify-between gap-2 rounded-xl border border-brand-400/30 bg-brand-500/10 px-3 py-2.5 text-[13px] font-semibold text-brand-700 transition hover:bg-brand-500/15 dark:text-brand-200"
              >
                <span>About Project</span>
                <span className="font-mono text-[10px] opacity-70">/about</span>
              </Link>
            </div>
          </Card>

          {/* Data storage */}
          <Card title="Database contents" subtitle="SQLite tables persisted between restarts" icon={Database} tone="success">
            <ul className="space-y-2.5">
              {DATA_TABLES.map(([name, detail]) => (
                <li key={name} className="flex items-start gap-2.5">
                  <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500/70" aria-hidden="true" />
                  <div>
                    <p className="text-xs font-semibold text-ink">{name}</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{detail}</p>
                  </div>
                </li>
              ))}
            </ul>
            <div className="mt-4">
              <InlineAlert tone="neutral" title="Simulation is never mixed with hardware">
                Every reading, session, pump event, and history row carries <span className="font-mono">source = hardware | simulation</span>. Analytics, reports, notifications, and CSV exports always filter to one source. Login and cloud services are not required; everything runs locally.
              </InlineAlert>
            </div>
          </Card>

          {/* Limitations */}
          <Card title="Known limitations and notes" subtitle="Important for the college prototype demonstration" icon={Info} tone="warning">
            <ul className="space-y-2.5 text-xs leading-relaxed text-muted">
              <li className="flex items-start gap-2"><Timer size={14} className="mt-0.5 shrink-0 text-amber-500" aria-hidden="true" /> The ESP32 has no battery-backed RTC. Schedules run locally but need the app to sync time after every ESP32 reboot. A dropped link does not remove already-received schedules.</li>
              <li className="flex items-start gap-2"><AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-500" aria-hidden="true" /> The optional pulse flow sensor is not installed in Plan A. Enable it only after confirming wiring and the sensor&apos;s exact pulses-per-litre value; otherwise water totals show as unavailable.</li>
              <li className="flex items-start gap-2"><AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-500" aria-hidden="true" /> Soil calibration must be recorded on the actual probe in the actual soil. The simulator&apos;s virtual endpoints (3500 dry / 1000 wet) are for testing only and are never treated as hardware calibration defaults.</li>
              <li className="flex items-start gap-2"><Info size={14} className="mt-0.5 shrink-0 text-sky-500" aria-hidden="true" /> Test firmware changes with the pump DC supply disconnected first, then with water. Never leave a pump running unattended without verified low-water and runtime protection.</li>
              <li className="flex items-start gap-2"><Info size={14} className="mt-0.5 shrink-0 text-sky-500" aria-hidden="true" /> BLE and USB use the same ESP32. Choose one active transport at a time in the app; the manager prevents conflicting sessions.</li>
            </ul>
          </Card>

          {/* Run & docs */}
          <Card title="Run and documentation" subtitle="Setup steps and troubleshooting guides" icon={Terminal} tone="brand">
            <div className="rounded-2xl border border-line bg-panel-2 p-4 font-mono text-[11.5px] leading-relaxed text-ink">
              <p className="text-muted"># from the smart-irrigation folder</p>
              <p>scripts\setup_windows.ps1</p>
              <p>scripts\run_app.ps1</p>
              <p className="mt-2 text-muted"># firmware upload (ESP32 on COM port)</p>
              <p>cd firmware</p>
              <p>..\.pio-venv\Scripts\platformio.exe run -t upload</p>
            </div>
            <ul className="mt-4 space-y-2 text-xs leading-relaxed text-muted">
              <li><span className="font-mono font-semibold text-ink">README.md</span> — overview, installation, run steps, simulation and hardware workflow.</li>
              <li><span className="font-mono font-semibold text-ink">docs/WIRING.md</span> — confirmed Plan A pin map, power wiring, relay and sensor notes.</li>
              <li><span className="font-mono font-semibold text-ink">docs/ARCHITECTURE.md</span> — transports, safety state machine, database and protocol design.</li>
              <li><span className="font-mono font-semibold text-ink">docs/TROUBLESHOOTING.md</span> — USB, BLE, calibration, firmware upload, and app issues.</li>
              <li><span className="font-mono font-semibold text-ink">docs/HARDWARE_CHECKLIST.md</span> — bench checklist before first powered pump run.</li>
            </ul>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link to="/connectivity" className="btn btn-primary btn-sm flex-1"><Usb size={14} aria-hidden="true" /> Connect device</Link>
              <Link to="/monitor" className="btn btn-secondary btn-sm flex-1"><Info size={14} aria-hidden="true" /> Open live monitoring</Link>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
