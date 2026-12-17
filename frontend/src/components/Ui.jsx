import { X } from 'lucide-react';
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { TONE_BADGE, TONE_ICON_WRAP, ToneIcon } from './ToneIcon.jsx';

export function Badge({ tone = 'neutral', icon: Icon, children, className = '' }) {
  return (
    <span className={`badge ${TONE_BADGE[tone] || TONE_BADGE.neutral} ${className}`}>
      {Icon ? <Icon size={12} strokeWidth={2.4} aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

export function IconTile({ icon: Icon, tone = 'brand', size = 'md' }) {
  const sizes = { sm: 'h-8 w-8 rounded-lg [&>svg]:h-4 [&>svg]:w-4', md: 'h-10 w-10 rounded-xl [&>svg]:h-5 [&>svg]:w-5', lg: 'h-12 w-12 rounded-2xl [&>svg]:h-6 [&>svg]:w-6' };
  return (
    <span className={`inline-flex shrink-0 items-center justify-center ${sizes[size] || sizes.md} ${TONE_ICON_WRAP[tone] || TONE_ICON_WRAP.brand}`}>
      {Icon ? <Icon strokeWidth={2} aria-hidden="true" /> : null}
    </span>
  );
}

export function Card({ title, subtitle, icon, tone = 'brand', action, children, className = '', bodyClassName = '', padded = true }) {
  return (
    <section className={`card ${className}`}>
      {(title || action) ? (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4 sm:px-6">
          <div className="flex min-w-0 items-start gap-3">
            {icon ? <IconTile icon={icon} tone={tone} size="sm" /> : null}
            <div className="min-w-0">
              {title ? <h2 className="section-title">{title}</h2> : null}
              {subtitle ? <p className="mt-0.5 text-xs leading-relaxed text-muted sm:text-[13px]">{subtitle}</p> : null}
            </div>
          </div>
          {action ? <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div> : null}
        </div>
      ) : null}
      <div className={`${padded ? 'p-5 sm:p-6' : ''} ${bodyClassName}`}>{children}</div>
    </section>
  );
}

export function PageIntro({ eyebrow, title, description, actions, children }) {
  return (
    <header className="mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-end sm:justify-between">
      <div className="max-w-3xl">
        {eyebrow ? <p className="eyebrow mb-1.5">{eyebrow}</p> : null}
        <h1 className="page-title text-balance">{title}</h1>
        {description ? <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted sm:text-[15px]">{description}</p> : null}
        {children}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2.5">{actions}</div> : null}
    </header>
  );
}

export function Toggle({ checked, onChange, disabled = false, label, id }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 focus-visible:ring-offset-2 focus-visible:ring-offset-panel disabled:cursor-not-allowed disabled:opacity-45 ${
        checked ? 'border-brand-400/60 bg-gradient-to-r from-brand-400 to-aqua-500' : 'border-line bg-panel-2'
      }`}
    >
      <span
        aria-hidden="true"
        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-md transition-transform duration-200 ${
          checked ? 'translate-x-[22px]' : 'translate-x-0.5'
        }`}
      />
    </button>
  );
}

export function EmptyState({ icon: Icon, title, message, action }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-line bg-panel-2/50 px-6 py-10 text-center">
      {Icon ? <IconTile icon={Icon} tone="neutral" size="lg" /> : null}
      <h3 className="mt-4 font-display text-base font-semibold text-ink">{title}</h3>
      {message ? <p className="mt-1.5 max-w-md text-sm leading-relaxed text-muted">{message}</p> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function InlineAlert({ tone = 'info', title, children, icon }) {
  return (
    <div className={`flex items-start gap-3 rounded-2xl border p-4 text-sm ${TONE_BADGE[tone] || TONE_BADGE.info}`}>
      <span className={`mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${TONE_ICON_WRAP[tone] || TONE_ICON_WRAP.info}`}>
        {icon ? <span>{icon}</span> : <ToneIcon tone={tone} size={15} />}
      </span>
      <div className="min-w-0 leading-relaxed">
        {title ? <p className="font-semibold">{title}</p> : null}
        <div className="opacity-90">{children}</div>
      </div>
    </div>
  );
}

export function Modal({ open, onClose, title, subtitle, children, footer, maxWidth = 'max-w-lg' }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center p-3 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={title}>
      <button
        type="button"
        aria-label="Close dialog"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-slate-950/55 backdrop-blur-sm"
      />
      <div className={`card relative z-10 max-h-[92vh] w-full ${maxWidth} overflow-y-auto rounded-3xl bg-panel shadow-2xl`}>
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-line bg-panel/95 px-5 py-4 backdrop-blur sm:px-6">
          <div>
            <h2 className="font-display text-lg font-semibold tracking-tight text-ink">{title}</h2>
            {subtitle ? <p className="mt-1 text-xs leading-relaxed text-muted">{subtitle}</p> : null}
          </div>
          <button type="button" onClick={onClose} className="icon-btn h-9 w-9 shrink-0" aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="px-5 py-5 sm:px-6">{children}</div>
        {footer ? <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-4 sm:px-6">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

export function KeyValue({ label, value, mono = false }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">{label}</dt>
      <dd className={`mt-1 break-words text-sm font-medium text-ink ${mono ? 'font-mono text-[13px]' : ''}`}>{value}</dd>
    </div>
  );
}

export function Field({ label, hint, children, htmlFor }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="label">{label}</label>
      {children}
      {hint ? <p className="mt-1.5 text-xs leading-relaxed text-muted">{hint}</p> : null}
    </div>
  );
}
