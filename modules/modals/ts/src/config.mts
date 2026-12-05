import { type Handler, parseRate } from '@launchwrighthq/http';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { MODAL_ID } from './core/services/wire.mts';

const handler = z.custom<Handler>(
  (v) => typeof v === 'function' || (typeof v === 'object' && v !== null && typeof (v as { handle?: unknown }).handle === 'function'),
  { message: 'must be a handler function or an object with a handle() function' },
);

const rate = z.string().refine(
  (v) => {
    try {
      parseRate(v);
      return true;
    } catch (err) {
      if (err instanceof LaunchwrightError) return false;
      throw err;
    }
  },
  { message: 'must be a rate such as 30/min' },
);

/**
 * Config section `modals`.
 * - `ids`: the modal ids of the product. When set, the record route refuses another id with 400
 *   `modals.event.modal`, and the "All modals" table lists each id, with zero rows too.
 * - `events.policy`: the `ratelimit` policy of the record route. Boot defines it from
 *   `events.rate` when `ratelimit.policies` has no policy of that name.
 * - `events.rate`: the records per subject (a user, a visitor, else the client address).
 * - `keepDays`: rows shown before this many days go in job `modals.prune` (daily, with `queue`).
 * - `routes`: move the prefix, turn off routes, replace handlers by route id.
 */
export const modalsConfig = z.strictObject({
  ids: z.array(z.string().regex(MODAL_ID)).default([]),
  events: z
    .strictObject({
      policy: z.string().min(1).default('modals.events'),
      rate: rate.default('30/min'),
    })
    .default({ policy: 'modals.events', rate: '30/min' }),
  keepDays: z.number().int().min(1).default(180),
  routes: z
    .strictObject({
      prefix: z.string().optional(),
      disable: z.array(z.string()).default([]),
      replace: z.record(z.string(), handler).default({}),
    })
    .default({ disable: [], replace: {} }),
});
export type ModalsConfig = z.infer<typeof modalsConfig>;
