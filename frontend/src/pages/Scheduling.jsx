import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CalendarDays,
  CalendarPlus,
  Clock,
  CloudRain,
  Info,
  LoaderCircle,
  Pencil,
  Plus,
  Save,
  ShieldCheck,
  Timer,
  Trash2,
} from 'lucide-react';
import { useApp } from '../hooks/useApp.jsx';
import { DAY_LABELS, formatShortDuration, formatShortTime, nextRunForSchedule } from '../services/format.js';
import { Badge, Card, EmptyState, Field, InlineAlert, Modal, PageIntro, Toggle } from '../components/Ui.jsx';

const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];
const DURATION_PRESETS = [60, 300, 600, 900, 1800, 3600];

function emptyForm() {
  return { id: null, name: '', enabled: true, start_time: '06:00', days: [1, 3, 5], duration_s: 300 };
}

export default function Scheduling() {
  const { state, run, pushToast } = useApp();
  const schedules = state.schedules || [];
  const config = state.config;
  const connection = state.connection || {};
  const connected = Boolean(connection.connected);
  const device = state.device;
  const timeSynced = Boolean(device?.time_synced);
  const maxRuntime = config?.auto?.max_runtime_s ?? 600;
  const maxSchedules = 8;

  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [clock, setClock] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const toastSync = (title, data) => {
    const synced = data?.synced !== false;
    pushToast({
      tone: synced ? 'success' : 'warning',
      title,
      message: data?.message || (synced ? 'Schedule synced to the device.' : 'Saved locally. It will sync on the next connection.'),
    });
  };

  const openCreate = () => {
    setForm({ ...emptyForm(), duration_s: Math.min(300, maxRuntime) });
  };

  const openEdit = (schedule) => {
    setForm({
      id: schedule.id,
      name: schedule.name,
      enabled: Boolean(schedule.enabled),
      start_time: schedule.start_time,
      days: [...(schedule.days || [])],
      duration_s: schedule.duration_s,
    });
  };

  const toggleDay = (day) => {
    setForm((previous) => {
      if (!previous) return previous;
      const days = previous.days.includes(day)
        ? previous.days.filter((item) => item !== day)
        : [...previous.days, day].sort((a, b) => a - b);
      return { ...previous, days };
    });
  };

  const formDuration = Number(form?.duration_s);
  const formErrors = (() => {
    if (!form) return {};
    const errors = {};
    if (!String(form.name || '').trim()) errors.name = 'Give the schedule a name.';
    else if (String(form.name).trim().length > 80) errors.name = 'Name must be 80 characters or fewer.';
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(form.start_time || '')) errors.start_time = 'Choose a valid start time (HH:MM).';
    if (!form.days.length) errors.days = 'Select at least one day.';
    if (!Number.isInteger(formDuration) || formDuration < 5) errors.duration_s = 'Duration must be at least 5 seconds.';
    else if (formDuration > 3600) errors.duration_s = 'Duration cannot exceed 3600 seconds.';
    else if (formDuration > maxRuntime) errors.duration_s = `Duration cannot exceed the maximum pump runtime of ${maxRuntime}s. Raise the limit in Irrigation Control first.`;
    return errors;
  })();
  const formValid = form && Object.keys(formErrors).length === 0;

  const submitForm = async () => {
    if (!form || !formValid) return;
    setSaving(true);
    try {
      const payload = {
        name: String(form.name).trim(),
        enabled: Boolean(form.enabled),
        start_time: form.start_time,
        days: [...form.days].sort((a, b) => a - b),
        duration_s: Number(form.duration_s),
      };
      const result = form.id
        ? await run(`/api/schedules/${form.id}`, { method: 'PUT', body: payload })
        : await run('/api/schedules', { method: 'POST', body: payload });
      if (result.ok) {
        toastSync(form.id ? 'Schedule updated' : 'Schedule created', result.data);
        setForm(null);
      }
    } finally {
      setSaving(false);
    }
  };

  const toggleEnabled = async (schedule, enabled) => {
    setBusyId(schedule.id);
    try {
      const payload = {
        name: schedule.name,
        enabled,
        start_time: schedule.start_time,
        days: schedule.days,
        duration_s: schedule.duration_s,
      };
      const result = await run(`/api/schedules/${schedule.id}`, { method: 'PUT', body: payload });
      if (result.ok) {
        toastSync(enabled ? 'Schedule enabled' : 'Schedule disabled', result.data);
      }
    } finally {
      setBusyId('');
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.id);
    try {
      const result = await run(`/api/schedules/${deleteTarget.id}`, { method: 'DELETE' });
      if (result.ok) {
        toastSync('Schedule deleted', result.data);
        setDeleteTarget(null);
      }
    } finally {
      setBusyId('');
    }
  };

  const allowedPresets = DURATION_PRESETS.filter((value) => value <= Math.min(3600, maxRuntime));

  return (
    <div>
      <PageIntro
        eyebrow="Irrigation scheduling"
        title="Timed watering that runs on the ESP32"
        description="Schedules are stored in the device's non-volatile memory and execute locally when the device clock is synchronized. Rain, low water, invalid sensors, emergency stop, and the maximum runtime all override a scheduled run."
        actions={(
          <>
            <Badge tone={schedules.length >= maxSchedules ? 'warning' : 'neutral'}>{schedules.length} / {maxSchedules} schedules</Badge>
            <button type="button" onClick={openCreate} className="btn btn-primary" disabled={schedules.length >= maxSchedules}>
              <Plus size={16} aria-hidden="true" /> New schedule
            </button>
          </>
        )}
      />

      {connected && device && !timeSynced ? (
        <div className="mb-6">
          <InlineAlert tone="warning" title="The ESP32 clock is not synchronized">
            The ESP32 has no battery-backed real-time clock. After every ESP32 reboot, connect the app so it can send the current time and schedules; until then, scheduled runs cannot fire. The app re-syncs the time automatically each time this session connects.
          </InlineAlert>
        </div>
      ) : null}

      {!connected && schedules.length > 0 ? (
        <div className="mb-6">
          <InlineAlert tone="info" title="Schedules shown here are saved in the local database">
            No device is connected. Changes are saved locally and synced to the ESP32 automatically on the next connection. Existing schedules on a previously connected ESP32 keep running locally if its clock was synced.
          </InlineAlert>
        </div>
      ) : null}

      {schedules.length === 0 ? (
        <Card title="No schedules yet" subtitle="Add a start time, days, and run duration" icon={CalendarClock} tone="info">
          <EmptyState
            icon={CalendarCalendarIcon}
            title="Create your first irrigation schedule"
            message="For example: Monday, Wednesday, and Friday at 06:00 for 10 minutes. A schedule is skipped when rain is detected and stopped immediately if water runs low."
            action={(
              <button type="button" onClick={openCreate} className="btn btn-primary">
                <CalendarPlus size={16} aria-hidden="true" /> Create schedule
              </button>
            )}
          />
          <div className="mt-5 grid gap-3 sm:grid-cols-3">
            <div className="surface-inset p-3.5">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-ink"><Clock size={14} className="text-brand-500" aria-hidden="true" /> Local execution</p>
              <p className="mt-1.5 text-xs leading-relaxed text-muted">The ESP32 checks the schedule every loop even when the desktop app is closed.</p>
            </div>
            <div className="surface-inset p-3.5">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-ink"><CloudRain size={14} className="text-cyan-500" aria-hidden="true" /> Rain aware</p>
              <p className="mt-1.5 text-xs leading-relaxed text-muted">If rain is detected at start time, the schedule is skipped and a notification is recorded.</p>
            </div>
            <div className="surface-inset p-3.5">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-ink"><ShieldCheck size={14} className="text-brand-500" aria-hidden="true" /> Safety first</p>
              <p className="mt-1.5 text-xs leading-relaxed text-muted">Low water, invalid sensors, emergency stop, or maximum runtime stop the pump immediately.</p>
            </div>
          </div>
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {schedules.map((schedule) => {
            const next = nextRunForSchedule(schedule, clock);
            const busy = busyId === schedule.id;
            return (
              <article key={schedule.id} className={`card card-pad transition-colors ${schedule.enabled ? '' : 'opacity-80'}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${schedule.enabled ? 'bg-brand-500/12 text-brand-600 dark:text-brand-300' : 'bg-panel-2 text-muted'}`}>
                      <CalendarClock size={21} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="truncate font-display text-lg font-semibold tracking-tight text-ink">{schedule.name}</h2>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <Badge tone={schedule.enabled ? 'success' : 'neutral'}>{schedule.enabled ? 'Enabled' : 'Disabled'}</Badge>
                        <Badge tone={schedule.device_synced ? 'success' : 'warning'}>{schedule.device_synced ? 'Synced to device' : 'Local only — sync pending'}</Badge>
                      </div>
                    </div>
                  </div>
                  <Toggle
                    checked={Boolean(schedule.enabled)}
                    onChange={(nextValue) => toggleEnabled(schedule, nextValue)}
                    disabled={busy}
                    label={`Enable schedule ${schedule.name}`}
                  />
                </div>

                <div className="mt-5 grid gap-3 sm:grid-cols-3">
                  <div className="surface-inset p-3.5">
                    <p className="eyebrow">Start time</p>
                    <p className="mt-1.5 font-display text-2xl font-semibold tabular-nums leading-none tracking-tight text-ink">{schedule.start_time}</p>
                  </div>
                  <div className="surface-inset p-3.5">
                    <p className="eyebrow">Duration</p>
                    <p className="mt-1.5 font-display text-2xl font-semibold leading-none tracking-tight text-ink">{formatShortDuration(schedule.duration_s)}</p>
                    <p className="mt-1 text-[10px] text-muted">{schedule.duration_s}s · max {maxRuntime}s</p>
                  </div>
                  <div className="surface-inset p-3.5">
                    <p className="eyebrow">Device clock</p>
                    <p className={`mt-1.5 text-sm font-semibold ${connected ? (timeSynced ? 'text-emerald-600 dark:text-emerald-300' : 'text-amber-600 dark:text-amber-300') : 'text-muted'}`}>
                      {connected ? (timeSynced ? 'Synchronized' : 'Not synchronized') : 'Offline'}
                    </p>
                    <p className="mt-1 text-[10px] leading-relaxed text-muted">{connected ? 'Device time is used for local runs.' : 'Saved locally until connected.'}</p>
                  </div>
                </div>

                <div className="mt-4">
                  <p className="eyebrow mb-2">Days</p>
                  <div className="flex flex-wrap gap-1.5">
                    {ALL_DAYS.map((day) => {
                      const active = schedule.days?.includes(day);
                      return (
                        <span
                          key={day}
                          className={`inline-flex h-8 min-w-[42px] items-center justify-center rounded-lg border px-2 text-[11px] font-bold uppercase tracking-wide ${
                            active
                              ? 'border-brand-400/45 bg-brand-500/12 text-brand-700 dark:text-brand-200'
                              : 'border-line bg-panel-2 text-muted/50 line-through'
                          }`}
                        >
                          {DAY_LABELS[day]}
                        </span>
                      );
                    })}
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                  <p className="flex items-center gap-1.5 text-xs text-muted">
                    <Timer size={13} className="shrink-0" aria-hidden="true" />
                    {!schedule.enabled
                      ? 'Disabled — will not run.'
                      : next
                        ? `Next run: ${next.toLocaleString(undefined, { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}${connected && !timeSynced ? ' (needs device time sync)' : ''}`
                        : 'Next run time unavailable.'}
                  </p>
                  <div className="flex items-center gap-2">
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => openEdit(schedule)} disabled={busy}>
                      <Pencil size={13} aria-hidden="true" /> Edit
                    </button>
                    <button type="button" className="btn btn-outline-danger btn-sm" onClick={() => setDeleteTarget(schedule)} disabled={busy}>
                      {busy ? <LoaderCircle size={13} className="animate-spin" aria-hidden="true" /> : <Trash2 size={13} aria-hidden="true" />}
                      Delete
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <InlineAlert tone="neutral" title="How rain and safety affect schedules">
          <span className="flex items-start gap-2">
            <CloudRain size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
            When rain is detected at the start time, the ESP32 skips the run and reports it to the app. If rain appears, water runs low, a required sensor turns invalid, the runtime limit is reached, or emergency stop is active during a scheduled run, the pump stops immediately and the session log records the reason.
          </span>
        </InlineAlert>
        <InlineAlert tone="neutral" title="Power loss and clock sync">
          <span className="flex items-start gap-2">
            <Info size={13} className="mt-1 shrink-0" aria-hidden="true" />
            Schedules and settings survive power loss in ESP32 flash memory, but the time of day does not. Open the app after every ESP32 power-up so the current local time is sent to the board before the first scheduled run.
          </span>
        </InlineAlert>
      </div>

      {/* Create / edit dialog */}
      <Modal
        open={Boolean(form)}
        onClose={() => (!saving ? setForm(null) : null)}
        title={form?.id ? 'Edit schedule' : 'New irrigation schedule'}
        subtitle="The schedule is saved in SQLite and synced to the ESP32. Each run stops when its duration ends or on any safety trip."
        maxWidth="max-w-xl"
        footer={(
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setForm(null)} disabled={saving}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={submitForm} disabled={!formValid || saving}>
              {saving ? <LoaderCircle size={15} className="animate-spin" aria-hidden="true" /> : <Save size={15} aria-hidden="true" />}
              {saving ? 'Saving…' : form?.id ? 'Save changes' : 'Create schedule'}
            </button>
          </>
        )}
      >
        {form ? (
          <div className="space-y-4">
            <Field label="Schedule name" hint="For example: Morning beds or Front lawn." htmlFor="schedule-name">
              <input
                id="schedule-name"
                type="text"
                maxLength={80}
                placeholder="Morning irrigation"
                value={form.name}
                onChange={(event) => setForm((previous) => ({ ...previous, name: event.target.value }))}
                className="input"
                autoFocus
              />
              {formErrors.name ? <p className="mt-1.5 text-xs font-medium text-rose-600 dark:text-rose-300">{formErrors.name}</p> : null}
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Start time (24-hour)" hint="Uses the ESP32 local time sent by the app." htmlFor="schedule-time">
                <input
                  id="schedule-time"
                  type="time"
                  step={60}
                  value={form.start_time}
                  onChange={(event) => setForm((previous) => ({ ...previous, start_time: event.target.value }))}
                  className="input font-mono"
                />
                {formErrors.start_time ? <p className="mt-1.5 text-xs font-medium text-rose-600 dark:text-rose-300">{formErrors.start_time}</p> : null}
              </Field>
              <Field label="Duration (seconds)" hint={`5–${Math.min(3600, maxRuntime)}s (current max runtime ${maxRuntime}s).`} htmlFor="schedule-duration">
                <input
                  id="schedule-duration"
                  type="number"
                  min={5}
                  max={Math.min(3600, maxRuntime)}
                  step={5}
                  value={form.duration_s}
                  onChange={(event) => setForm((previous) => ({ ...previous, duration_s: event.target.value === '' ? '' : Number(event.target.value) }))}
                  className="input"
                />
                {formErrors.duration_s ? <p className="mt-1.5 text-xs font-medium text-rose-600 dark:text-rose-300">{formErrors.duration_s}</p> : null}
              </Field>
            </div>

            {allowedPresets.length ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Presets</span>
                {allowedPresets.map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setForm((previous) => ({ ...previous, duration_s: value }))}
                    className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                      Number(form.duration_s) === value
                        ? 'border-brand-400/60 bg-brand-500/15 text-brand-700 dark:text-brand-200'
                        : 'border-line bg-panel-2 text-muted hover:border-brand-400/40 hover:text-ink'
                    }`}
                  >
                    {formatShortDuration(value)}
                  </button>
                ))}
              </div>
            ) : null}

            <div>
              <span className="label">Days of the week</span>
              <div className="grid grid-cols-7 gap-1.5">
                {ALL_DAYS.map((day) => {
                  const active = form.days.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleDay(day)}
                      className={`flex h-11 flex-col items-center justify-center gap-0.5 rounded-xl border text-[11px] font-bold uppercase transition ${
                        active
                          ? 'border-brand-400/60 bg-brand-500/15 text-brand-700 dark:text-brand-200'
                          : 'border-line bg-panel-2 text-muted hover:border-brand-400/40 hover:text-ink'
                      }`}
                    >
                      {DAY_LABELS[day]}
                      <span className={`h-1 w-1 rounded-full ${active ? 'bg-brand-500' : 'bg-transparent'}`} aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
              {formErrors.days ? <p className="mt-1.5 text-xs font-medium text-rose-600 dark:text-rose-300">{formErrors.days}</p> : null}
            </div>

            <div className="surface-inset flex items-center justify-between gap-3 p-3.5">
              <div>
                <p className="text-sm font-semibold text-ink">Schedule enabled</p>
                <p className="mt-0.5 text-xs leading-relaxed text-muted">Disabled schedules stay saved but never start the pump.</p>
              </div>
              <Toggle
                checked={Boolean(form.enabled)}
                onChange={(next) => setForm((previous) => ({ ...previous, enabled: next }))}
                disabled={saving}
                label="Enable this schedule"
              />
            </div>

            {form.start_time && form.days.length ? (
              <p className="flex items-start gap-2 text-xs leading-relaxed text-muted">
                <CalendarDays size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                Runs on {form.days.map((day) => DAY_LABELS[day]).join(', ')} at {form.start_time} for {Number.isFinite(Number(form.duration_s)) ? formatShortDuration(Number(form.duration_s) || 0) : '--'}.
                {form.start_time && form.start_time !== form.start_time.trim() ? '' : ''}
              </p>
            ) : null}

            {Number(form.duration_s) > maxRuntime ? (
              <p className="flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
                <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                The configured duration is longer than the current maximum pump runtime. Shorten the schedule or raise the limit in Irrigation Control first.
              </p>
            ) : null}
            {!connected ? (
              <p className="flex items-start gap-2 text-xs leading-relaxed text-muted">
                <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                No device is connected. The schedule will be saved locally and synced automatically on the next connection.
              </p>
            ) : null}
          </div>
        ) : null}
      </Modal>

      {/* Delete confirmation */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => (!busyId ? setDeleteTarget(null) : null)}
        title="Delete this schedule?"
        subtitle="This removes it from SQLite and from the ESP32 schedule list."
        footer={(
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setDeleteTarget(null)} disabled={Boolean(busyId)}>Cancel</button>
            <button type="button" className="btn btn-danger" onClick={confirmDelete} disabled={Boolean(busyId)}>
              {busyId ? <LoaderCircle size={15} className="animate-spin" aria-hidden="true" /> : <Trash2 size={15} aria-hidden="true" />}
              {busyId ? 'Deleting…' : 'Delete schedule'}
            </button>
          </>
        )}
      >
        <p className="text-sm leading-relaxed text-muted">
          <strong className="font-semibold text-ink">{deleteTarget?.name}</strong> at {deleteTarget?.start_time} on {deleteTarget?.days?.map((day) => DAY_LABELS[day]).join(', ')} will be removed.
          {connected ? ' If the device rejects the change, the schedule is restored in the app.' : ' No device is connected; the deletion is saved locally and synced on the next connection.'}
        </p>
      </Modal>
    </div>
  );
}

function CalendarCalendarIcon(props) {
  return <CalendarDays {...props} />;
}
