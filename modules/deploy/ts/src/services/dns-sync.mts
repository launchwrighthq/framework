// The A records of a pool: one name that lists the address of each serving member. The autoscaler
// keeps the set in step with the members, and removes a member's record before it drains it.
import { z } from '@launchwrighthq/kernel';
import type { Server } from '../drivers/server/contract.mts';
import { type FetchLike, globalFetch, readBody, requestJson } from './http.mts';

/** A set of A records under one name. Zero records is a valid state. */
export interface RecordSet {
  readonly name: string;
  addresses(): Promise<string[]>;
  add(address: string): Promise<void>;
  remove(address: string): Promise<void>;
}

export interface SyncResult {
  added: string[];
  removed: string[];
  /** Why no record was removed, when a serving member has no address. */
  note?: string;
}

/**
 * Makes the set list exactly the IPv4 of the running members. A running member without an
 * address could own any record, so while one exists no record is removed.
 */
export async function syncRecords(set: RecordSet, members: readonly Server[]): Promise<SyncResult> {
  const running = members.filter((m) => m.state === 'running');
  const want = new Set(running.flatMap((m) => (m.ipv4 ? [m.ipv4] : [])));
  const have = await set.addresses();
  const added: string[] = [];
  for (const a of want) {
    if (have.includes(a)) continue;
    await set.add(a);
    added.push(a);
  }
  const unknown = running.filter((m) => !m.ipv4).map((m) => m.name);
  if (unknown.length > 0) return { added, removed: [], note: `${unknown.join(', ')} has no address: no record of ${set.name} is removed` };
  const removed: string[] = [];
  for (const a of have) {
    if (want.has(a)) continue;
    await set.remove(a);
    removed.push(a);
  }
  return { added, removed };
}

export const cloudflareRecordsConfig = z.object({
  /** A Cloudflare API token with DNS edit on the zone. */
  token: z.string().min(1),
  zoneId: z.string().min(1),
  /** The record name, for example `origin.example.com`. */
  name: z.string().min(1),
  ttl: z.number().int().min(60).max(86_400).default(60),
  url: z.url().default('https://api.cloudflare.com/client/v4'),
});

const listed = z.object({ success: z.literal(true), result: z.array(z.object({ id: z.string(), content: z.string() })) });
const done = z.object({ success: z.literal(true) });

/** The A records of one name in a Cloudflare zone, not proxied, so each address answers itself. */
export function cloudflareRecordSet(cfg: Record<string, unknown>, fetchFn: FetchLike = globalFetch): RecordSet {
  const c = cloudflareRecordsConfig.parse(cfg);
  const base = `${c.url}/zones/${encodeURIComponent(c.zoneId)}/dns_records`;
  const headers = { authorization: `Bearer ${c.token}`, 'content-type': 'application/json' };
  const list = async (): Promise<Array<{ id: string; content: string }>> => {
    const res = await requestJson(fetchFn, 'target', 'cloudflare', { url: `${base}?type=A&name=${encodeURIComponent(c.name)}&per_page=100`, headers }, `the records of ${c.name}`);
    return readBody(listed, res.body, 'target', 'cloudflare', 'records').result;
  };
  return {
    name: c.name,
    addresses: async () => (await list()).map((r) => r.content),
    async add(address) {
      const body = JSON.stringify({ type: 'A', name: c.name, content: address, ttl: c.ttl, proxied: false });
      const res = await requestJson(fetchFn, 'target', 'cloudflare', { method: 'POST', url: base, headers, body }, `add ${address} to ${c.name}`);
      readBody(done, res.body, 'target', 'cloudflare', 'record');
    },
    async remove(address) {
      for (const r of (await list()).filter((x) => x.content === address)) {
        const res = await requestJson(fetchFn, 'target', 'cloudflare', { method: 'DELETE', url: `${base}/${encodeURIComponent(r.id)}`, headers }, `remove ${address} from ${c.name}`);
        readBody(z.object({ result: z.object({ id: z.string() }) }), res.body, 'target', 'cloudflare', 'record');
      }
    },
  };
}
