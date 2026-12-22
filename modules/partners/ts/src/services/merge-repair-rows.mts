// What the repair of old merges reads: the rows that still name a closed account, and who brought the
// user of a payment when the claim sits on an account that merged into that user.
import { apiOauthCodes, apiOauthGrants, apiOauthTokens } from '@launchwrighthq/api';
import { merges, users } from '@launchwrighthq/auth/schema';
import type { Db } from '@launchwrighthq/db';
import { claims, links as referralLinks } from '@launchwrighthq/referrals/schema';
import { type SQL, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import {
  appPixels,
  botReaders,
  browserIds,
  facts,
  landingEvents,
  landingHolds,
  ledger,
  links,
  members,
  partnerApiConfirmations,
  partnerApiKeys,
  partners,
  unearned,
} from '../schema.mts';
import { PARTNER_SCOPES } from './oauth-apps.mts';

/** A closed account that rows still name, with the account that its merges kept. */
export interface StrandedAccount {
  tenantId: string;
  from: string;
  into: string;
  /** The counts of rows by what they are, such as `facts`. */
  rows: Record<string, number>;
}

/** Who brought a user: the earliest live claim of the user or of an account that merged into the user. */
export interface Bringer {
  /** The account that holds the claim. */
  inviteeId: string;
  inviterId: string;
  claimedAt: Date;
  partnerId: string;
  slug: string;
  ownerId: string;
  /** The currency of the partner. */
  currency: string;
  /** The end of the last merge into the user, or null. */
  mergedAt: Date | null;
}

const rowsOf = <T,>(result: unknown): T[] => (result as { rows: T[] }).rows;

const partnerScopes = (column: unknown): SQL => sql`${column} ?| array[${sql.join(PARTNER_SCOPES.map((s) => sql`${s}::text`), sql`, `)}]`;

/** A line that stays with the closed account: the second line of a goal and its reversing line. */
const reversed = sql`(${ledger.kind} = 'cpa_reversal' or (${ledger.kind} = 'cpa' and exists (
  select 1 from ${ledger} as r where r.kind = 'cpa_reversal' and r.tenant_id = ${ledger.tenantId} and r.partner_id = ${ledger.partnerId} and r.goal_number = ${ledger.goalNumber} and r.user_id = ${ledger.userId})))`;

/** Each place that names an account, with the condition that ties a row to `folded.closed`. */
const PLACES: ReadonlyArray<{ name: string; table: PgTable; names: SQL }> = [
  { name: 'partners', table: partners, names: sql`${partners.ownerId} = folded.closed::uuid` },
  { name: 'members', table: members, names: sql`${members.userId} = folded.closed::uuid` },
  { name: 'facts', table: facts, names: sql`${facts.userId} = folded.closed::uuid` },
  { name: 'ledger lines', table: ledger, names: sql`${ledger.userId} = folded.closed::uuid and not ${reversed}` },
  { name: 'waiting payments', table: unearned, names: sql`${unearned.userId} = folded.closed::uuid` },
  { name: 'bot starts', table: botReaders, names: sql`${botReaders.userId} = folded.closed::uuid` },
  { name: 'browser ids', table: browserIds, names: sql`${browserIds.userId} = folded.closed::uuid` },
  { name: 'landing holds', table: landingHolds, names: sql`${landingHolds.userId} = folded.closed::uuid` },
  { name: 'landing steps', table: landingEvents, names: sql`${landingEvents.visitor} = 'u:' || folded.closed` },
  { name: 'pixel rows', table: appPixels, names: sql`${appPixels.userId} = folded.closed::uuid` },
  { name: 'API keys', table: partnerApiKeys, names: sql`${partnerApiKeys.createdBy} = folded.closed::uuid` },
  { name: 'API confirmations', table: partnerApiConfirmations, names: sql`${partnerApiConfirmations.personId} = folded.closed::uuid` },
  { name: 'connected apps', table: apiOauthGrants, names: sql`${apiOauthGrants.userId} = folded.closed and ${partnerScopes(apiOauthGrants.scopes)}` },
  { name: 'app codes', table: apiOauthCodes, names: sql`${apiOauthCodes.userId} = folded.closed and ${partnerScopes(apiOauthCodes.scopes)}` },
  { name: 'app tokens', table: apiOauthTokens, names: sql`${apiOauthTokens.userId} = folded.closed and ${partnerScopes(apiOauthTokens.scopes)}` },
  { name: 'referral claims', table: claims, names: sql`folded.closed::uuid in (${claims.inviteeId}, ${claims.inviterId}) and ${claims.state} <> 'rejected'` },
  { name: 'referral links', table: referralLinks, names: sql`${referralLinks.ownerId} = folded.closed::uuid` },
];

/**
 * The closed accounts that rows still name. A chain of merges ends at the last kept account. Only a
 * done merge closes an account, so a merge that runs or failed is not here: `resume` finishes it.
 */
export async function strandedAccounts(db: Db, tenantId?: string): Promise<StrandedAccount[]> {
  const inTenant = tenantId === undefined ? sql`true` : sql`u.tenant_id = ${tenantId}::uuid`;
  const counts = PLACES.map((p) => sql`select folded.tenant_id, folded.closed, folded.keeper, ${p.name}::text as name, count(*)::int as n from folded join ${p.table} on ${p.names} group by 1, 2, 3`);
  const found = rowsOf<{ tenant_id: string; closed: string; keeper: string; name: string; n: number }>(
    await db.execute(sql`
      with recursive chain as (
        select u.tenant_id, u.id::text as closed, u.merged_into_id as keeper from ${users} as u where u.status = 'merged' and u.merged_into_id is not null and ${inTenant}
        union all
        select chain.tenant_id, chain.closed, u.merged_into_id from chain join ${users} as u on u.id = chain.keeper::uuid where u.status = 'merged' and u.merged_into_id is not null
      ), folded as (
        select chain.* from chain join ${users} as u on u.id = chain.keeper::uuid where u.status <> 'merged'
      )
      ${sql.join(counts, sql` union all `)}
      order by 2, 4`),
  );
  const out = new Map<string, StrandedAccount>();
  for (const r of found) {
    const account = out.get(r.closed) ?? { tenantId: r.tenant_id, from: r.closed, into: r.keeper, rows: {} };
    account.rows[r.name] = r.n;
    out.set(r.closed, account);
  }
  return [...out.values()];
}

/** The ids of the users whom a partner link brought, and of the accounts that these users merged into, as text. */
export const broughtUsers = (): SQL => sql`(
  with recursive brought as (
    select ${claims.inviteeId} as id from ${claims} where ${claims.partnerLinkId} is not null and ${claims.state} <> 'rejected'
    union
    select u.merged_into_id::uuid from brought join ${users} as u on u.id = brought.id where u.status = 'merged' and u.merged_into_id is not null
  ) select id::text from brought)`;

/** Who brought each user, by user id. A user whom no live partner brought is absent. */
export async function bringersOf(db: Db, userIds: readonly string[]): Promise<Map<string, Bringer>> {
  if (userIds.length === 0) return new Map();
  const ids = sql.join([...new Set(userIds)].map((id) => sql`(${id}::uuid)`), sql`, `);
  const ms = (at: SQL): SQL => sql`(extract(epoch from ${at}) * 1000)::float8`;
  const found = rowsOf<{ user_id: string; invitee: string; inviter: string; claimed: number; partner_id: string; slug: string; owner: string; currency: string; merged: number | null }>(
    await db.execute(sql`
      with recursive given(id) as (values ${ids}), people as (
        select id as root, id from given
        union all
        select people.root, u.id from people join ${users} as u on u.merged_into_id = people.id::text and u.status = 'merged'
      )
      select distinct on (people.root) people.root::text as user_id, ${claims.inviteeId}::text as invitee, ${claims.inviterId}::text as inviter, ${ms(sql`${claims.claimedAt}`)} as claimed,
        ${partners.id}::text as partner_id, ${partners.slug} as slug, ${partners.ownerId}::text as owner, ${partners.currency} as currency,
        (select ${ms(sql`max(m.finished_at)`)} from ${merges} as m join people as p on m.from_user_id = p.id::text where p.root = people.root and p.id <> p.root and m.state = 'done') as merged
      from people
        join ${claims} on ${claims.inviteeId} = people.id and ${claims.state} <> 'rejected'
        join ${links} on ${links.id} = ${claims.partnerLinkId}
        join ${partners} on ${partners.id} = ${links.partnerId} and ${partners.status} <> 'removed'
      order by people.root, ${claims.claimedAt}`),
  );
  return new Map(
    found.map((r) => [
      r.user_id,
      {
        inviteeId: r.invitee,
        inviterId: r.inviter,
        claimedAt: new Date(r.claimed),
        partnerId: r.partner_id,
        slug: r.slug,
        ownerId: r.owner,
        currency: r.currency,
        mergedAt: r.merged === null ? null : new Date(r.merged),
      },
    ]),
  );
}
