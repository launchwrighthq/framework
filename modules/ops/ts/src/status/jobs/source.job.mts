import { CLOCK, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { job, type JobDef } from '@launchwrighthq/queue';
import type { StatusSourceDef } from '../services/adapters.mts';
import { type StatusEvent, statusEventSchema } from '../services/event.mts';
import { OPS_STATUS_ROUTER } from '../tokens.mts';

/** The job kind of a project source: `ops.status.source.<name>`, with `_` for each `-`. */
export function sourceJobKind(name: string): string {
  return `ops.status.source.${name.replaceAll('-', '_')}`;
}

/** The events of one run, each with its source filled in and checked. */
function eventsOf(def: StatusSourceDef, raw: unknown[]): StatusEvent[] {
  return raw.map((e, i) => {
    const parsed = statusEventSchema.safeParse({ source: def.name, ...(e as object) });
    if (!parsed.success) {
      throw new LaunchwrightError('ops.status.source', `status source "${def.name}" gave an invalid event at ${i}: ${parsed.error.issues[0]?.message ?? 'invalid'}`, {
        cause: parsed.error,
        context: { source: def.name, index: i },
      });
    }
    return parsed.data as StatusEvent;
  });
}

const jobs = new WeakMap<StatusSourceDef, JobDef<void>>();

/** The job of one project source: it runs the source and sends its events to the router. One job per source file. */
export function sourceJob(def: StatusSourceDef): JobDef<void> {
  const known = jobs.get(def);
  if (known !== undefined) return known;
  const made = job({
    kind: sourceJobKind(def.name),
    schema: z.void(),
    maxAttempts: 3,
    async handle(_payload, ctx) {
      const events = eventsOf(def, await def.run({ container: ctx.container, log: ctx.log, now: ctx.container.get(CLOCK).date() }));
      if (events.length > 0) await ctx.container.get(OPS_STATUS_ROUTER).routeMany(events);
      ctx.log.info('ops.status.source.ran', { source: def.name, events: events.length });
    },
  });
  jobs.set(def, made);
  return made;
}
