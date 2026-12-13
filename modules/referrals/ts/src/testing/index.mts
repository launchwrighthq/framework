// Factories of `referrals` for tests: links, claims and an inviter chain.
import { randomUUID } from 'node:crypto';
import { type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { type ClaimRow, claims, links } from '../schema.mts';
import { mintToken } from '../services/link-token.mts';
import type { LinkRow } from '../services/links.mts';

type NewLink = typeof links.$inferInsert;
type NewClaim = typeof claims.$inferInsert;

/** A user link row with a new owner and token; `overrides` replace fields. */
export function makeLink(overrides: Partial<NewLink> = {}): NewLink {
  return { tenantId: DEFAULT_TENANT_ID, token: mintToken('r_'), ownerId: randomUUID(), kind: 'user', ...overrides };
}

/** Writes one link from `makeLink(overrides)`. */
export async function insertLink(db: Db, overrides: Partial<NewLink> = {}): Promise<LinkRow> {
  const [row] = await db.insert(links).values(makeLink(overrides)).returning();
  return row as LinkRow;
}

/** A pending claim of a new invitee by a new inviter; `overrides` replace fields. */
export function makeClaim(overrides: Partial<NewClaim> = {}): NewClaim {
  return { tenantId: DEFAULT_TENANT_ID, inviterId: randomUUID(), inviteeId: randomUUID(), linkToken: mintToken('r_'), state: 'pending', ...overrides };
}

/** Writes one claim from `makeClaim(overrides)`. */
export async function insertClaim(db: Db, overrides: Partial<NewClaim> = {}): Promise<ClaimRow> {
  const [row] = await db.insert(claims).values(makeClaim(overrides)).returning();
  return row as ClaimRow;
}

/**
 * Writes a chain of `length` users, each invited by the one before through a confirmed claim.
 * Gives the user ids, the root first. A chain of 6 gives 5 claims.
 */
export async function insertChain(db: Db, length: number, tenantId: string = DEFAULT_TENANT_ID): Promise<string[]> {
  const ids = Array.from({ length }, () => randomUUID());
  for (let i = 1; i < ids.length; i += 1) {
    await insertClaim(db, { tenantId, inviterId: ids[i - 1] as string, inviteeId: ids[i] as string, state: 'confirmed' });
  }
  return ids;
}
