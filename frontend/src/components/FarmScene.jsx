import { Sprout } from 'lucide-react';
import { Badge } from './Ui.jsx';

const CROPS = [
  { left: 14, top: 22, delay: '0s' },
  { left: 34, top: 16, delay: '-1.2s' },
  { left: 70, top: 18, delay: '-2.1s' },
  { left: 86, top: 30, delay: '-0.6s' },
  { left: 10, top: 52, delay: '-1.7s' },
  { left: 74, top: 54, delay: '-2.6s' },
  { left: 88, top: 68, delay: '-0.9s' },
  { left: 16, top: 80, delay: '-2.9s' },
  { left: 38, top: 86, delay: '-0.4s' },
  { left: 64, top: 84, delay: '-1.9s' },
  { left: 28, top: 44, delay: '-2.4s' },
  { left: 68, top: 40, delay: '-1.4s' },
];

const ARMS = [0, 45, 90, 135, 180, 225, 270, 315];

/** Plain 3D field view. The sprinkler spins and sprays only while the pump is on. */
export default function FarmScene({ active = false, connected = false, className = '' }) {
  const label = active
    ? '3D field view with the sprinkler spraying water'
    : connected
      ? '3D field view with the sprinkler off'
      : '3D field view of the farm land';

  return (
    <section className={`card farm-scene-card ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4 sm:px-6">
        <div className="flex min-w-0 items-start gap-3">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-brand-400/25 bg-brand-500/12 text-brand-600 dark:text-brand-300">
            <Sprout size={16} strokeWidth={2} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="section-title">Field view</h2>
            <p className="mt-0.5 text-xs leading-relaxed text-muted sm:text-[13px]">
              The sprinkler sprays when the pump is on.
            </p>
          </div>
        </div>
        <Badge tone={active ? 'brand' : 'neutral'}>
          {active ? 'Sprinkler on' : connected ? 'Sprinkler off' : 'Offline'}
        </Badge>
      </div>

      <div
        className="farm-scene"
        data-active={active ? 'true' : 'false'}
        role="img"
        aria-label={label}
      >
        <div className="farm-stage" aria-hidden="true">
          <div className="farm-plot">
            {CROPS.map((crop, index) => (
              <span
                key={index}
                className="farm-crop"
                style={{ left: `${crop.left}%`, top: `${crop.top}%`, animationDelay: crop.delay }}
              />
            ))}
            <div className="farm-sprinkler">
              <span className="farm-sprinkler-pole" />
            </div>
          </div>
        </div>

        <div className="farm-spray" aria-hidden="true">
          {ARMS.map((angle) => (
            <span key={angle} className="farm-spray-arm" style={{ transform: `rotate(${angle}deg)` }}>
              <span className="farm-drop" />
              <span className="farm-drop farm-drop-2" />
              <span className="farm-drop farm-drop-3" />
            </span>
          ))}
        </div>

        <p className="farm-caption">
          {active ? 'Water is spraying over the crops.' : 'The sprinkler is off while the pump is off.'}
        </p>
      </div>
    </section>
  );
}
