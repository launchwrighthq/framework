/** @jsxImportSource react */
// The realtime widgets of the partner Overview: Users online now, Users by source and Content now.
// They share one read of `GET /realtime` with the Realtime page and have no range, since each counts
// now and the last 30 minutes. `PARTNER_WIDGETS` of `overview-catalogue.tsx` lists them.
import { defineWidget, useWidgetData } from '@launchwrighthq/console/react';
import { BlockSkeleton, ChartSkeleton, ListSkeleton } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import type { PartnerWidget } from './overview-catalogue.tsx';
import { ContentNowList, LiveLine, OnlineCounts, REALTIME_OFF, SourceList, useRealtime } from './realtime-cards.tsx';

const USERS_PLACEHOLDER = <ChartSkeleton kind="bars" height={200} />;
const LIST_PLACEHOLDER = <ListSkeleton rows={4} />;

/** `partner.realtime`: the users online now and per minute. */
export function RealtimeUsersWidget(): ReactNode {
  const data = useWidgetData(useRealtime());
  if (data === undefined) return USERS_PLACEHOLDER;
  if (!data.available) return REALTIME_OFF;
  return (
    <>
      <LiveLine data={data} />
      <OnlineCounts data={data} height={140} />
    </>
  );
}

/** `partner.realtime-sources`: the users online now by link kind, channel, link or campaign. */
export function RealtimeSourcesWidget(): ReactNode {
  const data = useWidgetData(useRealtime());
  if (data === undefined) return LIST_PLACEHOLDER;
  if (!data.available) return REALTIME_OFF;
  return (
    <>
      <LiveLine data={data} />
      <SourceList data={data} first="kind" />
    </>
  );
}

/** `partner.content-now`: the first rows of Content now. */
export function ContentNowWidget(): ReactNode {
  const data = useWidgetData(useRealtime());
  if (data === undefined) return LIST_PLACEHOLDER;
  if (!data.available) return REALTIME_OFF;
  return (
    <>
      <LiveLine data={data} />
      <ContentNowList data={data} top={4} />
    </>
  );
}

const realtimeWidget = (id: string, title: string, hint: string, component: PartnerWidget['def']['component'], placeholder: ReactNode): PartnerWidget => ({
  def: defineWidget({ id, title, hint, permission: 'overview.read', placeholder, component }),
  leaves: ['overview.read'],
  size: 2,
});

export const REALTIME_WIDGETS: readonly PartnerWidget[] = [
  realtimeWidget('partner.realtime', 'Users online now', 'Your users online now and per minute over the last 30 minutes.', RealtimeUsersWidget, USERS_PLACEHOLDER),
  realtimeWidget('partner.realtime-sources', 'Users by source', 'Your users online now by link kind, channel, link or campaign.', RealtimeSourcesWidget, LIST_PLACEHOLDER),
  realtimeWidget('partner.content-now', 'Content now', 'What your users are on now.', ContentNowWidget, <BlockSkeleton height={176} />),
];
