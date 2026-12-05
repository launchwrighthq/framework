import { LaunchwrightError } from '@launchwrighthq/kernel';
import { errorBody } from './context.mts';
import { WORK } from './limits.mts';
import type { Middleware } from './middleware.mts';
import type { Sizing } from './sizing.mts';

/** The cap of an admission class: the most requests in flight per process. 0 means no cap. */
export interface AdmissionClass {
  readonly maxInFlight: number;
}

/**
 * The built-in admission classes, from the sizing of the container.
 * - `health`: no cap. Only the health route, which answers from a cache, so a flood of health
 *   calls never takes a place of `critical`, and a load balancer never sees a 503 from a full class.
 * - `critical`: no cap. Routes that must answer under load.
 * - `default`: `sizing.maxInFlight`. Every route without an `admission` option.
 * - `bulk`: a quarter of `default`, at least 1. Exports, uploads and other heavy routes.
 */
export function defaultAdmissionClasses(sizing: Pick<Sizing, 'maxInFlight'>): Record<string, AdmissionClass> {
  return {
    health: { maxInFlight: 0 },
    critical: { maxInFlight: 0 },
    default: { maxInFlight: sizing.maxInFlight },
    bulk: { maxInFlight: Math.max(1, Math.floor(sizing.maxInFlight / 4)) },
  };
}

/**
 * The in-flight counters of the admission classes of one process. A request of a full class gets
 * 503 `http.admission.full` with `Retry-After`, before any other route middleware runs.
 */
export class Admission {
  private readonly counts = new Map<string, number>();

  constructor(
    private readonly classes: Readonly<Record<string, AdmissionClass>>,
    private readonly retryAfterSeconds: number,
  ) {}

  /** The requests in flight of class `name`. */
  inFlight(name: string): number {
    return this.counts.get(name) ?? 0;
  }

  /** The middleware of class `name`. Throws `http.admission.class` for an unknown class. */
  middleware(name: string, where: string): Middleware {
    const cls = this.classes[name];
    if (cls === undefined) {
      throw new LaunchwrightError(
        'http.admission.class',
        `${where} names admission class "${name}", which config http.admission.classes does not have. Known classes: ${Object.keys(this.classes).join(', ')}.`,
        { context: { class: name, where } },
      );
    }
    const cap = cls.maxInFlight;
    return async (ctx, next) => {
      const now = this.inFlight(name);
      if (cap > 0 && now >= cap) {
        return errorBody(503, 'http.admission.full', 'The server is busy. Retry later.', { 'retry-after': String(this.retryAfterSeconds) });
      }
      this.counts.set(name, now + 1);
      const release = (): void => void this.counts.set(name, this.inFlight(name) - 1);
      try {
        return await next();
      } finally {
        // After a 504 of `timeout` the handler can still run. The place is free only when it ends.
        const work = ctx.vars.get(WORK) as Promise<void> | undefined;
        if (work === undefined) release();
        else void work.then(release);
      }
    };
  }
}
