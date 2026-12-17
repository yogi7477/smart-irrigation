import { Badge } from '../components/Ui.jsx';

const ACCENTS = {
  emerald: {
    tile: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-300',
    glow: 'from-emerald-400/16',
    bar: 'from-emerald-400 to-teal-500',
  },
  sky: {
    tile: 'bg-sky-500/12 text-sky-600 dark:text-sky-300',
    glow: 'from-sky-400/16',
    bar: 'from-sky-400 to-cyan-500',
  },
  amber: {
    tile: 'bg-amber-500/12 text-amber-600 dark:text-amber-300',
    glow: 'from-amber-400/16',
    bar: 'from-amber-400 to-orange-500',
  },
  violet: {
    tile: 'bg-violet-500/12 text-violet-600 dark:text-violet-300',
    glow: 'from-violet-400/16',
    bar: 'from-violet-400 to-indigo-500',
  },
  rose: {
    tile: 'bg-rose-500/12 text-rose-600 dark:text-rose-300',
    glow: 'from-rose-400/16',
    bar: 'from-rose-400 to-red-500',
  },
  cyan: {
    tile: 'bg-cyan-500/12 text-cyan-600 dark:text-cyan-300',
    glow: 'from-cyan-400/16',
    bar: 'from-cyan-400 to-sky-500',
  },
  slate: {
    tile: 'bg-slate-500/12 text-slate-600 dark:text-slate-300',
    glow: 'from-slate-400/12',
    bar: 'from-slate-400 to-slate-500',
  },
};

export default function StatCard({
  icon: Icon,
  label,
  value,
  unit,
  hint,
  badge,
  accent = 'emerald',
  unavailable = false,
  mutedValue = false,
}) {
  const style = ACCENTS[accent] || ACCENTS.emerald;
  return (
    <article className="card card-pad group relative overflow-hidden transition-all duration-300 hover:-translate-y-0.5 hover:border-brand-400/35">
      <div className={`pointer-events-none absolute -right-10 -top-12 h-32 w-32 rounded-full bg-gradient-to-br ${style.glow} to-transparent blur-2xl transition-opacity group-hover:opacity-100`} />
      <div className="relative flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className={`inline-flex h-9 w-9 items-center justify-center rounded-xl ${style.tile}`}>
            {Icon ? <Icon size={18} strokeWidth={2} aria-hidden="true" /> : null}
          </span>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted">{label}</p>
        </div>
        {badge ? <Badge tone={badge.tone || 'neutral'}>{badge.label}</Badge> : null}
      </div>
      <div className="relative mt-4 flex items-baseline gap-1.5">
        <span className={`font-display text-[28px] font-semibold leading-none tracking-tight sm:text-[32px] ${unavailable || mutedValue ? 'text-muted' : 'text-ink'}`}>
          {value}
        </span>
        {unit && !unavailable ? <span className="text-sm font-semibold text-muted">{unit}</span> : null}
      </div>
      {hint ? <div className="relative mt-2 text-xs leading-relaxed text-muted">{hint}</div> : null}
      <div className={`absolute inset-x-0 bottom-0 h-[2px] bg-gradient-to-r ${style.bar} opacity-0 transition-opacity group-hover:opacity-80`} />
    </article>
  );
}
