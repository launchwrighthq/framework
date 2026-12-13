// Job `auth.purge`. `queue.schedule` registers it when the queue is installed, so this file does
// not import `@launchwrighthq/queue`.
import { DB } from '@launchwrighthq/db';
import { CLOCK, CONFIG, z } from '@launchwrighthq/kernel';
import type { AuthConfig } from '../config.mts';
import type { PeerJobDef } from '../services/peers.mts';
import { purgeAuth } from '../services/purge.mts';
import { AUTH_ACTIVITY, LINK_TOKENS, VISITORS } from '../tokens.mts';

/**
 * Deletes old `auth_events`, visitors without a user, and spent link tokens, sessions, trusted
 * browsers, magic links, email codes and console links. `authProvider` schedules it daily. The scheduler leader
 * dispatches it, so one replica runs it per day.
 */
export const purgeJob: PeerJobDef = {
  kind: 'auth.purge',
  schema: z.void(),
  maxAttempts: 3,
  async handle(_payload, ctx) {
    const c = ctx.container;
    const cfg = c.get(CONFIG).section<AuthConfig>('auth');
    const report = await purgeAuth(
      { db: c.get(DB), activity: c.get(AUTH_ACTIVITY), visitors: c.get(VISITORS), linkTokens: c.get(LINK_TOKENS), clock: c.get(CLOCK) },
      { eventsDays: cfg.events.retentionDays, visitorsDays: cfg.visitors.retentionDays },
    );
    ctx.log.info('auth.purge.done', { ...report });
  },
};
