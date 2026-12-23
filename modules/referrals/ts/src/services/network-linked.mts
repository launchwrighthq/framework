// Linked accounts: two users that share a device key or an IP in the devices of `auth`. A claim
// between two linked accounts is held, and a linked account earns nothing from the other.
import { devices, type Place } from '@launchwrighthq/auth/schema';
import type { Db } from '@launchwrighthq/db';
import { and, eq, inArray, or, sql } from 'drizzle-orm';

/** One side of the check: a user, with the visitor and the IP of its sign-up when they are known. */
export interface LinkSubject {
  userId: string;
  visitorId?: string | null;
  ip?: string | undefined;
}

/** The IP of a place, when it has one. */
export const placeIp = (place: Place | null | undefined): string | undefined => (typeof place?.ip === 'string' && place.ip !== '' ? place.ip : undefined);

const ipsOf = (d: { first: Place; last: Place }): string[] => [placeIp(d.first), placeIp(d.last)].filter((ip): ip is string => ip !== undefined);

/**
 * The users of `candidates` that share a device key with `subject`, or an IP that at most
 * `ipMaxAccounts` accounts use. More accounts mean a shared address, such as an office or a mobile
 * carrier. The subject counts as one of them, also before its first device report.
 */
export async function linkedUsers(tx: Db, tenantId: string, subject: LinkSubject, candidates: readonly string[], ipMaxAccounts: number): Promise<Set<string>> {
  if (candidates.length === 0) return new Set();
  const columns = { userId: devices.userId, key: devices.deviceKey, first: devices.firstPlace, last: devices.lastPlace };
  const owner = subject.visitorId == null ? eq(devices.userId, subject.userId) : or(eq(devices.userId, subject.userId), eq(devices.visitorId, subject.visitorId));
  const own = await tx.select(columns).from(devices).where(and(eq(devices.tenantId, tenantId), owner));
  const keys = new Set(own.map((d) => d.key));
  const ips = new Set([...(subject.ip === undefined ? [] : [subject.ip]), ...own.flatMap(ipsOf)]);
  const theirs = await tx
    .select(columns)
    .from(devices)
    .where(and(eq(devices.tenantId, tenantId), inArray(devices.userId, [...candidates])));
  const out = new Set<string>();
  const sharing: Array<{ userId: string; ip: string }> = [];
  for (const d of theirs) {
    if (d.userId === null || d.userId === subject.userId) continue;
    if (keys.has(d.key)) out.add(d.userId);
    for (const ip of ipsOf(d)) if (ips.has(ip)) sharing.push({ userId: d.userId, ip });
  }
  const open = sharing.filter((s) => !out.has(s.userId));
  if (open.length === 0) return out;
  const others = await otherAccounts(tx, tenantId, subject.userId, [...new Set(open.map((s) => s.ip))], ipMaxAccounts);
  for (const s of open) if ((others.get(s.ip) ?? 0) + 1 <= ipMaxAccounts) out.add(s.userId);
  return out;
}

/**
 * The count of the accounts except `userId` that use each IP, exact up to `most`. An address of a
 * mobile carrier has a very large number of accounts, so each place reads `most` of them and stops.
 */
async function otherAccounts(tx: Db, tenantId: string, userId: string, ips: readonly string[], most: number): Promise<Map<string, number>> {
  const list = sql.join(
    ips.map((ip) => sql`(${ip}::text)`),
    sql`, `,
  );
  const usersAt = (place: 'first_place' | 'last_place') => sql`
    (select distinct d.user_id from ${devices} d
      where d.tenant_id = ${tenantId} and (d.${sql.raw(place)}->>'ip') = p.ip and d.user_id is not null and d.user_id <> ${userId}
      order by d.user_id limit ${most})`;
  const found = await tx.execute(sql`
    select p.ip, (select count(*) from (${usersAt('first_place')} union ${usersAt('last_place')}) u)::int as n
      from (values ${list}) as p (ip)`);
  return new Map((found as unknown as { rows: Array<{ ip: string; n: number }> }).rows.map((r) => [r.ip, Number(r.n)]));
}
