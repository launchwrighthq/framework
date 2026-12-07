// Job `analytics.ga4.send`. `queue` is an optional peer, so this file does not import it: the
// provider registers the definition with `job` of the loaded queue package.
import { type Container, LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { Ga4DriverResult } from '../drivers/ga4/contract.mts';
import type { Ga4JobPayload } from '../services/ga4.mts';
import type { MpBody } from '../services/ga4-wire.mts';
import { GA4 } from '../tokens.mts';

/** The payload: the tag name and the Measurement Protocol body. The secret stays in config. */
export const ga4SendPayload = z.strictObject({
  tag: z.string().min(1),
  body: z.looseObject({ client_id: z.string().min(1), events: z.array(z.looseObject({ name: z.string().min(1) })).min(1) }),
});

/** `PermanentJobError` of the queue package: a job that throws it goes to `dead` at once. */
export type PermanentErrorClass = new (message: string, opts?: { cause?: unknown; context?: Record<string, unknown> }) => Error;

/** The parts of a queue job definition that this job sets. */
export interface Ga4SendJob {
  kind: 'analytics.ga4.send';
  schema: typeof ga4SendPayload;
  handle(payload: z.infer<typeof ga4SendPayload>, ctx: { container: Container }): Promise<unknown>;
}

let built: Ga4SendJob | undefined;

async function deliver(payload: z.infer<typeof ga4SendPayload>, container: Container, Permanent: PermanentErrorClass): Promise<Ga4DriverResult> {
  try {
    return await container.get(GA4).deliver({ tag: payload.tag, body: payload.body as unknown as MpBody } satisfies Ga4JobPayload);
  } catch (cause) {
    if (cause instanceof LaunchwrightError && cause.code.startsWith('analytics.ga4.')) {
      throw new Permanent(`GA4 send to tag "${payload.tag}" cannot succeed: ${cause.message}`, { cause, context: { tag: payload.tag } });
    }
    throw cause;
  }
}

/**
 * The definition of job `analytics.ga4.send`, one per process. It sends one queued GA4 request.
 * No answer, 408, 429 and 5xx retry with the queue backoff. Another refusal, or a tag that left
 * the config, ends the job as dead.
 */
export function ga4SendJob(Permanent: PermanentErrorClass): Ga4SendJob {
  built ??= {
    kind: 'analytics.ga4.send',
    schema: ga4SendPayload,
    async handle(payload, ctx) {
      const result = await deliver(payload, ctx.container, Permanent);
      if (result.ok) return { status: result.status };
      const message = `GA4 send to tag "${payload.tag}" failed: ${result.error ?? `status ${String(result.status)}`}`;
      if (result.retry) throw new LaunchwrightError('analytics.ga4.unavailable', message, { context: { tag: payload.tag, status: result.status } });
      throw new Permanent(message, { context: { tag: payload.tag, status: result.status } });
    },
  };
  return built;
}
