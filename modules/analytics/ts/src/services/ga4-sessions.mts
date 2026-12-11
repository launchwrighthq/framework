// The sessions of server mode, kept in the shared cache so that every replica reads the same one.
import type { CacheDriver } from '@launchwrighthq/cache';
import { clientIdSeconds } from './ga4-client-id.mts';
import type { StreamSession } from './ga4-cookies.mts';

/** GA4 ends a session after 30 minutes with no event. */
export const SESSION_IDLE_MS = 30 * 60_000;
/** How long the cache keeps the session count of a client after its last session start: 30 days. */
export const SESSION_COUNT_TTL_MS = 30 * 24 * 60 * 60_000;
/** How long one replica holds the right to start the session of a client. */
const START_CLAIM_MS = 5_000;
/** How often and how long another replica waits for the session that the claim holder writes. */
const START_WAIT_TRIES = 5;
const START_WAIT_MS = 40;

/** The first session of a client id that `mintClientId` made now: it starts at the second of the id. */
export function firstSession(clientId: string, nowMs: number): StreamSession {
  return { id: clientIdSeconds(clientId) ?? Math.floor(nowMs / 1000), number: 1 };
}

/**
 * The session of each client id. Key `analytics:ga4:session:<cid>` holds the open session for
 * 30 minutes since the last event. Key `analytics:ga4:sessions:<cid>` counts the sessions, so a
 * new session gets a number one higher than the last. Each session start renews the count for
 * `SESSION_COUNT_TTL_MS`. Key `analytics:ga4:session-start:<cid>` lets one replica start a session
 * when two get the first events of a visitor at once.
 */
export class Ga4Sessions {
  constructor(
    private readonly cache: CacheDriver,
    private readonly now: () => number,
    private readonly sleep?: (ms: number) => Promise<void>,
  ) {}

  /** The open session of `clientId`, or a new one that starts now. Each call moves the idle end. */
  async touch(clientId: string): Promise<StreamSession> {
    const key = `analytics:ga4:session:${clientId}`;
    const open = await this.cache.get<StreamSession>(key);
    const session = isSession(open) ? open : await this.claimOrWait(clientId, key);
    await this.cache.set(key, session, SESSION_IDLE_MS);
    return session;
  }

  /** Starts the session when this replica gets the claim. Else it waits for the session of the claim holder. */
  private async claimOrWait(clientId: string, key: string): Promise<StreamSession> {
    const claim = await this.cache.incr(`analytics:ga4:session-start:${clientId}`, 1, START_CLAIM_MS);
    if (claim !== null && claim > 1 && this.sleep !== undefined) {
      for (let i = 0; i < START_WAIT_TRIES; i++) {
        await this.sleep(START_WAIT_MS);
        const other = await this.cache.get<StreamSession>(key);
        if (isSession(other)) return other;
      }
    }
    return this.start(clientId);
  }

  private async start(clientId: string): Promise<StreamSession> {
    const countKey = `analytics:ga4:sessions:${clientId}`;
    const nowMs = this.now();
    let count = (await this.cache.incr(countKey, 1)) ?? 1;
    const minted = clientIdSeconds(clientId);
    // The collect route sends the first session of a new id with no cache write (`firstSession`).
    // Within its idle time this start continues it. Later, that session counts as number 1.
    const fromFirst = count === 1 && minted !== undefined && nowMs - minted * 1000 < SESSION_COUNT_TTL_MS;
    if (fromFirst && nowMs - minted * 1000 >= SESSION_IDLE_MS) count = (await this.cache.incr(countKey, 1)) ?? count + 1;
    await this.cache.set(countKey, count, SESSION_COUNT_TTL_MS);
    const id = fromFirst && count === 1 ? minted : Math.floor(nowMs / 1000);
    return { id, number: count };
  }
}

function isSession(value: unknown): value is StreamSession {
  const s = value as StreamSession | undefined;
  return typeof s?.id === 'number' && typeof s.number === 'number';
}
