import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Circle,
  Droplet,
  FlaskConical,
  Info,
  LoaderCircle,
  RadioTower,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useApp } from '../hooks/useApp.jsx';
import { formatDateTime, formatNumber, formatTime, SOURCE_LABELS } from '../services/format.js';
import { Badge, Card, InlineAlert, Modal, PageIntro } from '../components/Ui.jsx';

const ADC_MAX = 4095;
const MIN_SPAN = 100;

function StepMarker({ number, state }) {
  if (state === 'done') {
    return (
      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
        <CheckCircle2 size={17} aria-hidden="true" />
      </span>
    );
  }
  return (
    <span className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs font-bold ${
      state === 'active' ? 'bg-brand-500 text-slate-950' : 'bg-panel-2 text-muted'
    }`}>
      {number}
    </span>
  );
}

function SampleBadge({ sample }) {
  if (!sample) return <Badge tone="neutral">Not recorded</Badge>;
  return <Badge tone={sample.source === 'simulation' ? 'simulation' : 'success'}>{SOURCE_LABELS[sample.source] || 'Recorded'} · {formatTime(sample.at)}</Badge>;
}

export default function Calibration() {
  const { state, refresh, run, pushToast } = useApp();
  const connection = state.connection || {};
  const connected = Boolean(connection.connected);
  const device = state.device;
  const readings = device?.readings;
  const soil = readings?.soil;
  const stale = Boolean(state.telemetry_stale);
  const config = state.config;
  const soilConfig = config?.sensors?.soil;
  const saved = config?.calibration?.soil || { calibrated: false, dry_raw: null, wet_raw: null, calibrated_at: null };
  const draft = state.calibration_draft || { dry: null, wet: null };
  const sourceKey = state.live_source || state.telemetry_source;
  const sourceLabel = sourceKey ? SOURCE_LABELS[sourceKey] : null;

  const [busy, setBusy] = useState('');
  const [applying, setApplying] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const raw = soil?.raw;
  const rawValid = soil?.enabled && !stale && connected && Number.isInteger(raw) && raw > 0 && raw < ADC_MAX;
  const soilEnabled = Boolean(soilConfig?.enabled);
  const sensorOnline = connected && Boolean(device);
  const draftSpan = draft.dry && draft.wet ? Math.abs(Number(draft.dry.raw) - Number(draft.wet.raw)) : null;
  const draftValid = Boolean(draft.dry && draft.wet && draftSpan !== null && draftSpan >= MIN_SPAN);
  const hasDraft = Boolean(draft.dry || draft.wet);
  const previewPct = (() => {
    if (!draft.dry || !draft.wet || draftSpan === null || draftSpan < MIN_SPAN) return null;
    if (!Number.isInteger(raw) || raw <= 0 || raw >= ADC_MAX) return null;
    const pct = ((Number(draft.dry.raw) - raw) / (Number(draft.dry.raw) - Number(draft.wet.raw))) * 100;
    return Math.max(0, Math.min(100, pct));
  })();

  const record = async (sample) => {
    const label = sample === 'dry' ? 'Dry-soil' : 'Wet-soil';
    setBusy(`record:${sample}`);
    try {
      const result = await run('/api/calibration/soil/record', { method: 'POST', body: { sample } });
      if (result.ok) {
        const data = result.data || {};
        pushToast({
          tone: 'success',
          title: `${label} reference recorded`,
          message: `Raw ADC ${data.raw} from ${SOURCE_LABELS[data.source] || data.source || 'the device'} at ${formatTime(data.state?.calibration_draft?.[sample]?.at || new Date().toISOString())}.`,
        });
      }
    } finally {
      setBusy('');
    }
  };

  const apply = async () => {
    setApplying(true);
    try {
      const result = await run('/api/calibration/soil/apply', { method: 'POST', body: {} });
      if (result.ok) {
        const synced = result.data?.synced !== false;
        pushToast({
          tone: synced ? 'success' : 'warning',
          title: synced ? 'Soil calibration applied' : 'Calibration saved locally',
          message: result.data?.message || (synced ? 'The ESP32 applied the calibration.' : 'It will be sent when a device connects.'),
        });
      } else {
        try {
          await refresh();
        } catch {
          // provider banner handles backend state
        }
      }
    } finally {
      setApplying(false);
    }
  };

  const clearCalibration = async () => {
    setClearing(true);
    try {
      const result = await run('/api/calibration/soil', { method: 'DELETE' });
      if (result.ok) {
        const synced = result.data?.synced !== false;
        pushToast({
          tone: synced ? 'success' : 'warning',
          title: 'Soil calibration cleared',
          message: result.data?.message || 'Automatic irrigation now needs new dry and wet references.',
        });
        setConfirmClear(false);
      }
    } finally {
      setClearing(false);
    }
  };

  const step1Done = soilEnabled && sensorOnline && rawValid;
  const step2Done = Boolean(draft.dry);
  const step3Done = Boolean(draft.wet);

  return (
    <div>
      <PageIntro
        eyebrow="Calibration settings"
        title="Calibrate the soil moisture sensor for your soil"
        description="Record the sensor's raw ADC reading in dry soil and in wet soil. Those two measured references convert future raw readings into a moisture percentage. No universal calibration values are built into the app or firmware."
        actions={(
          <>
            <Link to="/monitor" className="btn btn-secondary"><Droplet size={15} aria-hidden="true" /> Live readings</Link>
            {saved.calibrated ? (
              <button type="button" className="btn btn-outline-danger" onClick={() => setConfirmClear(true)} disabled={clearing}>
                <Trash2 size={15} aria-hidden="true" /> Clear calibration
              </button>
            ) : null}
          </>
        )}
      />

      {!connected ? (
        <div className="mb-6">
          <InlineAlert tone="info" title="Connect a device to record reference readings">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>Calibration samples are captured from a live raw ADC reading. Connect the ESP32 over USB or Bluetooth, or start simulation mode to practice the wizard.</span>
              <Link to="/connectivity" className="btn btn-secondary btn-sm"><RadioTower size={13} aria-hidden="true" /> Open connectivity</Link>
            </div>
          </InlineAlert>
        </div>
      ) : null}

      {connected && sourceKey === 'simulation' ? (
        <div className="mb-6">
          <InlineAlert tone="simulation" title="Calibration in simulation mode">
            You are recording simulated raw ADC values. The simulator uses virtual endpoints of 3500 (dry) and 1000 (wet); these are simulation-only values, not hardware calibration defaults. Calibration is saved to the shared device configuration and sent to whichever device you connect.
          </InlineAlert>
        </div>
      ) : null}

      {sourceKey === 'hardware' && soil && !soil.ok && soil.error === 'out_of_range' ? (
        <div className="mb-6">
          <InlineAlert tone="danger" title="The soil sensor is reading at the ADC rail">
            Raw values of 0 or 4095 usually mean a disconnected sensor, a shorted signal, or a sensor that is not powered. Fix the wiring before recording calibration. Automatic irrigation is blocked while the soil reading is invalid.
          </InlineAlert>
        </div>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-12">
        <div className="space-y-5 xl:col-span-7">
          {/* Step 1 */}
          <Card
            title="Step 1 · Prepare the sensor and live reading"
            subtitle="The wizard records the raw ADC value, not a guessed percentage"
            icon={Droplet}
            tone={step1Done ? 'success' : 'warning'}
            action={<StepMarker number="1" state={step1Done ? 'done' : 'active'} />}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="surface-inset p-4">
                <p className="eyebrow">Live soil reading</p>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className={`font-display text-3xl font-semibold leading-none tracking-tight ${rawValid ? 'text-ink' : 'text-muted'}`}>
                    {soil?.enabled && Number.isInteger(raw) ? raw : '--'}
                  </span>
                  <span className="text-xs font-semibold text-muted">raw ADC (0–4095)</span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-muted">
                  {!soilEnabled
                    ? 'The soil sensor is disabled in Sensor Configuration. Enable it before calibrating.'
                    : !connected || !device
                      ? 'No live device connection. Connect the ESP32 or start simulation mode.'
                      : stale
                        ? 'The latest telemetry is stale. Wait for a fresh reading.'
                        : rawValid
                          ? `Estimated moisture with the current saved calibration: ${soil?.ok && soil?.pct != null ? `${formatNumber(soil.pct, 1)}%` : 'not calibrated yet'}. Source: ${sourceLabel}.`
                          : 'Waiting for a valid raw ADC reading (1–4094). Rail values 0 and 4095 are rejected.'}
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Badge tone={soilEnabled ? 'success' : 'warning'}>{soilEnabled ? 'Soil sensor enabled' : 'Soil sensor disabled'}</Badge>
                  <Badge tone={rawValid ? 'success' : 'neutral'}>{rawValid ? 'Live reading OK' : 'Not ready'}</Badge>
                  {sourceLabel ? <Badge tone={sourceKey === 'simulation' ? 'simulation' : 'info'}>{sourceLabel}</Badge> : null}
                </div>
              </div>
              <div className="surface-inset p-4">
                <p className="eyebrow">Preparation checklist</p>
                <ul className="mt-2.5 space-y-2.5 text-xs leading-relaxed text-muted">
                  <li className="flex items-start gap-2">
                    {soilEnabled ? <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-emerald-500" aria-hidden="true" /> : <Circle size={14} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />}
                    <span>Soil sensor enabled on {soilConfig?.gpio != null ? `GPIO${soilConfig.gpio}` : 'an ADC1 pin'} and wired to a stable 3.3 V supply.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    {sensorOnline ? <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-emerald-500" aria-hidden="true" /> : <Circle size={14} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />}
                    <span>Device connected and telemetry fresh.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    {rawValid ? <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-emerald-500" aria-hidden="true" /> : <Circle size={14} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />}
                    <span>Raw value changes when the probe is moved between dry and wet soil.</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Info size={14} className="mt-0.5 shrink-0 text-sky-500" aria-hidden="true" />
                    <span>Insert the probe to a consistent depth in the soil you will irrigate. Keep the electronics above the soil and dry.</span>
                  </li>
                </ul>
                {!rawValid && soilEnabled && connected ? (
                  <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-amber-600 dark:text-amber-300">
                    <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                    Recording is disabled until a fresh raw reading between 1 and 4094 is available.
                  </p>
                ) : null}
              </div>
            </div>
          </Card>

          {/* Step 2 */}
          <Card
            title="Step 2 · Dry-soil reference"
            subtitle="Place the probe in dry soil similar to the soil that should trigger irrigation"
            icon={FlaskConical}
            tone={step2Done ? 'success' : 'neutral'}
            action={<StepMarker number="2" state={step2Done ? 'done' : step1Done ? 'active' : 'idle'} />}
          >
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-sm leading-relaxed text-muted">
                  Let the reading settle for several seconds, then record it. This raw value becomes <strong className="font-semibold text-ink">0% moisture</strong> in the conversion formula.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted">Dry reference:</span>
                  {draft.dry ? (
                    <>
                      <span className="font-mono text-sm font-bold text-ink">{draft.dry.raw}</span>
                      <SampleBadge sample={draft.dry} />
                    </>
                  ) : <SampleBadge sample={null} />}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-primary shrink-0"
                onClick={() => record('dry')}
                disabled={!rawValid || Boolean(busy) || applying}
              >
                {busy === 'record:dry' ? <LoaderCircle size={15} className="animate-spin" aria-hidden="true" /> : <FlaskConical size={15} aria-hidden="true" />}
                {busy === 'record:dry' ? 'Recording…' : draft.dry ? 'Re-record dry reference' : 'Record dry reference'}
              </button>
            </div>
            {draft.dry && draft.wet ? (
              <p className="mt-3 text-xs text-muted">Recording a new dry reference replaces only the dry point; the wet point stays until you re-record it or apply.</p>
            ) : null}
          </Card>

          {/* Step 3 */}
          <Card
            title="Step 3 · Wet-soil reference"
            subtitle="Place the probe in fully wetted soil (or the wettest soil you want to represent 100%)"
            icon={Droplet}
            tone={step3Done ? 'success' : 'neutral'}
            action={<StepMarker number="3" state={step3Done ? 'done' : step2Done ? 'active' : 'idle'} />}
          >
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-sm leading-relaxed text-muted">
                  Water the soil sample evenly, let it settle, and record the stable reading. This raw value becomes <strong className="font-semibold text-ink">100% moisture</strong>. It must differ from the dry reference by at least {MIN_SPAN} ADC counts.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted">Wet reference:</span>
                  {draft.wet ? (
                    <>
                      <span className="font-mono text-sm font-bold text-ink">{draft.wet.raw}</span>
                      <SampleBadge sample={draft.wet} />
                    </>
                  ) : <SampleBadge sample={null} />}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-primary shrink-0"
                onClick={() => record('wet')}
                disabled={!rawValid || !draft.dry || Boolean(busy) || applying}
              >
                {busy === 'record:wet' ? <LoaderCircle size={15} className="animate-spin" aria-hidden="true" /> : <FlaskConical size={15} aria-hidden="true" />}
                {busy === 'record:wet' ? 'Recording…' : draft.wet ? 'Re-record wet reference' : 'Record wet reference'}
              </button>
            </div>
            {!draft.dry ? <p className="mt-3 text-xs text-muted">Record the dry-soil reference first so you can compare the two points.</p> : null}
          </Card>

          {/* Step 4 */}
          <Card
            title="Step 4 · Review and apply"
            subtitle="Both references are sent to the ESP32 as the soil calibration"
            icon={ShieldCheck}
            tone={draftValid ? 'success' : 'neutral'}
            action={<StepMarker number="4" state={draftValid ? 'active' : 'idle'} />}
          >
            {hasDraft ? (
              <>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="surface-inset p-3.5">
                    <p className="eyebrow">Dry raw → 0%</p>
                    <p className="mt-1.5 font-mono text-xl font-semibold text-ink">{draft.dry ? draft.dry.raw : '--'}</p>
                    {draft.dry ? <p className="mt-1 text-[11px] text-muted">{SOURCE_LABELS[draft.dry.source] || draft.dry.source} · {formatDateTime(draft.dry.at)}</p> : null}
                  </div>
                  <div className="surface-inset p-3.5">
                    <p className="eyebrow">Wet raw → 100%</p>
                    <p className="mt-1.5 font-mono text-xl font-semibold text-ink">{draft.wet ? draft.wet.raw : '--'}</p>
                    {draft.wet ? <p className="mt-1 text-[11px] text-muted">{SOURCE_LABELS[draft.wet.source] || draft.wet.source} · {formatDateTime(draft.wet.at)}</p> : null}
                  </div>
                  <div className="surface-inset p-3.5">
                    <p className="eyebrow">Reference span</p>
                    <p className={`mt-1.5 font-mono text-xl font-semibold ${draftValid ? 'text-ink' : 'text-rose-600 dark:text-rose-300'}`}>{draftSpan !== null ? `${draftSpan} counts` : '--'}</p>
                    <p className={`mt-1 text-[11px] ${draftValid ? 'text-muted' : 'text-rose-600 dark:text-rose-300'}`}>{draftSpan !== null && draftSpan < MIN_SPAN ? `Needs at least ${MIN_SPAN} counts between points.` : 'Valid span'}</p>
                  </div>
                </div>

                {draft.dry && draft.wet && draftSpan !== null && draftSpan < MIN_SPAN ? (
                  <p className="mt-4 flex items-start gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-rose-700 dark:text-rose-300">
                    <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                    The dry and wet references are too close together. Re-record one or both points with clearly different soil moisture; the firmware would reject this pair.
                  </p>
                ) : null}

                {previewPct !== null ? (
                  <div className="mt-4 rounded-2xl border border-brand-500/25 bg-brand-500/[0.07] p-3.5">
                    <p className="eyebrow">Preview with the current live raw value</p>
                    <p className="mt-1.5 text-sm leading-relaxed text-muted">
                      Raw ADC <span className="font-mono font-semibold text-ink">{raw}</span> would map to approximately <span className="font-display text-lg font-semibold text-ink">{previewPct.toFixed(1)}%</span> soil moisture. The formula clamps results to 0–100% and works whether your sensor&apos;s raw value rises or falls with moisture.
                    </p>
                  </div>
                ) : null}

                {draft.dry && draft.wet && draft.dry.source !== draft.wet.source ? (
                  <p className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
                    <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                    The two samples came from different sources ({draft.dry.source} and {draft.wet.source}). Do not mix hardware and simulated references; reconnect the same device and record both points again.
                  </p>
                ) : null}

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                  <p className="text-xs leading-relaxed text-muted">
                    Applying replaces the saved soil calibration and syncs it to the ESP32. Automatic irrigation becomes available only if the soil sensor is enabled and reporting valid raw values.
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary shrink-0"
                    onClick={apply}
                    disabled={!draftValid || applying || Boolean(busy) || (draft.dry && draft.wet && draft.dry.source !== draft.wet.source)}
                  >
                    {applying ? <LoaderCircle size={15} className="animate-spin" aria-hidden="true" /> : <Save size={15} aria-hidden="true" />}
                    {applying ? 'Applying…' : 'Apply calibration'}
                  </button>
                </div>
              </>
            ) : (
              <div className="rounded-2xl border border-dashed border-line bg-panel-2/50 px-5 py-7 text-center">
                <p className="text-sm font-semibold text-ink">No calibration samples recorded in this session</p>
                <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-muted">
                  Complete steps 2 and 3 to see both raw references, their span, and a live percentage preview here before applying anything to the device.
                </p>
                <p className="mt-3 inline-flex items-center gap-1.5 text-[11px] font-semibold text-muted">
                  <ArrowRight size={12} aria-hidden="true" /> Samples are cleared automatically if the device link closes.
                </p>
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-5 xl:col-span-5">
          <Card
            title="Saved calibration"
            subtitle="What the device and app currently use"
            icon={ShieldCheck}
            tone={saved.calibrated ? 'success' : 'warning'}
            action={<Badge tone={saved.calibrated ? 'success' : 'warning'}>{saved.calibrated ? 'Calibrated' : 'Not calibrated'}</Badge>}
          >
            {saved.calibrated ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="surface-inset p-3.5">
                    <p className="eyebrow">Dry reference</p>
                    <p className="mt-1.5 font-mono text-2xl font-semibold text-ink">{saved.dry_raw}</p>
                    <p className="mt-1 text-[11px] text-muted">maps to 0%</p>
                  </div>
                  <div className="surface-inset p-3.5">
                    <p className="eyebrow">Wet reference</p>
                    <p className="mt-1.5 font-mono text-2xl font-semibold text-ink">{saved.wet_raw}</p>
                    <p className="mt-1 text-[11px] text-muted">maps to 100%</p>
                  </div>
                </div>
                <dl className="space-y-2.5 pt-1 text-xs">
                  <div className="flex justify-between gap-4 border-b border-line/70 pb-2.5">
                    <dt className="text-muted">Calibrated at</dt>
                    <dd className="text-right font-semibold text-ink">{saved.calibrated_at ? formatDateTime(saved.calibrated_at) : '--'}</dd>
                  </div>
                  <div className="flex justify-between gap-4 border-b border-line/70 pb-2.5">
                    <dt className="text-muted">Reference span</dt>
                    <dd className="text-right font-semibold text-ink">{Math.abs(Number(saved.dry_raw) - Number(saved.wet_raw))} counts</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted">Device state</dt>
                    <dd className="text-right font-semibold text-ink">
                      {device?.mode ? `Device reports ${soil?.ok ? 'valid soil reading' : soil?.enabled ? 'invalid soil reading' : 'soil sensor disabled'}` : 'Not connected'}
                    </dd>
                  </div>
                </dl>
              </div>
            ) : (
              <div>
                <p className="text-sm leading-relaxed text-muted">
                  No calibration is saved. The raw ADC value is still visible, but percentage readings stay unavailable and automatic irrigation remains blocked. Follow the wizard to create your two reference points.
                </p>
                <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                  Never copy reference values from a datasheet or another sensor. Each probe and soil mix has its own dry and wet ADC values.
                </div>
              </div>
            )}
            {saved.calibrated ? (
              <button type="button" className="btn btn-outline-danger btn-sm mt-4 w-full" onClick={() => setConfirmClear(true)} disabled={clearing}>
                <RotateCcw size={14} aria-hidden="true" /> Clear saved calibration
              </button>
            ) : null}
          </Card>

          <Card title="How the conversion works" subtitle="Firmware and backend use the same formula" icon={Info} tone="info">
            <div className="rounded-2xl border border-line bg-panel-2 p-4 font-mono text-[12px] leading-relaxed text-ink">
              pct = (dry_raw − raw) / (dry_raw − wet_raw) × 100
            </div>
            <ul className="mt-4 space-y-2.5 text-xs leading-relaxed text-muted">
              <li className="flex items-start gap-2"><CheckCircle2 size={13} className="mt-0.5 shrink-0 text-brand-500" aria-hidden="true" /> Results are clamped to 0–100%.</li>
              <li className="flex items-start gap-2"><CheckCircle2 size={13} className="mt-0.5 shrink-0 text-brand-500" aria-hidden="true" /> Raw ADC values of 0 or 4095 are rejected as disconnected/shorted readings and never trigger irrigation.</li>
              <li className="flex items-start gap-2"><CheckCircle2 size={13} className="mt-0.5 shrink-0 text-brand-500" aria-hidden="true" /> The two reference points must differ by at least 100 ADC counts.</li>
              <li className="flex items-start gap-2"><CheckCircle2 size={13} className="mt-0.5 shrink-0 text-brand-500" aria-hidden="true" /> The formula works whether your sensor output rises or falls with moisture, as long as dry and wet are recorded correctly.</li>
            </ul>
          </Card>

          <InlineAlert tone="neutral" title="After applying">
            Test the result in Live Monitoring. With dry soil, the percentage should sit at or below your start point (stop threshold − hysteresis) and the safety panel should show automatic control as eligible once rain and water checks pass. Re-calibrate whenever you change soil type, probe depth, or sensor.
          </InlineAlert>
        </div>
      </div>

      <Modal
        open={confirmClear}
        onClose={() => (!clearing ? setConfirmClear(false) : null)}
        title="Clear the saved soil calibration?"
        subtitle="Automatic irrigation will be blocked until you record and apply new references."
        footer={(
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirmClear(false)} disabled={clearing}>Keep calibration</button>
            <button type="button" className="btn btn-danger" onClick={clearCalibration} disabled={clearing}>
              {clearing ? <LoaderCircle size={15} className="animate-spin" aria-hidden="true" /> : <Trash2 size={15} aria-hidden="true" />}
              {clearing ? 'Clearing…' : 'Clear calibration'}
            </button>
          </>
        )}
      >
        <p className="text-sm leading-relaxed text-muted">
          The saved dry and wet raw references will be removed from the app and the ESP32. Raw ADC readings remain visible, but moisture percentage and automatic irrigation will stay unavailable until new references are applied.
        </p>
        {!connected ? (
          <p className="mt-3 text-xs leading-relaxed text-muted">No device is connected, so the change is saved locally and sent on the next connection.</p>
        ) : null}
      </Modal>
    </div>
  );
}
