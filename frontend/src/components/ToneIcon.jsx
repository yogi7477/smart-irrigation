import { AlertTriangle, CheckCircle2, CircleSlash, Info, Siren, XCircle } from 'lucide-react';

export const TONE_BADGE = {
  success: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  warning: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  danger: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
  info: 'border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  neutral: 'border-line bg-panel-2 text-muted',
  brand: 'border-brand-500/30 bg-brand-500/10 text-brand-700 dark:text-brand-300',
  simulation: 'border-amber-500/35 bg-amber-400/15 text-amber-800 dark:text-amber-200',
};

export const TONE_ICON_WRAP = {
  success: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-300',
  warning: 'bg-amber-500/12 text-amber-600 dark:text-amber-300',
  danger: 'bg-rose-500/12 text-rose-600 dark:text-rose-300',
  info: 'bg-sky-500/12 text-sky-600 dark:text-sky-300',
  neutral: 'bg-panel-2 text-muted',
  brand: 'bg-brand-500/12 text-brand-600 dark:text-brand-300',
};

export const TONE_TEXT = {
  success: 'text-emerald-600 dark:text-emerald-300',
  warning: 'text-amber-600 dark:text-amber-300',
  danger: 'text-rose-600 dark:text-rose-300',
  info: 'text-sky-600 dark:text-sky-300',
  neutral: 'text-muted',
  brand: 'text-brand-600 dark:text-brand-300',
};

export function ToneIcon({ tone = 'neutral', size = 16, className = '' }) {
  const Icon = tone === 'danger' ? XCircle
    : tone === 'warning' ? AlertTriangle
      : tone === 'success' ? CheckCircle2
        : tone === 'info' ? Info
          : tone === 'neutral' ? CircleSlash
            : Siren;
  return <Icon size={size} className={className} aria-hidden="true" />;
}
