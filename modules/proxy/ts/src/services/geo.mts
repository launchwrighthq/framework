// Country nearness by centroid distance. The table is
// `fixtures/geo/country-centroids.json`, which the Python side reads too.
import { readFileSync } from 'node:fs';
import { LaunchwrightError, moduleFixture } from '@launchwrighthq/kernel';

export interface Centroid {
  lat: number;
  lon: number;
}

export type CentroidTable = Readonly<Record<string, Centroid>>;

const EARTH_RADIUS_KM = 6371;
// Two distances closer than 1 mm are a tie, so float noise never decides; the ISO order does.
const TIE_KM = 1e-6;

let loaded: CentroidTable | undefined;

/** The centroid table of the module, read once per process. */
export function centroids(): CentroidTable {
  if (loaded === undefined) {
    try {
      loaded = JSON.parse(readFileSync(moduleFixture(import.meta.url, 'geo/country-centroids.json'), 'utf8')) as CentroidTable;
    } catch (cause) {
      throw new LaunchwrightError('proxy.geo.table', 'Cannot read the country centroid table of the proxy module', { cause });
    }
  }
  return loaded;
}

const toRad = (deg: number): number => (deg * Math.PI) / 180;

/** The haversine distance in km between two centroids. */
export function distanceKm(p: Centroid, q: Centroid): number {
  const dLat = toRad(q.lat - p.lat);
  const dLon = toRad(q.lon - p.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(p.lat)) * Math.cos(toRad(q.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface NearestResult {
  /** The nearest served country, or null when no served country is in the table. */
  country: string | null;
  /** The codes that the table does not hold: the target or served countries. */
  unknown: string[];
}

/**
 * The served country nearest to `target`, ties to the lower ISO code. A served country outside the
 * table is skipped. A target outside the table has no distance: the lowest served ISO code wins.
 */
export function nearestCountry(target: string, served: Iterable<string>, table: CentroidTable = centroids()): NearestResult {
  const codes = [...new Set([...served].map((c) => c.toUpperCase()))].sort();
  const unknown = codes.filter((c) => !Object.hasOwn(table, c));
  const want = target.toUpperCase();
  const known = codes.filter((c) => Object.hasOwn(table, c));
  const from = Object.hasOwn(table, want) ? table[want] : undefined;
  if (from === undefined) return { country: known[0] ?? null, unknown: [want, ...unknown] };
  let best: string | null = null;
  let bestKm = Infinity;
  for (const code of known) {
    const km = distanceKm(from, table[code] as Centroid);
    if (km < bestKm - TIE_KM) {
      bestKm = km;
      best = code;
    }
  }
  return { country: best, unknown };
}
