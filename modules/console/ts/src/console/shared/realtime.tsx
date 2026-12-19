// The realtime cards of the online users page and the dashboard: the users online now by country on
// the kit world map, and by page and by country as bar lists. They read the presence of the
// `analytics` module, whose beat meta carries `country` (ISO alpha-2) and `page` when the client
// sends them.
import { BlockSkeleton, Card } from '@launchwrighthq/ui/react';
import { lazy, type ReactNode, Suspense } from 'react';
import { BarList, type BarRow } from '../../react/services/bar-list.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { type Poll, usePoll } from '../../react/services/data.mts';
import { WORLD_MAP_HEIGHT, WORLD_MAP_WIDTH } from '../../react/services/world-map-size.mts';

/** The world map chunk. A test loads it with `loadWorldMap` before it renders a map. */
export const loadWorldMap = () => import('../../react/services/world-map.tsx');
const WorldMap = lazy(loadWorldMap);

/**
 * The fields of `GET /online` that the cards read. The endpoint file imports the optional peer
 * `@launchwrighthq/analytics`, so a type import of it fails the type check of a project without
 * the peer.
 */
export interface PresenceRow {
  actorId: string;
  meta: Record<string, unknown>;
  lastBeatAt: string;
}

export interface PresenceView {
  count: number;
  rows: readonly PresenceRow[];
  /** Distinct users of the last 30 minutes and of the last 5 minutes. */
  last30: number;
  last5: number;
  /** The users of each minute of the last 30 minutes, oldest first. */
  minutes: ReadonlyArray<{ at: string; users: number }>;
}

/** The online users, read again every 10 s. */
export function useOnline(): Poll<PresenceView> {
  const { client } = useConsole();
  return usePoll((signal) => client.get<PresenceView>('/online', undefined, signal), 10_000, { cacheKey: 'online.rows' });
}

/** The text of a meta key of a beat, or null. */
export function metaText(row: PresenceRow, key: string): string | null {
  const value = row.meta[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

/** The users per value of a meta key, largest first, with the share of every user online. */
export function countBy(rows: readonly PresenceRow[], key: string): Array<{ key: string; value: number; share: number }> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const value = metaText(row, key);
    if (value !== null) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts.entries()].map(([k, value]) => ({ key: k, value, share: rows.length === 0 ? 0 : value / rows.length })).sort((a, b) => b.value - a.value || (a.key < b.key ? -1 : 1));
}

const count = (n: number): string => new Intl.NumberFormat('en-US').format(n);
const regions = new Intl.DisplayNames(['en'], { type: 'region' });

/** The English name of an ISO 3166 alpha-2 code, else the text as it is. */
export function countryName(code: string): string {
  return /^[A-Z]{2}$/.test(code) ? (regions.of(code) ?? code) : code;
}

/** The height of the map placeholder at a card width of 600 px. */
export const MAP_PLACEHOLDER = <BlockSkeleton height={Math.round((WORLD_MAP_HEIGHT / WORLD_MAP_WIDTH) * 600)} />;

/** The world map of the users online now, by the country of their beat. */
export function OnlineMapView({ rows, loading }: { rows: readonly PresenceRow[]; loading: boolean }): ReactNode {
  const values = new Map(countBy(rows, 'country').map((c) => [c.key, c.value]));
  return (
    <Suspense fallback={MAP_PLACEHOLDER}>
      <WorldMap values={values} label="Users online now by country" metric="Online now" formatValue={count} loading={loading} />
    </Suspense>
  );
}

/** The users online now on the world map, in a card. */
export function OnlineMap({ online }: { online: Poll<PresenceView> }): ReactNode {
  return (
    <Card title="Realtime users" description={online.data === undefined ? undefined : `${count(online.data.count)} online now`} className="lw-console-map-card">
      <OnlineMapView rows={online.data?.rows ?? []} loading={online.data === undefined && online.error === null} />
    </Card>
  );
}

/** The users online now per page of the app. */
export function OnlineByPage({ online }: { online: Poll<PresenceView> }): ReactNode {
  const rows: BarRow[] = countBy(online.data?.rows ?? [], 'page').map((c) => ({ key: c.key, label: c.key, value: c.value, share: c.share }));
  return (
    <Card title="Users by page" description="Where the users online are now">
      <BarList label="Users online now by page" rows={rows} formatValue={count} emptyText="Nobody is online now." loading={online.data === undefined && online.error === null} />
    </Card>
  );
}

/** The users online now per country, with the English name of each country. */
export function OnlineByCountry({ online }: { online: Poll<PresenceView> }): ReactNode {
  const rows: BarRow[] = countBy(online.data?.rows ?? [], 'country').map((c) => ({ key: c.key, label: countryName(c.key), value: c.value, share: c.share }));
  return (
    <Card title="Users by country" description="Where the users online are from">
      <BarList label="Users online now by country" rows={rows} formatValue={count} emptyText="Nobody is online now." loading={online.data === undefined && online.error === null} />
    </Card>
  );
}
