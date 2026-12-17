import { useEffect, useRef, useState } from 'react';

/**
 * Collects live telemetry samples received over WebSocket for in-session charts.
 * Cleared when the telemetry source changes so real and simulated samples never mix.
 */
export function useLiveHistory(state, limit = 48) {
  const [history, setHistory] = useState([]);
  const lastAt = useRef(null);
  const lastSource = useRef(null);

  useEffect(() => {
    const device = state?.device;
    const at = state?.telemetry_at;
    if (!device || !at) return;
    if (lastAt.current === at) return;
    lastAt.current = at;
    const source = state?.live_source || state?.telemetry_source || null;
    setHistory((previous) => {
      let base = previous;
      if (lastSource.current !== source) {
        lastSource.current = source;
        base = [];
      }
      const readings = device.readings || {};
      const flow = readings.flow || {};
      const next = {
        t: at,
        source,
        soil: readings.soil?.ok ? readings.soil.pct : null,
        temperature: readings.temperature_c?.ok ? readings.temperature_c.value : null,
        humidity: readings.humidity_pct?.ok ? readings.humidity_pct.value : null,
        rain: readings.rain?.ok && readings.rain?.value !== null ? (readings.rain.value ? 1 : 0) : null,
        pump: device.pump?.on ? 1 : 0,
        flow: flow.enabled && flow.ok ? flow.value_lpm : null,
      };
      return [...base, next].slice(-limit);
    });
  }, [state?.device, state?.telemetry_at, state?.live_source, state?.telemetry_source, limit]);

  return history;
}
