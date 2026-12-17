import { useMemo } from 'react';
import { Line } from 'react-chartjs-2';
import { useApp } from '../hooks/useApp.jsx';
import { ChartJS } from './ChartSetup.js';

function formatTooltipNumber(value, unit) {
  if (value === null || value === undefined) return '--';
  const rounded = Math.abs(value) >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded}${unit ? ` ${unit}` : ''}`;
}

export default function LineChart({
  labels = [],
  datasets = [],
  height = 280,
  unit = '',
  binaryLabels = null,
  yMin,
  yMax,
  yTitle,
  showLegend,
  ariaLabel = 'Line chart',
  digits = 1,
}) {
  const { state, theme } = useApp();
  const isDark = (state?.settings?.theme || theme) === 'dark';

  const data = useMemo(() => ({
    labels,
    datasets: datasets.map((dataset) => ({
      label: dataset.label,
      data: dataset.data,
      borderColor: dataset.borderColor,
      backgroundColor: dataset.backgroundColor || dataset.borderColor,
      fill: dataset.fill ?? Boolean(dataset.backgroundColor),
      tension: dataset.stepped ? 0 : 0.35,
      stepped: dataset.stepped ? 'after' : false,
      borderWidth: dataset.borderWidth ?? 2,
      pointRadius: 0,
      pointHoverRadius: 4,
      pointHoverBorderWidth: 2,
      pointHoverBackgroundColor: dataset.borderColor,
      spanGaps: false,
      yAxisID: dataset.yAxisID || 'y',
    })),
  }), [labels, datasets]);

  const options = useMemo(() => {
    const text = isDark ? '#93a8a1' : '#5d7069';
    const grid = isDark ? 'rgba(148, 163, 184, 0.10)' : 'rgba(15, 23, 42, 0.07)';
    const tooltipBg = isDark ? '#0c1715' : '#0f1c18';
    const isBinary = Boolean(binaryLabels);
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
          displayColors: true,
          boxWidth: 8,
          boxHeight: 8,
          usePointStyle: true,
          callbacks: {
            label: (context) => {
              const value = context.parsed.y;
              if (value === null || value === undefined) return `${context.dataset.label}: --`;
              if (isBinary) {
                return `${context.dataset.label}: ${value >= 0.5 ? binaryLabels[1] : binaryLabels[0]}`;
              }
              const rounded = Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(digits);
              return `${context.dataset.label}: ${rounded}${unit ? ` ${unit}` : ''}`;
            },
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          border: { display: false },
          ticks: { color: text, maxTicksLimit: 7, maxRotation: 0, autoSkip: true, padding: 8 },
        },
        y: {
          min: isBinary ? 0 : yMin,
          max: isBinary ? 1 : yMax,
          grid: { color: grid },
          border: { display: false, dash: [4, 4] },
          ticks: {
            color: text,
            padding: 8,
            precision: isBinary ? 0 : undefined,
            stepSize: isBinary ? 1 : undefined,
            maxTicksLimit: 6,
            callback: (value) => {
              if (isBinary) return value >= 0.5 ? binaryLabels[1] : binaryLabels[0];
              return `${value}${unit && unit.length <= 3 ? unit : ''}`;
            },
          },
          title: yTitle ? { display: true, text: yTitle, color: text, font: { size: 11, weight: 600 } } : undefined,
        },
      },
    };
  }, [binaryLabels, datasets.length, digits, isDark, showLegend, unit, yMax, yMin, yTitle]);

  const hasData = datasets.some((dataset) => Array.isArray(dataset.data) && dataset.data.some((value) => value !== null && value !== undefined));

  return (
    <div className="relative w-full" style={{ height }} role="img" aria-label={ariaLabel}>
      <Line data={data} options={options} />
      {!hasData ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="rounded-full border border-line bg-panel/90 px-3 py-1.5 text-xs font-medium text-muted backdrop-blur">
            No recorded data in this range yet
          </span>
        </div>
      ) : null}
    </div>
  );
}

export { formatTooltipNumber };
