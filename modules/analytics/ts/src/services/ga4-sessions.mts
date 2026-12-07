// The sessions of server mode, kept in the shared cache so that every replica reads the same one.
import type { CacheDriver } from '@launchwrighthq/cache';
import type { StreamSession } from './ga4-cookies.mts';

/** GA4 ends a session after 30 minutes with no event. */
export const SESSION_IDLE_MS = 30 * 60_000;
/** How long the cache keeps the session count of a client: the life of cookie `lw_cid`, 2 years. */
export const SESSION_COUNT_TTL_MS = 2 * 365 * 24 * 60 * 60_000;

/**
 * The session of each client id. Key `analytics:ga4:session:<cid>` holds the open session for
 * 30 minutes since the last event. Key `analytics:ga4:sessions:<cid>` counts the sessions, so a
 * new session gets a number one higher than the last.
 */
export class Ga4Sessions {
  constructor(
    private readonly cache: CacheDriver,
    private readonly now: () => number,
  ) {}

  /** The open session of `clientId`, or a new one that starts now. Each call moves the idle end. */
  async touch(clientId: string): Promise<StreamSession> {
    const key = `analytics:ga4:session:${clientId}`;
    const open = await this.cache.get<StreamSession>(key);
    const session = isSession(open) ? open : await this.start(clientId);
    await this.cache.set(key, session, SESSION_IDLE_MS);
    return session;
  }

  private async start(clientId: string): Promise<StreamSession> {
    const count = await this.cache.incr(`analytics:ga4:sessions:${clientId}`, 1, SESSION_COUNT_TTL_MS);
    return { id: Math.floor(this.now() / 1000), number: count ?? 1 };
  }
}

function isSession(value: unknown): value is StreamSession {
  const s = value as StreamSession | undefined;
  return typeof s?.id === 'number' && typeof s.number === 'number';
}
