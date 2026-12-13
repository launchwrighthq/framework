// Linked accounts: two users that share a device key or an IP in the devices of `auth`. A user
// linked to the source user of a reward earns nothing from it.
import { devices, type Place } from '@launchwrighthq/auth/schema';
import type { Db } from '@launchwrighthq/db';
import { and, eq, inArray } from 'drizzle-orm';

const placeIp = (place: Place | null | undefined): string | undefined => (typeof place?.ip === 'string' && place.ip !== '' ? place.ip : undefined);

/** The users of `candidates` that share a device key or an IP with a device of `userId`. */
export async function linkedUsers(tx: Db, tenantId: string, userId: string, candidates: readonly string[]): Promise<Set<string>> {
  if (candidates.length === 0) return new Set();
  const rows = await tx
    .select({ userId: devices.userId, key: devices.deviceKey, first: devices.firstPlace, last: devices.lastPlace })
    .from(devices)
    .where(and(eq(devices.tenantId, tenantId), inArray(devices.userId, [userId, ...candidates])));
  const own = rows.filter((r) => r.userId === userId);
  const keys = new Set(own.map((r) => r.key));
  const ips = new Set(own.flatMap((r) => [placeIp(r.first), placeIp(r.last)]).filter((ip): ip is string => ip !== undefined));
  const out = new Set<string>();
  for (const r of rows) {
    if (r.userId === null || r.userId === userId) continue;
    if (keys.has(r.key) || [placeIp(r.first), placeIp(r.last)].some((ip) => ip !== undefined && ips.has(ip))) out.add(r.userId);
  }
  return out;
}
