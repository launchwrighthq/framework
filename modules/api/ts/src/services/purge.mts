// The retention of `api`: OAuth codes, tokens and stored requests, and idempotency records, one
// day after their expiry. Each table deletes in chunks of 1,000 rows.
import { type Db, deleteInChunks } from '@launchwrighthq/db';
import { lt } from 'drizzle-orm';
import { apiIdempotency, apiOauthCodes, apiOauthRequests, apiOauthTokens } from '../schema.mts';

const DAY = 86_400_000;

export interface ApiPurgeReport {
  oauthCodes: number;
  oauthTokens: number;
  oauthRequests: number;
  idempotency: number;
}

/** Deletes the rows that expired more than one day before `now`. Gives the count of each table. */
export async function purgeApi(db: Db, now: Date): Promise<ApiPurgeReport> {
  const before = new Date(now.getTime() - DAY);
  return {
    oauthCodes: await deleteInChunks(db, apiOauthCodes, apiOauthCodes.id, lt(apiOauthCodes.expiresAt, before)),
    oauthTokens: await deleteInChunks(db, apiOauthTokens, apiOauthTokens.id, lt(apiOauthTokens.expiresAt, before)),
    oauthRequests: await deleteInChunks(db, apiOauthRequests, apiOauthRequests.id, lt(apiOauthRequests.expiresAt, before)),
    idempotency: await deleteInChunks(db, apiIdempotency, apiIdempotency.id, lt(apiIdempotency.expiresAt, before)),
  };
}
