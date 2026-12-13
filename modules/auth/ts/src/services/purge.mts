// The retention of `auth`: `auth_events` after `auth.events.retentionDays`, visitors without a user
// after `auth.visitors.retentionDays`, and link tokens, sessions, trusted browsers, magic links and
// email codes and console links one day after their expiry or their end. Each table deletes in chunks of 1,000 rows.
import { type Db, deleteInChunks } from '@launchwrighthq/db';
import type { Clock } from '@launchwrighthq/kernel';
import { lt, or } from 'drizzle-orm';
import { consoleLinks, emailCodes, magicLinks, sessions, trustedBrowsers } from '../schema/index.mts';
import type { AuthActivity } from './activity.mts';
import type { LinkTokenService } from './link-tokens.mts';
import type { VisitorService } from './visitors.mts';

const DAY = 86_400_000;

export interface PurgeReport {
  events: number;
  visitors: number;
  linkTokens: number;
  sessions: number;
  trustedBrowsers: number;
  magicLinks: number;
  emailCodes: number;
  consoleLinks: number;
}

/** Deletes the rows past their retention. Gives the count of each table. */
export async function purgeAuth(
  deps: { db: Db; activity: AuthActivity; visitors: VisitorService; linkTokens: LinkTokenService; clock: Clock },
  retention: { eventsDays: number; visitorsDays: number },
): Promise<PurgeReport> {
  const now = deps.clock.now();
  const ended = new Date(now - DAY);
  return {
    events: await deps.activity.purge(new Date(now - retention.eventsDays * DAY)),
    visitors: await deps.visitors.purge(new Date(now - retention.visitorsDays * DAY)),
    linkTokens: await deps.linkTokens.purge(ended),
    sessions: await deleteInChunks(deps.db, sessions, sessions.id, or(lt(sessions.expiresAt, ended), lt(sessions.revokedAt, ended))),
    trustedBrowsers: await deleteInChunks(deps.db, trustedBrowsers, trustedBrowsers.id, or(lt(trustedBrowsers.expiresAt, ended), lt(trustedBrowsers.revokedAt, ended))),
    magicLinks: await deleteInChunks(deps.db, magicLinks, magicLinks.id, lt(magicLinks.expiresAt, ended)),
    emailCodes: await deleteInChunks(deps.db, emailCodes, emailCodes.id, lt(emailCodes.expiresAt, ended)),
    consoleLinks: await deleteInChunks(deps.db, consoleLinks, consoleLinks.id, lt(consoleLinks.expiresAt, ended)),
  };
}
