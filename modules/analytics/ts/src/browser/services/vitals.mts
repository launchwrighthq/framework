// Field measurements: web-vitals 6 loads after the start and gives one `web_vitals` event per
// metric. The event goes through the transport of the mode, like any other event.
import { report, type State, type WebVitalsApi, type WebVitalsMetric } from './state.mts';

/** The params of one `web_vitals` event, as the catalogue defines them. */
export function vitalParams(metric: WebVitalsMetric): Record<string, unknown> {
  return { metric_name: metric.name, value: metric.value, rating: metric.rating, metric_id: metric.id, navigation_type: metric.navigationType };
}

/** Loads web-vitals and calls `emit` with the params of each metric. A failed load goes to `onError`. */
export function loadVitals(s: State, emit: (params: Record<string, unknown>) => void): void {
  const load = s.opts.webVitals ?? ((): Promise<WebVitalsApi> => import('web-vitals'));
  const send = (metric: WebVitalsMetric): void => emit(vitalParams(metric));
  load().then(
    (api) => {
      api.onLCP(send);
      api.onINP(send);
      api.onCLS(send);
      api.onFCP(send);
      api.onTTFB(send);
    },
    (error: unknown) => report(s, error, 'vitals'),
  );
}
