import { useId } from 'react';
import { Droplet } from 'lucide-react';

export default function SoilGauge({ pct, startAt = 30, stopAt = 35, valid = false, calibrated = true, enabled = true }) {
  const gradientId = useId().replace(/:/g, '');
  const size = 200;
  const center = size / 2;
  const radius = 78;
  const circumference = 2 * Math.PI * radius;
  const displayValue = valid && pct !== null && pct !== undefined ? Math.max(0, Math.min(100, Number(pct))) : null;
  const fraction = displayValue !== null ? displayValue / 100 : 0;
  const startPoint = Math.max(0, Math.min(100, Number(startAt)));
  const stopPoint = Math.max(0, Math.min(100, Number(stopAt)));
  const atOrBelowStart = displayValue !== null && displayValue <= startPoint;

  const gradientFrom = displayValue === null ? '#64748b' : atOrBelowStart ? '#fbbf24' : '#34d399';
  const gradientTo = displayValue === null ? '#475569' : atOrBelowStart ? '#fb7185' : '#22d3ee';
  const markerAngle = (-90 + (stopPoint / 100) * 360) * (Math.PI / 180);
  const markerX = center + radius * Math.cos(markerAngle);
  const markerY = center + radius * Math.sin(markerAngle);

  let statusLine;
  if (!enabled) statusLine = 'Soil sensor is disabled';
  else if (!calibrated) statusLine = 'Calibration is required before % readings are available';
  else if (displayValue === null) statusLine = 'Waiting for a valid soil reading';
  else if (displayValue <= startPoint) statusLine = `At or below the ${startPoint}% start point — automatic irrigation is eligible when safety checks pass`;
  else if (displayValue < stopPoint) statusLine = `Between the ${startPoint}% start point and ${stopPoint}% stop point — hysteresis holds the current state`;
  else statusLine = `At or above the ${stopPoint}% stop point — soil has enough moisture`;

  return (
    <div className="flex flex-col items-center">
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={displayValue === null ? 'Soil moisture is not available' : `Soil moisture ${displayValue.toFixed(1)} percent`}>
          <defs>
            <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={gradientFrom} />
              <stop offset="100%" stopColor={gradientTo} />
            </linearGradient>
          </defs>
          <circle cx={center} cy={center} r={radius + 13} fill="none" stroke="currentColor" strokeWidth="1" className="text-line" strokeDasharray="2 6" />
          <circle cx={center} cy={center} r={radius} fill="none" strokeWidth="14" className="stroke-line" strokeLinecap="round" />
          <circle
            cx={center}
            cy={center}
            r={radius}
            fill="none"
            stroke={`url(#${gradientId})`}
            strokeWidth="14"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - fraction)}
            transform={`rotate(-90 ${center} ${center})`}
            style={{ transition: 'stroke-dashoffset 500ms ease, stroke 300ms ease' }}
          />
          <circle cx={markerX} cy={markerY} r="4.5" className="fill-panel" stroke={gradientFrom} strokeWidth="2.5">
            <title>{`Stop point ${stopPoint}% (start point ${startPoint}%)`}</title>
          </circle>
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <Droplet size={18} className="mb-1 text-brand-500/70 dark:text-brand-300/70" aria-hidden="true" />
          <div className="flex items-baseline gap-0.5">
            <span className={`font-display text-[42px] font-semibold leading-none tracking-tight ${displayValue === null ? 'text-muted' : atOrBelowStart ? 'text-amber-500 dark:text-amber-300' : 'text-ink'}`}>
              {displayValue !== null ? displayValue.toFixed(1) : '--'}
            </span>
            {displayValue !== null ? <span className="text-base font-semibold text-muted">%</span> : null}
          </div>
          <p className="mt-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-muted">Soil moisture</p>
        </div>
      </div>
      <p className={`mt-3 max-w-[270px] text-center text-xs leading-relaxed ${atOrBelowStart ? 'font-semibold text-amber-600 dark:text-amber-300' : 'text-muted'}`}>
        {statusLine}
      </p>
    </div>
  );
}
