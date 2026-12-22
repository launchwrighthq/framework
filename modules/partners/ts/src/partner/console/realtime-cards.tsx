/** @jsxImportSource react */
// The parts of the Realtime page and of the realtime widgets: one read of `GET /realtime` every
// 15 seconds that every card of a page shares, the live line, the counts with the minute bars, the
// map, the sources and Content now.
import { BarList, useConsole, usePoll, type Poll, WORLD_MAP_HEIGHT, WORLD_MAP_WIDTH } from '@launchwrighthq/console/react';
import { StackedBars } from '@launchwrighthq/console/react/charts';
import { EmptyState, MapSkeleton, ToggleGroup } from '@launchwrighthq/ui/react';
import { lazy, type ReactNode, Suspense, useContext, useState } from 'react';
import type { RealtimeWire } from '../../http/realtime.mts';
import { count, OverviewBot } from './figures.tsx';
import { Tile } from './overview-widgets.tsx';
import { usePartnerScope } from './scope.tsx';

/** How often a realtime card reads again, in ms. The server keeps one answer as long. */
export const REALTIME_POLL_MS = 15_000;

const loadMap = () => import('@launchwrighthq/console/world-map');
const WorldMap = lazy(loadMap);
/** Loads the map chunk before a test renders it. */
export const preloadRealtimeMap = (): Promise<unknown> => loadMap();

/** The realtime figures of the partner of the scope, narrowed by the bot filter of the Overview. */
export function useRealtime(): Poll<RealtimeWire> {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const bot = useContext(OverviewBot);
  const query = bot === null ? {} : { bot };
  const key = `partners.realtime:${scope.path('')}:${bot ?? ''}`;
  return usePoll((signal) => client.get<RealtimeWire>(scope.path('/realtime'), query, signal), REALTIME_POLL_MS, { key, cacheKey: key });
}

/** `09:41:20 UTC`. */
const clockTime = (iso: string): string => `${new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZone: 'UTC' })} UTC`;

/** The live dot and the time of the answer on screen. */
export function LiveLine({ data }: { data: RealtimeWire | undefined }): ReactNode {
  if (data === undefined) return null;
  return (
    <span className="lw-partners-muted" data-live="true" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 4, background: 'var(--lw-color-success)' }} />
      <strong style={{ color: 'var(--lw-color-success)' }}>Live</strong>
      {`Updated ${clockTime(data.at)}`}
    </span>
  );
}

/** What a card shows while the app records no presence. */
export const REALTIME_OFF = <EmptyState title="Realtime is off" description="The app records no presence of its users." />;

const minuteLabel = (iso: string, last: string): string => {
  const ago = Math.round((new Date(last).getTime() - new Date(iso).getTime()) / 60_000);
  return ago === 0 ? 'now' : `-${ago} min`;
};

/** The two counts and the users per minute of the last 30 minutes. */
export function OnlineCounts({ data, height = 240 }: { data: RealtimeWire; height?: number }): ReactNode {
  const last = data.minutes.at(-1)?.at ?? data.at;
  return (
    <div className="lw-partners-stack" style={{ gap: 16 }}>
      <div className="lw-partners-tiles" role="group" aria-label="Users online">
        <Tile label="Online now" value={count(data.now)} hint="a beat in the last 5 minutes" />
        <Tile label="Last 30 minutes" value={count(data.last30)} hint="users seen at least once" />
      </div>
      <StackedBars
        label="Users per minute"
        rows={data.minutes.map((m) => ({ at: m.at, users: m.users }))}
        series={[{ key: 'users', label: 'Users' }]}
        formatValue={(n) => count(n)}
        formatTime={(at) => minuteLabel(String(at), last)}
        height={height}
        ticks={{ y: 4, x: 4 }}
      />
    </div>
  );
}

/** The map of the users online now and their countries as a list. */
export function OnlinePlaces({ data }: { data: RealtimeWire }): ReactNode {
  const values = new Map(data.countries.flatMap((c) => (c.country === null ? [] : [[c.country, c.users] as const])));
  const total = data.countries.reduce((n, c) => n + c.users, 0);
  const rows = data.countries.map((c) => ({ key: c.country ?? 'unknown', label: c.country === null ? 'Unknown' : countryName(c.country), value: c.users, share: total === 0 ? null : c.users / total }));
  return (
    <div className="lw-partners-stack" style={{ gap: 12 }}>
      <Suspense fallback={<MapSkeleton width={WORLD_MAP_WIDTH} height={WORLD_MAP_HEIGHT} />}>
        <WorldMap values={values} label="Users online now by country" metric="Online now" formatValue={(n) => count(n)} countryName={countryName} />
      </Suspense>
      <BarList label="Users online now by country" rows={rows} top={4} formatValue={(n) => count(n)} emptyText="Nobody is online now." />
    </div>
  );
}

const regionNames = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;

/** The English name of a country code, else the code. */
function countryName(code: string): string {
  try {
    return regionNames?.of(code) ?? code;
  } catch (err) {
    if (err instanceof RangeError) return code;
    throw err;
  }
}

type Dimension = keyof RealtimeWire['sources'];

const DIMENSIONS: ReadonlyArray<{ value: Dimension; label: string }> = [
  { value: 'kind', label: 'Kind' },
  { value: 'channel', label: 'Channel' },
  { value: 'link', label: 'Link' },
  { value: 'campaign', label: 'Campaign' },
];

/** The users online now by one source: link kind, channel, link or campaign. */
export function SourceList({ data, first = 'link' }: { data: RealtimeWire; first?: Dimension }): ReactNode {
  const scope = usePartnerScope();
  const [by, setBy] = useState<Dimension>(first);
  const items = DIMENSIONS.filter((d) => d.value !== 'campaign' || scope.hasFeature('campaigns'));
  const rows = data.sources[by].map((r) => ({ key: r.key === '' ? '-' : r.key, label: r.label, value: r.users, share: data.now === 0 ? null : r.users / data.now }));
  return (
    <div className="lw-partners-stack" style={{ gap: 12 }}>
      <ToggleGroup label="Users by" items={items} value={by} onChange={(v) => setBy(items.find((i) => i.value === v)?.value ?? 'link')} />
      {data.now === 0 ? (
        <EmptyState title="No users online now" description="A source shows once a user of the partner is online." />
      ) : (
        <BarList label={`Users online now by ${by}`} rows={rows} top={5} formatValue={(n) => count(n)} />
      )}
    </div>
  );
}

/** The content that the users online now are on, the most users first. */
export function ContentNowList({ data, top = 10 }: { data: RealtimeWire; top?: number }): ReactNode {
  if (data.content.length === 0) return <EmptyState title="Nobody is on any content now" description="Content shows once a user of the partner opens it." />;
  return (
    <ul aria-label="Content now" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 12 }}>
      {data.content.slice(0, top).map((c) => (
        <li key={`${c.kind}:${c.key}`} style={{ display: 'grid', gridTemplateColumns: '48px minmax(0, 1fr) auto', gap: 12, alignItems: 'center' }}>
          {c.art === null ? (
            <span aria-hidden="true" style={{ width: 48, height: 48, borderRadius: 8, background: 'var(--lw-color-primary-container)' }} />
          ) : (
            <img src={c.art} alt="" width={48} height={48} style={{ borderRadius: 8, objectFit: 'cover' }} />
          )}
          <span className="lw-partners-stack">
            <strong>{c.title}</strong>
            <small>{c.kindLabel}</small>
          </span>
          <span className="lw-partners-num">
            <strong>{`${count(c.count)} users`}</strong>
          </span>
        </li>
      ))}
    </ul>
  );
}
