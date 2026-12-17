import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Bell, BookOpen, Check, CheckCheck, LoaderCircle, RefreshCw } from 'lucide-react';
import { api } from '../services/api.js';
import { useApp } from '../hooks/useApp.jsx';
import { Badge, Card, EmptyState, InlineAlert, PageIntro } from '../components/Ui.jsx';
import { TONE_ICON_WRAP, ToneIcon } from '../components/ToneIcon.jsx';
import { timeAgo } from '../services/format.js';

const SIMPLE_ALERTS = {
  low_water: ['Water is low', 'The water tank level is low. The pump will not start until the tank is filled.'],
  rain_detected: ['Rain detected', 'Rain was detected, so automatic watering is paused.'],
  emergency_stop: ['Emergency stop is on', 'The emergency stop was pressed. Ask the farm admin to reset it before watering.'],
  runtime_limit: ['Pump time limit reached', 'The pump ran for its longest allowed time and stopped. Ask the farm admin to reset it.'],
  irrigation_started: ['Watering started', 'The pump started watering the plants.'],
  irrigation_stopped: ['Watering stopped', 'The pump stopped watering.'],
  soil_below_threshold: ['Soil is dry', 'The soil became dry enough for watering to start.'],
  esp32_disconnected: ['Farm device offline', 'The control device lost its connection. It keeps its safety rules while offline.'],
  sensor_disconnected: ['Sensor needs a check', 'A sensor is not sending a good reading. Ask the farm admin to check it.'],
  invalid_reading: ['Reading not ready', 'A sensor reading was not valid and was not used.'],
  schedule_skipped: ['Scheduled watering skipped', 'A watering time was skipped because the conditions were not safe.'],
  communication_failure: ['Device did not answer', 'A message to the device timed out.'],
  config_sync_failed: ['Settings not applied', 'Some settings could not be sent to the device.'],
  config_changed: ['Watering settings changed', 'The farm admin changed a watering setting.'],
  link_lost: ['Farm device offline', 'The connection to the device was lost. Ask the farm admin to check it.'],
};

function simpleAlert(item) {
  const mapped = SIMPLE_ALERTS[item.kind];
  if (mapped) return { title: mapped[0], message: mapped[1] };
  return {
    title: item.title || 'Farm update',
    message: item.message || 'Something happened on the farm.',
  };
}

function badgeFor(level) {
  if (level === 'danger') return { tone: 'danger', label: 'Important' };
  if (level === 'warning') return { tone: 'warning', label: 'Check' };
  if (level === 'success') return { tone: 'success', label: 'Good' };
  return { tone: 'info', label: 'Update' };
}

function sourceLabel(source) {
  if (source === 'simulation') return 'Practice device';
  if (source === 'hardware') return 'Farm device';
  return 'System';
}

