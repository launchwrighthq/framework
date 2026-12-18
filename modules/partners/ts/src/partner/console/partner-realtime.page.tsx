/** @jsxImportSource react */
// The Realtime page of the partner console: the users of the partner online now, per minute and on
// a map, by source, and the content they are on. It reads again every 15 seconds. The operator sees
// the same panel as a tab of the partner, through the twin route.
import { consolePage } from '@launchwrighthq/console/react';
import { Alert, Card, ChartSkeleton, ListSkeleton } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { PanelHead } from './panel-head.tsx';
import { ContentNowList, LiveLine, OnlineCounts, OnlinePlaces, REALTIME_OFF, SourceList, useRealtime } from './realtime-cards.tsx';
import { partnerNav } from './top-entries.mts';

export const meta = consolePage({
  path: '/realtime',
  permission: 'overview.read',
  kinds: ['partner'],
  title: 'Realtime',
  nav: partnerNav('realtime'),
});

/** The Realtime panel, for the partner console and the Realtime tab of the operator. */
export function RealtimePanel({ level = 1 }: { level?: 1 | 2 }): ReactNode {
  const read = useRealtime();
  const data = read.data;
  const refreshing = read.loading && data !== undefined;
  const live = <LiveLine data={data} />;
  return (
    <div className="lw-partners-stack" style={{ gap: 16 }} data-page="partner-realtime">
      <PanelHead level={level} title="Realtime" {...(level === 1 ? { description: 'Your users in the last 30 minutes. It reads again every 15 seconds.' } : {})} />
      {read.error !== null ? <Alert tone="error" title="The figures did not load">{read.error.message}</Alert> : null}
      {data !== undefined && !data.available ? (
        REALTIME_OFF
      ) : (
        <>
          <Card title="Users online now" hint="Your users with a presence beat in the last 5 minutes." actions={live} refreshing={refreshing}>
            {data === undefined ? (
              <div className="lw-partners-two">
                <ChartSkeleton kind="bars" height={240} />
                <ListSkeleton rows={4} />
              </div>
            ) : (
              <div className="lw-partners-two">
                <OnlineCounts data={data} />
                <OnlinePlaces data={data} />
              </div>
            )}
          </Card>
          <div className="lw-partners-two">
            <Card title="Users by source" hint="Link kind, channel (utm_source), link or campaign." actions={live} refreshing={refreshing}>
              {data === undefined ? <ListSkeleton rows={5} /> : <SourceList data={data} />}
            </Card>
            <Card title="Content now" hint="What your users are on now." actions={live} refreshing={refreshing}>
              {data === undefined ? <ListSkeleton rows={5} /> : <ContentNowList data={data} />}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

export default function PartnerRealtime(): ReactNode {
  return <RealtimePanel />;
}
