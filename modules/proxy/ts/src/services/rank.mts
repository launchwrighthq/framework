// The pure ranking steps: country first, profile order, closest address, least loaded.
import { isIP } from 'node:net';
import { nearestCountry, type NearestResult } from './geo.mts';

/** One exit that a new assignment may take, or one session that a gateway profile may mint. */
export interface Candidate {
  /** The exit row id. Null for a session that a gateway or mobile profile mints. */
  exitId: string | null;
  profile: string;
  /** The exit country. Null for a minted session and for an exit without a country. */
  country: string | null;
  /** For a minted session: the served countries, or null for every country. */
  serves?: readonly string[] | null;
  exitIp: string | null;
  /** Live assignments of the task on this exit. */
  load: number;
  lastSeenAt: Date | null;
}

export interface RankInput {
  candidates: readonly Candidate[];
  chain: readonly string[];
  target?: string | undefined;
  strictCountry: boolean;
  /** The exit address of the holder's previous assignment in this task. */
  previousIp?: string | null | undefined;
  nearest?: (target: string, served: Iterable<string>) => NearestResult;
}

export interface Ranking {
  /** The target country, the nearest served country, or undefined when every country is a target. */
  country?: string;
  /** The candidates of one country and one profile, best first. */
  ranked: Candidate[];
  /** Country codes that the centroid table does not hold. */
  unknown: string[];
}

function inCountry(c: Candidate, country: string): boolean {
  if (c.exitId === null) return c.serves === null || c.serves === undefined || c.serves.includes(country);
  return c.country === country;
}

function servedCountries(candidates: readonly Candidate[]): string[] {
  const out = new Set<string>();
  for (const c of candidates) {
    if (c.exitId === null) for (const code of c.serves ?? []) out.add(code);
    else if (c.country !== null) out.add(c.country);
  }
  return [...out];
}

/** The groups of an address: 4 octets for IPv4, 8 hextets for IPv6. Undefined for a non-address. */
function groupsOf(ip: string): { v: 4 | 6; groups: number[] } | undefined {
  const kind = isIP(ip);
  if (kind === 4) return { v: 4, groups: ip.split('.').map(Number) };
  if (kind !== 6) return undefined;
  let text = ip.toLowerCase().split('%')[0] as string;
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (tail) {
    const [a, b, c, d] = (tail[1] as string).split('.').map(Number) as [number, number, number, number];
    text = `${text.slice(0, -(tail[1] as string).length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, rest] = text.split('::') as [string, string | undefined];
  const left = head === '' ? [] : head.split(':');
  const right = rest === undefined || rest === '' ? [] : rest.split(':');
  const fill = rest === undefined ? [] : new Array<string>(8 - left.length - right.length).fill('0');
  return { v: 6, groups: [...left, ...fill, ...right].map((g) => Number.parseInt(g, 16)) };
}

/**
 * The closeness rank of `ip` to `previous`: 0 for the same /24 (IPv6 /64),
 * 1 for the same /16 (IPv6 /48), 2 for the rest and for an unknown address.
 */
export function closeness(previous: string | null | undefined, ip: string | null): number {
  if (!previous || !ip) return 2;
  const a = groupsOf(previous);
  const b = groupsOf(ip);
  if (a === undefined || b === undefined || a.v !== b.v) return 2;
  const same = (n: number): boolean => a.groups.slice(0, n).every((g, i) => g === b.groups[i]);
  const [near, far] = a.v === 4 ? [3, 2] : [4, 3];
  if (same(near)) return 0;
  return same(far) ? 1 : 2;
}

function compareText(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  return a < b ? -1 : 1;
}

/** The ranking steps. The first candidate of `ranked` wins. */
export function rankCandidates(input: RankInput): Ranking {
  const nearest = input.nearest ?? nearestCountry;
  let pool = input.candidates.filter((c) => input.chain.includes(c.profile));
  let country = input.target;
  let unknown: string[] = [];
  if (input.target !== undefined) {
    const target = input.target;
    const exact = pool.filter((c) => inCountry(c, target));
    if (exact.length > 0) pool = exact;
    else if (input.strictCountry) pool = [];
    else {
      const near = nearest(target, servedCountries(pool));
      unknown = near.unknown;
      const chosen = near.country;
      country = chosen ?? undefined;
      pool = chosen === null ? [] : pool.filter((c) => inCountry(c, chosen));
    }
  }
  const profile = input.chain.find((p) => pool.some((c) => c.profile === p));
  const ranked = pool
    .filter((c) => c.profile === profile)
    .map((c) => ({ c, rank: closeness(input.previousIp, c.exitIp) }))
    .sort(
      (x, y) =>
        x.rank - y.rank ||
        x.c.load - y.c.load ||
        (x.c.lastSeenAt?.getTime() ?? -Infinity) - (y.c.lastSeenAt?.getTime() ?? -Infinity) ||
        compareText(x.c.exitId, y.c.exitId),
    )
    .map((x) => x.c);
  return { ...(country !== undefined ? { country } : {}), ranked, unknown };
}
