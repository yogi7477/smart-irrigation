import { FlaskConical, ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useApp } from '../hooks/useApp.jsx';

export default function SimulationBanner() {
  const { state, user } = useApp();
  const connection = state?.connection;
  if (!connection?.connected || !connection?.simulated) return null;
  const farmer = user?.role === 'farmer';

  return (
    <div className="border-b border-amber-500/25 bg-gradient-to-r from-amber-400/15 via-amber-300/10 to-transparent">
      <div className="mx-auto flex max-w-[1500px] flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs sm:px-6 lg:px-8">
        <p className="flex items-center gap-2 font-semibold text-amber-800 dark:text-amber-200">
          <FlaskConical size={14} aria-hidden="true" />
          <span className="rounded-md bg-amber-400/25 px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.12em]">
            {farmer ? 'Practice mode' : 'Simulation'}
          </span>
          <span className="font-medium text-amber-800/90 dark:text-amber-100/85">
            {farmer
              ? 'These readings come from a practice device, not the real farm. They are kept separate from real records.'
              : 'Readings and controls here are simulated. They are stored separately from real hardware data.'}
          </span>
        </p>
        <Link
          to={farmer ? '/farmer/help' : '/connectivity'}
          className="inline-flex items-center gap-1 font-semibold text-amber-900 underline-offset-2 hover:underline dark:text-amber-100"
        >
          {farmer ? 'Read help' : 'Manage connection'} <ArrowUpRight size={13} aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}
