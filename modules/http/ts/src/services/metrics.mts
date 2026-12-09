/** One answered request. `route` is the path pattern of the route (`/users/:id`), `/` for the locale redirect, or `unmatched`. */
export interface RequestSample {
  route: string;
  method: string;
  status: number;
}

/** Counts answered requests. `buildHonoApp` calls `request()` once per response. */
export interface HttpMetrics {
  request(sample: RequestSample): void;
}

/** The counter part of a metrics driver, such as an `observe` METRICS driver. */
export interface CounterSink {
  counter(name: string, value?: number, tags?: Record<string, string>): void;
}

/** The status class of one answered request on the vitals line, or `aborted` when the client left first. */
export type RequestStatusClass = '1xx' | '2xx' | '3xx' | '4xx' | '5xx' | 'aborted';

/** Takes the status class and the latency of each answered request. The `observe` vitals line has this shape. */
export interface RequestVitals {
  noteRequest(status: RequestStatusClass, latencyMs: number): void;
}

/** The name of the request counter in the `monitoring` metric catalogue. */
export const REQUESTS_METRIC = 'http.requests';

/** The status class tag: `2xx`, `3xx`, `4xx` or `5xx`. */
export function statusClass(status: number): string {
  return `${Math.floor(status / 100)}xx`;
}

/**
 * Counts each request as the counter `http.requests` with the tags `route`, `method` and
 * `status_class`, the series that the `monitoring` rule `HighHttpErrorRate` reads. The path
 * pattern keeps the number of series small: an id in the URL is never a tag value.
 */
export function counterMetrics(sink: () => CounterSink): HttpMetrics {
  return {
    request({ route, method, status }) {
      sink().counter(REQUESTS_METRIC, 1, { route, method, status_class: statusClass(status) });
    },
  };
}
