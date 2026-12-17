import { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BellRing,
  Check,
  CheckCheck,
  Download,
  Info,
  LoaderCircle,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { api, downloadFile } from '../services/api.js';
import { useApp } from '../hooks/useApp.jsx';
import { formatDateTime, reasonLabel, SOURCE_LABELS, timeAgo } from '../services/format.js';
import { Badge, Card, EmptyState, InlineAlert, Modal, PageIntro } from '../components/Ui.jsx';
import { TONE_BADGE, TONE_ICON_WRAP, ToneIcon } from '../components/ToneIcon.jsx';

const KIND_LABELS = {
  soil_below_threshold: 'Soil below threshold',
  irrigation_started: 'Irrigation started',
  irrigation_stopped: 'Irrigation stopped',
  low_water: 'Low water level',
  rain_detected: 'Rain detected',
  sensor_disconnected: 'Sensor disconnected',
  invalid_reading: 'Invalid reading',
  esp32_disconnected: 'ESP32 disconnected',
  runtime_limit: 'Pump runtime limit',
  emergency_stop: 'Emergency stop',
  communication_failure: 'Communication failure',
  schedule_skipped: 'Scheduled run skipped',
  config_sync_failed: 'Config sync failed',
};

const TRACKED_EVENTS = [
  { kind: 'soil_below_threshold', label: 'Soil moisture below threshold' },
  { kind: 'irrigation_started', label: 'Irrigation started (manual, auto, or schedule)' },
  { kind: 'irrigation_stopped', label: 'Irrigation stopped, with the stop reason' },
  { kind: 'low_water', label: 'Low water level from the float switch' },
  { kind: 'rain_detected', label: 'Rain detected' },
  { kind: 'sensor_disconnected', label: 'DHT22 or sensor hardware fault' },
  { kind: 'invalid_reading', label: 'Invalid or uncalibrated readings, protocol errors' },
  { kind: 'esp32_disconnected', label: 'ESP32 link lost (with reconnect attempts)' },
  { kind: 'runtime_limit', label: 'Maximum pump runtime reached' },
  { kind: 'emergency_stop', label: 'Emergency stop activated' },
  { kind: 'communication_failure', label: 'Command timeouts and heartbeat failures' },
  { kind: 'schedule_skipped', label: 'Scheduled run skipped for safety (rain, water, sensors)' },
  { kind: 'config_sync_failed', label: 'Settings sync rejected or incomplete' },
];

const LEVEL_FILTERS = [
  { key: 'all', label: 'All levels' },
  { key: 'danger', label: 'Critical' },
  { key: 'warning', label: 'Warnings' },
  { key: 'info', label: 'Info' },
];

function levelTone(level) {
  if (level === 'danger') return 'danger';
  if (level === 'warning') return 'warning';
  if (level === 'success') return 'success';
  return 'info';
}

function levelLabel(level) {
  if (level === 'danger') return 'Critical';
  if (level === 'warning') return 'Warning';
  if (level === 'success') return 'Success';
  return 'Info';
}

function sourceTone(source) {
  if (source === 'hardware') return 'success';
  if (source === 'simulation') return 'simulation';
  return 'neutral';
}

function kindLabel(kind) {
  return KIND_LABELS[kind] || String(kind || 'notification').replace(/_/g, ' ');
}

export default function Notifications() {
  const { run, pushToast } = useApp();
  const [items, setItems] = useState([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState('all');
  const [level, setLevel] = useState('all');
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [busyAll, setBusyAll] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [tick, setTick] = useState(0);

  const load = async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const data = await api('/api/notifications?limit=200');
      setItems(data.items || []);
      setUnread(Number(data.unread || 0));
      setError(null);
    } catch (err) {
      setError(err.message || 'Could not load notifications.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(Boolean(items.length));
    const timer = window.setInterval(() => setTick((value) => value + 1), 4000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);

  const refresh = async () => {
    await load(false);
  };

  const markRead = async (item) => {
    if (item.read) return;
    setBusyId(item.id);
    try {
      const result = await run(`/api/notifications/${item.id}/read`, { method: 'POST', body: {} });
      if (result.ok) {
        setItems((previous) => previous.map((entry) => (entry.id === item.id ? { ...entry, read: true } : entry)));
        setUnread((count) => Math.max(0, count - 1));
      } else {
        await load(true);
      }
    } finally {
      setBusyId(null);
    }
  };

  const markAllRead = async () => {
    setBusyAll('read-all');
    try {
      const result = await run('/api/notifications/read-all', { method: 'POST', body: {} });
      if (result.ok) {
        pushToast({ tone: 'success', title: 'All notifications marked as read', message: `${result.data?.updated ?? 0} notification(s) updated.` });
        await load(true);
      }
    } finally {
      setBusyAll('');
    }
  };

  const exportNotifications = async () => {
    setBusyAll('export');
    try {
      await downloadFile('/api/export/notifications.csv', 'notifications.csv');
    } catch (err) {
      pushToast({ tone: 'danger', title: 'Export failed', message: err.message || 'Could not download the CSV file.' });
    } finally {
      setBusyAll('');
    }
  };

  const clearAll = async () => {
    setBusyAll('clear');
    try {
      const result = await run('/api/notifications', { method: 'DELETE' });
      if (result.ok) {
        pushToast({ tone: 'info', title: 'Notification history cleared', message: `${result.data?.deleted ?? 0} notification(s) deleted.` });
        setConfirmClear(false);
        setItems([]);
        setUnread(0);
        await load(true);
      }
    } finally {
      setBusyAll('');
    }
  };

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((item) => {
      if (tab === 'unread' && item.read) return false;
      if (level !== 'all' && item.level !== level) return false;
      if (needle) {
        const haystack = `${item.title} ${item.message} ${kindLabel(item.kind)} ${SOURCE_LABELS[item.source] || item.source || ''}`.toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      return true;
    });
  }, [items, tab, level, query]);

  const showingAll = !query && level === 'all';

  return (
    <div>
      <PageIntro
        eyebrow="Notification center"
        title="Alerts and event history"
        description="Safety, device, and communication notifications are generated from live telemetry transitions and stored in SQLite. Real hardware, simulated device, and system alerts keep their source tag, so you always know where an alert came from."
        actions={(
          <>
            <button type="button" onClick={refresh} className="btn btn-secondary" disabled={loading}>
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} aria-hidden="true" /> Refresh
            </button>
            <button type="button" onClick={markAllRead} className="btn btn-secondary" disabled={unread === 0 || Boolean(busyAll)}>
              {busyAll === 'read-all' ? <LoaderCircle size={15} className="animate-spin" aria-hidden="true" /> : <CheckCheck size={15} aria-hidden="true" />}
              Mark all read {unread ? `(${unread})` : ''}
            </button>
            <button type="button" onClick={exportNotifications} disabled={busyAll === 'export'} className="btn btn-primary">
              {busyAll === 'export' ? <LoaderCircle size={15} className="animate-spin" aria-hidden="true" /> : <Download size={15} aria-hidden="true" />} Export CSV
            </button>
          </>
        )}
      />

      {error ? (
        <div className="mb-5">
          <InlineAlert tone="danger" title="Could not load notification history">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>{error}</span>
              <button type="button" onClick={refresh} className="btn btn-secondary btn-sm">Try again</button>
            </div>
          </InlineAlert>
        </div>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-12">
        <div className="space-y-4 xl:col-span-8">
          <Card padded={false}>
            <div className="flex flex-col gap-3 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex rounded-xl border border-line bg-panel-2 p-1" role="tablist" aria-label="Notification filter">
                  {[['all', `All (${items.length})`], ['unread', `Unread (${unread})`]].map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={tab === key}
                      onClick={() => setTab(key)}
                      className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${tab === key ? 'bg-panel text-ink shadow-sm' : 'text-muted hover:text-ink'}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {LEVEL_FILTERS.map((filter) => (
                    <button
                      key={filter.key}
                      type="button"
                      onClick={() => setLevel(filter.key)}
                      aria-pressed={level === filter.key}
                      className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                        level === filter.key
                          ? 'border-brand-400/60 bg-brand-500/15 text-brand-700 dark:text-brand-200'
                          : 'border-line bg-panel-2 text-muted hover:border-brand-400/40 hover:text-ink'
                      }`}
                    >
                      {filter.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="relative">
                <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search notification title, message, or category…"
                  className="input pl-10"
                  aria-label="Search notifications"
                />
              </div>
              <p className="text-[11px] text-muted">
                Auto-refreshes every 4 seconds · showing {filtered.length} of {items.length} stored notifications
                {!showingAll ? ' (filtered)' : ''}.
              </p>
            </div>
          </Card>

          {loading && items.length === 0 ? (
            <div className="card flex flex-col items-center justify-center px-6 py-14 text-center">
              <LoaderCircle size={26} className="animate-spin text-brand-500" aria-hidden="true" />
              <p className="mt-3 text-sm font-semibold text-ink">Loading notification history…</p>
            </div>
          ) : filtered.length === 0 ? (
            <Card>
              <EmptyState
                icon={Bell}
                title={items.length === 0 ? 'No notifications yet' : 'No notifications match these filters'}
                message={items.length === 0
                  ? 'Connect your ESP32 or start simulation mode and run the pump. Soil, rain, water, runtime, sensor, and connection events will be recorded here automatically.'
                  : 'Try the All tab, choose All levels, or clear the search field.'}
                action={items.length > 0 ? (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setTab('all'); setLevel('all'); setQuery(''); }}>
                    Clear filters
                  </button>
                ) : null}
              />
            </Card>
          ) : (
            <ul className="space-y-2.5">
              {filtered.map((item) => {
                const tone = levelTone(item.level);
                const IconWrap = TONE_ICON_WRAP[tone] || TONE_ICON_WRAP.info;
                return (
                  <li
                    key={item.id}
                    className={`card flex items-start gap-3.5 p-4 transition-colors sm:p-5 ${
                      item.read ? 'border-line' : 'border-brand-400/30 bg-gradient-to-r from-brand-500/[0.06] to-transparent'
                    }`}
                  >
                    <span className={`mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${IconWrap}`}>
                      <ToneIcon tone={tone} size={18} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          {!item.read ? <span className="h-2 w-2 shrink-0 rounded-full bg-brand-500" aria-label="Unread" title="Unread" /> : null}
                          <h3 className={`text-sm leading-snug ${item.read ? 'font-medium text-ink/80' : 'font-semibold text-ink'}`}>{item.title}</h3>
                        </div>
                        <span className="shrink-0 text-[11px] text-muted" title={formatDateTime(item.created_at, { year: true })}>{timeAgo(item.created_at)}</span>
                      </div>
                      {item.message ? <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{item.message}</p> : null}
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        <Badge tone={tone}>{levelLabel(item.level)}</Badge>
                        <span className={`badge ${TONE_BADGE[sourceTone(item.source)] || TONE_BADGE.neutral}`}>{SOURCE_LABELS[item.source] || item.source || 'System'}</span>
                        <span className="badge border-line bg-panel-2 text-muted">{kindLabel(item.kind)}</span>
                        {item.data?.stop_reason ? <span className="badge border-line bg-panel-2 text-muted">{reasonLabel(item.data.stop_reason)}</span> : null}
                        {item.data?.sensor ? <span className="badge border-line bg-panel-2 font-mono text-muted">{item.data.sensor}</span> : null}
                        <span className="ml-auto hidden text-[10px] text-muted sm:inline">{formatDateTime(item.created_at)}</span>
                      </div>
                    </div>
                    {!item.read ? (
                      <button
                        type="button"
                        onClick={() => markRead(item)}
                        disabled={busyId === item.id}
                        className="btn btn-ghost btn-sm mt-0.5 shrink-0"
                        aria-label={`Mark "${item.title}" as read`}
                        title="Mark as read"
                      >
                        {busyId === item.id ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
                        <span className="hidden sm:inline">Mark read</span>
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="space-y-5 xl:col-span-4">
          <Card
            title="Alert summary"
            subtitle="Unread and stored notification counts"
            icon={BellRing}
            tone={unread > 0 ? 'brand' : 'neutral'}
          >
            <div className="grid grid-cols-2 gap-3">
              <div className="surface-inset p-3.5">
                <p className="eyebrow">Unread</p>
                <p className={`mt-1.5 font-display text-3xl font-semibold leading-none ${unread > 0 ? 'text-brand-600 dark:text-brand-300' : 'text-ink'}`}>{unread}</p>
              </div>
              <div className="surface-inset p-3.5">
                <p className="eyebrow">Stored</p>
                <p className="mt-1.5 font-display text-3xl font-semibold leading-none text-ink">{items.length}</p>
              </div>
            </div>
            {unread > 0 ? (
              <button type="button" onClick={markAllRead} disabled={Boolean(busyAll)} className="btn btn-secondary btn-sm mt-4 w-full">
                <CheckCheck size={14} aria-hidden="true" /> Mark all as read
              </button>
            ) : null}
            <button type="button" onClick={exportNotifications} disabled={busyAll === 'export'} className="btn btn-secondary btn-sm mt-2 w-full">
              {busyAll === 'export' ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true" /> : <Download size={14} aria-hidden="true" />} Export history as CSV
            </button>
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              disabled={items.length === 0 || Boolean(busyAll)}
              className="btn btn-outline-danger btn-sm mt-2 w-full"
            >
              <Trash2 size={14} aria-hidden="true" /> Clear notification history
            </button>
          </Card>

          <Card title="What creates notifications" subtitle="Generated from telemetry transitions and link events" icon={Info} tone="info">
            <ul className="space-y-2">
              {TRACKED_EVENTS.map((event) => (
                <li key={event.kind} className="flex items-start gap-2.5 text-xs leading-relaxed text-muted">
                  <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500/70" aria-hidden="true" />
                  <span>{event.label}</span>
                </li>
              ))}
            </ul>
            <p className="mt-4 border-t border-line pt-3 text-[11px] leading-relaxed text-muted">
              Duplicate alerts are suppressed for a short cooling-down window per event and source, so a flapping sensor does not flood the history. Real-time alerts also appear as pop-up toasts while the app is open.
            </p>
          </Card>

          <InlineAlert tone="neutral" title="Alerts do not replace the safety panel">
            Notifications record what happened. Always check the Irrigation Control safety panel and the physical installation; the ESP32 enforces pump safety locally whether or not this app is open.
          </InlineAlert>
        </div>
      </div>

      <Modal
        open={confirmClear}
        onClose={() => (!busyAll ? setConfirmClear(false) : null)}
        title="Clear all notification history?"
        subtitle="This permanently deletes stored notifications from SQLite. It does not change settings or device state."
        footer={(
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirmClear(false)} disabled={Boolean(busyAll)}>Cancel</button>
            <button type="button" className="btn btn-danger" onClick={clearAll} disabled={Boolean(busyAll)}>
              {busyAll === 'clear' ? <LoaderCircle size={15} className="animate-spin" aria-hidden="true" /> : <Trash2 size={15} aria-hidden="true" />}
              {busyAll === 'clear' ? 'Clearing…' : 'Clear history'}
            </button>
          </>
        )}
      >
        <p className="text-sm leading-relaxed text-muted">
          All {items.length} stored notifications ({unread} unread) will be deleted. New alerts will continue to be recorded from live telemetry. Downloaded CSV copies are not affected.
        </p>
      </Modal>
    </div>
  );
}
