import { CalendarDays, Droplets, Layers, MapPin, Pencil, Sprout, Trash2 } from 'lucide-react';
import { Badge } from './Ui.jsx';

function formatAcres(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '--';
  return `${number % 1 === 0 ? number.toFixed(0) : number.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')} acres`;
}

function plantingText(land) {
  if (!land.planting_date) return { date: 'Not set', ago: '' };
  const date = new Date(`${land.planting_date}T00:00:00`);
  const dateLabel = Number.isNaN(date.getTime())
    ? land.planting_date
    : new Intl.DateTimeFormat(undefined, { day: '2-digit', month: 'short', year: 'numeric' }).format(date);
  const days = land.days_since_planting;
  if (days === 0) return { date: dateLabel, ago: 'Planted today' };
  if (days === 1) return { date: dateLabel, ago: 'Planted 1 day ago' };
  if (typeof days === 'number' && days > 1) return { date: dateLabel, ago: `Planted ${days} days ago` };
  return { date: dateLabel, ago: '' };
}

export default function FarmLandCard({ land, adminMode = false, onEdit, onDelete }) {
  const planted = plantingText(land);
  return (
    <article className="card flex flex-col overflow-hidden transition-colors hover:border-brand-400/35">
      <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-500/12 text-brand-600 dark:text-brand-300">
            <Sprout size={19} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h3 className="truncate font-display text-base font-semibold tracking-tight text-ink">{land.name}</h3>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <Badge tone="success">{land.crop}</Badge>
              <span className="badge border-line bg-panel-2 text-muted">{formatAcres(land.area_acres)}</span>
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button type="button" onClick={() => onEdit(land)} className="btn btn-ghost btn-sm" aria-label={`Edit ${land.name}`}>
            <Pencil size={13} aria-hidden="true" /> Edit
          </button>
          <button
            type="button"
            onClick={() => onDelete(land)}
            className="btn btn-ghost btn-sm text-rose-600 hover:bg-rose-500/10 hover:text-rose-700 dark:text-rose-300"
            aria-label={`Remove ${land.name}`}
          >
            <Trash2 size={13} aria-hidden="true" /> Remove
          </button>
        </div>
      </div>

      <dl className="grid gap-x-4 gap-y-3 px-5 py-4 sm:grid-cols-2">
        {adminMode ? (
          <div>
            <dt className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">Farmer</dt>
            <dd className="mt-1 text-sm font-medium text-ink">{land.owner_username || 'Unknown'}</dd>
          </div>
        ) : null}
        <div>
          <dt className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
            <MapPin size={12} aria-hidden="true" /> Village or location
          </dt>
          <dd className="mt-1 text-sm font-medium text-ink">{land.location || 'Not added'}</dd>
        </div>
        <div>
          <dt className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
            <Layers size={12} aria-hidden="true" /> Soil type
          </dt>
          <dd className="mt-1 text-sm font-medium text-ink">{land.soil_type || 'Not added'}</dd>
        </div>
        <div>
          <dt className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
            <Droplets size={12} aria-hidden="true" /> Water source
          </dt>
          <dd className="mt-1 text-sm font-medium text-ink">{land.water_source || 'Not added'}</dd>
        </div>
        <div>
          <dt className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
            <CalendarDays size={12} aria-hidden="true" /> Planting date
          </dt>
          <dd className="mt-1 text-sm font-medium text-ink">
            {planted.date}
            {planted.ago ? <span className="block text-xs font-normal text-muted">{planted.ago}</span> : null}
          </dd>
        </div>
      </dl>

      {land.notes ? (
        <div className="mx-5 mb-4 rounded-xl border border-line bg-panel-2 px-3.5 py-3 text-xs leading-relaxed text-muted">
          <span className="font-semibold text-ink">Note: </span>
          {land.notes}
        </div>
      ) : null}
    </article>
  );
}
