import { Info, TriangleAlert, X, XCircle, CheckCircle2 } from 'lucide-react';
import { useEffect, useRef } from 'react';

const TONES = {
  success: { wrap: 'border-emerald-500/30 bg-panel text-ink', icon: 'bg-emerald-500/12 text-emerald-500', Icon: CheckCircle2 },
  info: { wrap: 'border-sky-500/30 bg-panel text-ink', icon: 'bg-sky-500/12 text-sky-500', Icon: Info },
  warning: { wrap: 'border-amber-500/35 bg-panel text-ink', icon: 'bg-amber-500/12 text-amber-500', Icon: TriangleAlert },
  danger: { wrap: 'border-rose-500/35 bg-panel text-ink', icon: 'bg-rose-500/12 text-rose-500', Icon: XCircle },
};

export default function ToastHost({ toasts, onDismiss }) {
  const regionRef = useRef(null);
  useEffect(() => {
    regionRef.current?.focus?.();
  }, [toasts.length]);

  return (
    <div
      ref={regionRef}
      tabIndex={-1}
      aria-live="polite"
      aria-label="Notifications"
      className="pointer-events-none fixed inset-x-3 bottom-3 z-[80] flex flex-col items-end gap-2 outline-none sm:inset-x-auto sm:bottom-5 sm:right-5 sm:w-[380px]"
    >
      {toasts.map((toast) => {
        const tone = TONES[toast.tone] || TONES.info;
        const Icon = tone.Icon;
        return (
          <div
            key={toast.id}
            role="status"
            className={`pointer-events-auto flex w-full animate-fade-up items-start gap-3 rounded-2xl border p-3.5 shadow-2xl shadow-slate-950/20 backdrop-blur ${tone.wrap}`}
          >
            <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${tone.icon}`}>
              <Icon size={17} aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold leading-snug">{toast.title}</p>
              {toast.message ? <p className="mt-0.5 break-words text-xs leading-relaxed text-muted">{toast.message}</p> : null}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              className="rounded-lg p-1 text-muted transition hover:bg-panel-2 hover:text-ink"
              aria-label="Dismiss notification"
            >
              <X size={15} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
