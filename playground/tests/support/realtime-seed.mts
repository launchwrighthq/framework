// The realtime seed of the playground tests: presence beats of users of a partner, each with the
// country and the episode that the Realtime page and the podcast Content now provider read.
import { ANALYTICS } from '@launchwrighthq/analytics';
import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import type { App } from '@launchwrighthq/kernel';

/** The meta of each beat, in the order of the users. Two users play episode 1, one plays episode 2. */
export const ONLINE = [
  { country: 'DE', episode: 'ep-1' },
  { country: 'DE', episode: 'ep-1' },
  { country: 'BR', episode: 'ep-2' },
] as const;

/** A beat lives 5 minutes, the longest TTL of config `analytics.presence.maxTtlMs`, so a slow test still sees it. */
const BEAT_TTL_MS = 300_000;

/** Marks the first users of `userIds` online, one per entry of `ONLINE`. Gives the ids that beat. */
export async function seedPresence(app: App, userIds: readonly string[]): Promise<string[]> {
  const online = userIds.slice(0, ONLINE.length);
  if (online.length < ONLINE.length) throw new Error(`the realtime seed needs ${ONLINE.length} users, not ${online.length}`);
  const presence = app.get(ANALYTICS).presence;
  for (const [i, userId] of online.entries()) {
    const ok = await presence.beat({ userId, tenantId: DEFAULT_TENANT_ID, via: 'session' }, { ...ONLINE[i] }, BEAT_TTL_MS);
    if (!ok) throw new Error(`the presence beat of user ${userId} did not stick: the cache keeps no values`);
  }
  return online;
}