export default function FarmerAlerts() {
  const { pushToast } = useApp();
  const [items, setItems] = useState([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [busyAll, setBusyAll] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const data = await api('/api/notifications?limit=200');
      setItems(data.items || []);
      setUnread(Number(data.unread || 0));
      setError(null);
    } catch (err) {
      setError(err.message || 'Could not load alerts.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = window.setInterval(() => load(true), 6000);
    return () => window.clearInterval(timer);
  }, [load]);

  const markRead = async (item) => {
    if (item.read || busyId) return;
    setBusyId(item.id);
    try {
      await api(`/api/notifications/${item.id}/read`, { method: 'POST', body: {} });
      setItems((previous) => previous.map((entry) => (entry.id === item.id ? { ...entry, read: true } : entry)));
      setUnread((count) => Math.max(0, count - 1));
    } catch (err) {
      pushToast({ tone: 'danger', title: 'Could not mark alert as read', message: err.message });
    } finally {
      setBusyId(null);
    }
  };

  const markAllRead = async () => {
    setBusyAll(true);
    try {
      await api('/api/notifications/read-all', { method: 'POST', body: {} });
      setItems((previous) => previous.map((entry) => ({ ...entry, read: true })));
      setUnread(0);
      pushToast({ tone: 'success', title: 'All alerts marked as read', message: 'You are all caught up.' });
    } catch (err) {
      pushToast({ tone: 'danger', title: 'Could not mark alerts as read', message: err.message });
    } finally {
      setBusyAll(false);
    }
  };

  return (
    <div>
      <PageIntro
        eyebrow="Alerts"
        title="Farm alerts"
        description="Important things that happened on your farm, in simple words."
        actions={(
          <>
            <button type="button" onClick={() => load()} className="btn btn-secondary" disabled={loading}>
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
              Refresh
            </button>
            <button type="button" onClick={markAllRead} className="btn btn-secondary" disabled={unread === 0 || busyAll}>
              {busyAll ? <LoaderCircle size={15} className="animate-spin" aria-hidden="true" /> : <CheckCheck size={15} aria-hidden="true" />}
              Mark all read {unread ? `(${unread})` : ''}
            </button>
          </>
        )}
      />

      {error ? (
        <div className="mb-5">
          <InlineAlert tone="danger" title="Could not load alerts">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>{error}</span>
              <button type="button" onClick={() => load()} className="btn btn-secondary btn-sm">Try again</button>
            </div>
          </InlineAlert>
        </div>
      ) : null}

      <div className="grid gap-5 xl:grid-cols-12">
        <div className="xl:col-span-8">
          {loading && items.length === 0 ? (
            <div className="card flex flex-col items-center justify-center px-6 py-14 text-center">
              <LoaderCircle size={26} className="animate-spin text-brand-500" aria-hidden="true" />
              <p className="mt-3 text-sm font-semibold text-ink">Loading alerts…</p>
            </div>
          ) : items.length === 0 ? (
            <Card>
              <EmptyState
                icon={Bell}
                title="No alerts yet"
                message="When something happens on the farm, like low water or a pump starting, it will appear here."
              />
            </Card>
          ) : (
            <ul className="space-y-2.5">
              {items.map((item) => {
                const simple = simpleAlert(item);
                const badge = badgeFor(item.level);
                const iconWrap = TONE_ICON_WRAP[badge.tone] || TONE_ICON_WRAP.info;
                return (
                  <li
                    key={item.id}
                    className={`card flex items-start gap-3.5 p-4 sm:p-5 ${
                      item.read ? '' : 'border-brand-400/30 bg-gradient-to-r from-brand-500/[0.06] to-transparent'
                    }`}
                  >
                    <span className={`mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${iconWrap}`}>
                      <ToneIcon tone={badge.tone} size={18} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          {!item.read ? <span className="h-2 w-2 shrink-0 rounded-full bg-brand-500" aria-label="New" /> : null}
                          <h3 className={`text-sm leading-snug ${item.read ? 'font-medium text-ink/80' : 'font-semibold text-ink'}`}>
                            {simple.title}
                          </h3>
                        </div>
                        <span className="shrink-0 text-[11px] text-muted">{timeAgo(item.created_at)}</span>
                      </div>
                      <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{simple.message}</p>
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        <Badge tone={badge.tone}>{badge.label}</Badge>
                        <span className="badge border-line bg-panel-2 text-muted">{sourceLabel(item.source)}</span>
                      </div>
                    </div>
                    {!item.read ? (
                      <button
                        type="button"
                        onClick={() => markRead(item)}
                        disabled={busyId === item.id}
                        className="btn btn-ghost btn-sm mt-0.5 shrink-0"
                        title="Mark as read"
                      >
                        {busyId === item.id ? <LoaderCircle size={14} className="animate-spin" aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
                        <span className="hidden sm:inline">Read</span>
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="space-y-5 xl:col-span-4">
          <Card title="Alert summary" subtitle="Unread and saved alerts" icon={Bell} tone={unread > 0 ? 'brand' : 'neutral'}>
            <div className="grid grid-cols-2 gap-3">
              <div className="surface-inset p-3.5">
                <p className="eyebrow">Unread</p>
                <p className={`mt-1.5 font-display text-3xl font-semibold leading-none ${unread > 0 ? 'text-brand-600 dark:text-brand-300' : 'text-ink'}`}>{unread}</p>
              </div>
              <div className="surface-inset p-3.5">
                <p className="eyebrow">Saved</p>
                <p className="mt-1.5 font-display text-3xl font-semibold leading-none text-ink">{items.length}</p>
              </div>
            </div>
            <p className="mt-4 text-xs leading-relaxed text-muted">
              Alerts tell you what happened. They do not change the pump. If something needs fixing, ask the farm admin for help.
            </p>
          </Card>

          <Card title="Need help?" subtitle="Quick links to the other pages" icon={BookOpen} tone="info">
            <div className="flex flex-col gap-2">
              <Link to="/farmer" className="btn btn-secondary btn-sm w-full justify-between">
                Back to My Farm <ArrowUpRight size={13} aria-hidden="true" />
              </Link>
              <Link to="/farmer/watering" className="btn btn-secondary btn-sm w-full justify-between">
                Watering <ArrowUpRight size={13} aria-hidden="true" />
              </Link>
              <Link to="/farmer/help" className="btn btn-secondary btn-sm w-full justify-between">
                Help and simple words <ArrowUpRight size={13} aria-hidden="true" />
              </Link>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
