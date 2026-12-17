import {
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Filler,
  Legend,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip,
} from 'chart.js';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, BarElement, Filler, Tooltip, Legend);

ChartJS.defaults.font.family = "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif";
ChartJS.defaults.font.size = 11;

export const CHART_COLORS = {
  soil: { line: '#10b981', fill: 'rgba(16, 185, 129, 0.14)' },
  temperature: { line: '#f59e0b', fill: 'rgba(245, 158, 11, 0.12)' },
  humidity: { line: '#0ea5e9', fill: 'rgba(14, 165, 233, 0.12)' },
  rain: { line: '#06b6d4', fill: 'rgba(6, 182, 212, 0.16)' },
  pump: { line: '#34d399', fill: 'rgba(52, 211, 153, 0.18)' },
  water: { line: '#6366f1', fill: 'rgba(99, 102, 241, 0.14)' },
  duration: { line: '#f97316', fill: 'rgba(249, 115, 22, 0.18)' },
};

export { ChartJS };
