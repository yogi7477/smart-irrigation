import { useMemo } from 'react';
import { Bar } from 'react-chartjs-2';
import { useApp } from '../hooks/useApp.jsx';
import { ChartJS } from './ChartSetup.js';

export default function BarChart({
  labels = [],
  datasets = [],
  height = 260,
  unit = '',
  stacked = false,
  showLegend,
  ariaLabel = 'Bar chart',
  digits = 1,
}) {
  const { state, theme } = useApp();
  const isDark = (state?.settings?.theme || theme) === 'dark';

  const data = useMemo(() => ({
    labels,
    datasets: datasets.map((dataset) => ({
      label: dataset.label,
      data: dataset.data,
      backgroundColor: dataset.backgroundColor || dataset.borderColor,
      borderColor: dataset.backgroundColor || dataset.borderColor,
      borderWidth: 0,
      borderRadius: 6,
      borderSkipped: false,
      maxBarThickness: 30,
      yAxisID: dataset.yAxisID || 'y',
    })),
  }), [labels, datasets]);

  const options = useMemo(() => {
    const text = isDark ? '#93a8a1' : '#5d7069';
    const grid = isDark ? 'rgba(148, 163, 184, 0.10)' : 'rgba(15, 23, 42, 0.07)';
    const tooltipBg = isDark ? '#0c1715' : '#0f1c18';
    return {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 350 },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          display: showLegend ?? datasets.length > 1,
          position: 'top',
          align: 'end',
          labels: {
            color: text,
            usePointStyle: true,
            pointStyle: 'circle',
            boxWidth: 7,
            boxHeight: 7,
            padding: 16,
            font: { size: 11, weight: 600 },
          },
        },
        tooltip: {
          backgroundColor: tooltipBg,
          titleColor: '#e6f4ef',
          bodyColor: '#b8cfc7',
          borderColor: 'rgba(52, 211, 153, 0.25)',
          borderWidth: 1,
          padding: 11,
          cornerRadius: 10,
          boxWidth: 8,
          boxHeight: 8,
          usePointStyle: true,
          callbacks: {
            label: (context) => {
              const value = context.parsed.y;
              if (value === null || value === undefined) return `${context.dataset.label}: --`;
              return `${context.dataset.label}: ${Number(value).toFixed(digits)}${unit ? ` ${unit}` : ''}`;
            },
          },
        },
      },
      scales: {
        x: {
          stacked,
          grid: { display: false },
          border: { display: false },
          ticks: { color: text, maxRotation: 0, autoSkip: true, maxTicksLimit: 12, padding: 8 },
        },
        y: {
          stacked,
          beginAtZero: true,
          grid: { color: grid },
          border: { display: false, dash: [4, 4] },
          ticks: { color: text, padding: 8, maxTicksLimit: 6 },
        },
      },
    };
  }, [datasets.length, digits, isDark, showLegend, stacked, unit]);

  const hasData = datasets.some((dataset) => Array.isArray(dataset.data) && dataset.data.some((value) => value !== null && value !== undefined && Number(value) > 0));

  return (
    <div className="relative w-full" style={{ height }} role="img" aria-label={ariaLabel}>
      <Bar data={data} options={options} />
      {!hasData ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="rounded-full border border-line bg-panel/90 px-3 py-1.5 text-xs font-medium text-muted backdrop-blur">
            No activity recorded in this range yet
          </span>
        </div>
      ) : null}
    </div>
  );
}
