// The metrics of server renders and hydration reports. The client provider binds them to the
// `observe` metrics when that module is installed and bound. Without it, nothing is recorded.
import { type App, optionalPeer, type Token } from '@launchwrighthq/kernel';
import { CLIENT_SSR_METRICS } from '../tokens.mts';

export const SSR_DURATION_METRIC = 'client.ssr.duration_ms';
export const SSR_PAYLOAD_METRIC = 'client.ssr.payload_bytes';
export const HYDRATION_MISMATCH_METRIC = 'client.hydration.mismatch';

/** One server render of a page. */
export interface RenderSample {
  page: string;
  durationMs: number;
  payloadBytes: number;
}

export interface SsrMetrics {
  render(sample: RenderSample): void;
  mismatch(page: string): void;
}

/** The parts of a metrics driver, such as an `observe` METRICS driver, that these metrics use. */
export interface SsrMetricSink {
  counter(name: string, value?: number, tags?: Record<string, string>): void;
  histogram(name: string, value: number, tags?: Record<string, string>): void;
}

/** The metrics over a sink. The page name is the only tag: it is a route table name, never a value of the URL. */
export function sinkMetrics(sink: () => SsrMetricSink): SsrMetrics {
  return {
    render({ page, durationMs, payloadBytes }) {
      sink().histogram(SSR_DURATION_METRIC, durationMs, { page });
      sink().histogram(SSR_PAYLOAD_METRIC, payloadBytes, { page });
    },
    mismatch(page) {
      sink().counter(HYDRATION_MISMATCH_METRIC, 1, { page });
    },
  };
}

/** The part of the `observe` package that these metrics read. */
interface ObservePackage {
  METRICS: Token<{ driver(): SsrMetricSink }>;
}

/**
 * Binds `CLIENT_SSR_METRICS` to the `observe` metrics when the app has them and the project has
 * not bound it. The name is a variable, so a browser build does not bundle `observe`.
 */
export async function bindSsrMetrics(app: App): Promise<void> {
  if (app.has(CLIENT_SSR_METRICS)) return;
  const name = '@launchwrighthq/observe';
  const observe = await optionalPeer<ObservePackage>(name, () => import(/* @vite-ignore */ name) as Promise<ObservePackage>);
  if (observe === undefined || !app.has(observe.METRICS)) return;
  const metrics = app.get(observe.METRICS);
  app.instance(CLIENT_SSR_METRICS, sinkMetrics(() => metrics.driver()));
}
