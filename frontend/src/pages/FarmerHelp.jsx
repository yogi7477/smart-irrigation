import { Link } from 'react-router-dom';
import { ArrowUpRight, BookOpen, Droplet, Home, LifeBuoy, Sprout } from 'lucide-react';
import { Card, InlineAlert, PageIntro } from '../components/Ui.jsx';

const WORDS = [
  ['Soil moisture', 'How wet the soil is. A low number means the soil is dry and may need water.'],
  ['Water pump', 'The machine that moves water from the tank to the plants.'],
  ['Water level switch', 'A small float switch in the tank that tells the pump if there is enough water.'],
  ['Rain sensor', 'It detects rain. When it rains, automatic watering pauses.'],
  ['Automatic watering', 'The pump waters by itself when the soil gets dry, the tank has water, and it is not raining.'],
  ['Hand watering', 'You start the pump for a short time. It stops by itself when the time is over.'],
  ['Emergency stop', 'A safety switch that stops the pump and keeps it off until the farm admin resets it.'],
  ['Farm land', 'A field or plot where you grow a crop. You can save details like crop, area, and water source.'],
];

const HOW_TO = [
  {
    icon: Sprout,
    title: 'Add a land',
    steps: [
      'Open My Lands from the side menu.',
      'Tap Add a land.',
      'Type the land name, crop, and area in acres.',
      'Add the location, soil, water source, or planting date if you know them.',
      'Tap Add land to save it.',
    ],
  },
  {
    icon: Droplet,
    title: 'Water by hand',
    steps: [
      'Open Watering from the side menu.',
      'Choose how long the pump should run: 1, 3, 5, or 10 minutes.',
      'Tap Start watering.',
      'The pump stops by itself when the time is over.',
      'If you want to stop early, tap Stop watering. Automatic watering turns back on.',
    ],
  },
  {
    icon: Home,
    title: 'Check your farm',
    steps: [
      'My Farm shows soil moisture, the pump, water tank, rain, and your next watering time.',
      'Green means things are fine. Yellow means check something. Red means the pump needs help.',
      'If you see Farm offline, ask the farm admin to connect the device. Your lands are still safe to view.',
    ],
  },
];

export default function FarmerHelp() {
  return (
    <div>
      <PageIntro
        eyebrow="Help"
        title="How to use your farm page"
        description="Short guides and simple meanings for the words used in this app."
        actions={(
          <>
            <Link to="/farmer/lands" className="btn btn-secondary">
              <Sprout size={15} aria-hidden="true" /> My lands
            </Link>
            <Link to="/farmer/watering" className="btn btn-primary">
              <Droplet size={15} aria-hidden="true" /> Watering
            </Link>
          </>
        )}
      />

      <div className="grid gap-5 xl:grid-cols-12">
        <div className="space-y-5 xl:col-span-7">
          <Card title="Simple words" subtitle="What the words in this app mean" icon={BookOpen} tone="info">
            <dl className="divide-y divide-line">
              {WORDS.map(([term, meaning]) => (
                <div key={term} className="grid gap-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-[180px_1fr] sm:gap-4">
                  <dt className="text-sm font-semibold text-ink">{term}</dt>
                  <dd className="text-sm leading-relaxed text-muted">{meaning}</dd>
                </div>
              ))}
            </dl>
          </Card>

          <Card title="If something looks wrong" subtitle="Simple checks before you ask for help" icon={LifeBuoy} tone="warning">
            <ul className="space-y-3 text-sm leading-relaxed text-muted">
              <li className="flex items-start gap-2.5">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500/80" aria-hidden="true" />
                <span><span className="font-semibold text-ink">The page says Farm offline.</span> The control device is not connected. Ask the farm admin to check it. You can still view your lands.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500/80" aria-hidden="true" />
                <span><span className="font-semibold text-ink">The pump will not start and the tank is low.</span> Fill the tank first. The pump stays off while the water level is low.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500/80" aria-hidden="true" />
                <span><span className="font-semibold text-ink">The page says Emergency stop is on.</span> Only the farm admin can reset it. Ask the farm admin for help.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500/80" aria-hidden="true" />
                <span><span className="font-semibold text-ink">Soil shows Not ready.</span> The soil sensor needs setup by the farm admin. Automatic watering will work after that.</span>
              </li>
            </ul>
          </Card>
        </div>

        <div className="space-y-5 xl:col-span-5">
          {HOW_TO.map((section) => {
            const Icon = section.icon;
            return (
              <Card key={section.title} title={section.title} icon={Icon} tone="brand">
                <ol className="space-y-2.5">
                  {section.steps.map((step, index) => (
                    <li key={step} className="flex items-start gap-3 text-sm leading-relaxed text-muted">
                      <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-500/15 text-[11px] font-bold text-brand-700 dark:text-brand-200">
                        {index + 1}
                      </span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ol>
              </Card>
            );
          })}

          <InlineAlert tone="info" title="Still unsure?">
            Ask the farm admin. They can check the device, watering times, and sensor settings from the admin panel.
          </InlineAlert>

          <Card title="Go to" subtitle="Jump to a page" icon={Home} tone="neutral">
            <div className="flex flex-col gap-2">
              <Link to="/farmer" className="btn btn-secondary btn-sm w-full justify-between">
                My Farm <ArrowUpRight size={13} aria-hidden="true" />
              </Link>
              <Link to="/farmer/lands" className="btn btn-secondary btn-sm w-full justify-between">
                My Lands <ArrowUpRight size={13} aria-hidden="true" />
              </Link>
              <Link to="/farmer/alerts" className="btn btn-secondary btn-sm w-full justify-between">
                Alerts <ArrowUpRight size={13} aria-hidden="true" />
              </Link>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
