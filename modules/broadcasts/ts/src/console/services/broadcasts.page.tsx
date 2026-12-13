// The campaign list and the stats drawer.
import { consolePage, DataGrid, type GridColumn, Link, type RowAction, useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Sheet } from '@launchwrighthq/ui/react';
import { type ReactNode, useCallback, useState } from 'react';
import type { CampaignView, StatsView } from '../../http/campaigns.mts';

export const meta = consolePage({
  path: '/broadcasts',
  permission: 'broadcasts.read',
  title: 'Broadcasts',
  nav: { group: 'content', label: 'console.nav.broadcasts', icon: 'bell', order: 60 },
});

/** The figure columns of the stats drawer, in table order. */
export const STAT_FIGURES = [
  ['sent', 'Sent'],
  ['failed', 'Failed'],
  ['pending', 'Pending'],
  ['opened', 'Opened'],
  ['converted', 'Converted'],
] as const;

/** The state actions of a row: the verb and its label, for the states that allow it. */
const ACTIONS: Record<string, Array<['pause' | 'resume' | 'cancel', string]>> = {
  draft: [['cancel', 'Cancel']],
  scheduled: [['cancel', 'Cancel']],
  sending: [
    ['pause', 'Pause'],
    ['cancel', 'Cancel'],
  ],
  paused: [
    ['resume', 'Resume'],
    ['cancel', 'Cancel'],
  ],
};

const POLL_MS = 5000;

type Figures = Pick<StatsView['totals'], (typeof STAT_FIGURES)[number][0]>;
/** One row of the group table: the totals of every recipient first, then one row per A/B group. */
type GroupStats = Figures & { id: string; group: string; recipients: number };
type ChannelStats = StatsView['channels'][number];

const figureColumns = <R extends Figures>(): GridColumn<R>[] => STAT_FIGURES.map(([key, label]): GridColumn<R> => ({ key, label, kind: 'number' }));

const GROUP_COLUMNS: GridColumn<GroupStats>[] = [{ key: 'group', label: 'Group' }, { key: 'recipients', label: 'Recipients', kind: 'number' }, ...figureColumns<GroupStats>()];
const CHANNEL_COLUMNS: GridColumn<ChannelStats>[] = [{ key: 'channel', label: 'Channel' }, ...figureColumns<ChannelStats>()];

const CAMPAIGN_COLUMNS: GridColumn<CampaignView>[] = [
  { key: 'name', label: 'Name', kind: 'link', grow: true, cell: { href: (r) => `/broadcasts/${r.id}` } },
  { key: 'state', label: 'State' },
  { key: 'channels', label: 'Channels', render: (r) => r.channels.join(', ') },
  { key: 'recipientCount', label: 'Recipients', kind: 'number' },
  { key: 'sendAt', label: 'Send time', render: (r) => r.sendAt ?? '-' },
];

function groupRows(s: StatsView): GroupStats[] {
  const all: GroupStats = { id: 'all', group: 'All', recipients: s.recipients, ...s.totals };
  const groups = s.groups.flatMap((g) => (g.group === null ? [] : [{ ...g, id: `group:${g.group}`, group: g.group }]));
  return [all, ...groups];
}

/** The stats of one campaign in a drawer: totals, then one row per A/B group and per channel. */
export function StatsDrawer({ campaign, onClose }: { campaign: CampaignView | null; onClose: () => void }): ReactNode {
  const { client } = useConsole();
  const id = campaign?.id ?? '';
  const read = useCallback((signal: AbortSignal) => client.get<StatsView>(`/broadcasts/${encodeURIComponent(id)}/stats`, undefined, signal), [client, id]);
  const poll = usePoll(read, campaign !== null && campaign.state === 'sending' ? POLL_MS : null, { key: id, skip: campaign === null });
  const s = poll.data;
  return (
    <Sheet open={campaign !== null} onClose={onClose} title={campaign === null ? '' : `Stats of ${campaign.name}`}>
      {poll.error !== null && s === undefined ? (
        <p role="alert">The stats did not load: {poll.error.message}</p>
      ) : (
        <>
          {s === undefined ? null : (
            <p>
              Recipients: {s.recipients}. Without an address: {s.unreached}.
            </p>
          )}
          <DataGrid<GroupStats> id="broadcasts.stats.groups" label="Stats per group" plain rows={s === undefined ? undefined : groupRows(s)} rowKey={(row) => row.id} columns={GROUP_COLUMNS} />
          <DataGrid<ChannelStats> id="broadcasts.stats.channels" label="Stats per channel" plain rows={s?.channels} rowKey={(c) => c.channel} columns={CHANNEL_COLUMNS} />
        </>
      )}
    </Sheet>
  );
}

/** The campaigns of the tenant, newest first, with their state actions and the stats drawer. */
export default function Broadcasts(): ReactNode {
  const { client, can } = useConsole();
  const read = useCallback((signal: AbortSignal) => client.get<{ rows: CampaignView[]; total: number }>('/broadcasts', { pageSize: 100 }, signal), [client]);
  const poll = usePoll(read, POLL_MS, { cacheKey: 'broadcasts.list' });
  const [open, setOpen] = useState<CampaignView | null>(null);
  const act = useWrite((campaign: CampaignView, verb: 'pause' | 'resume' | 'cancel') => client.post<CampaignView>(`/broadcasts/${campaign.id}/${verb}`, {}), {
    onDone: () => poll.refresh(),
    refusals: { 'broadcasts.campaign.state': 'The campaign changed state. The list shows it now.' },
  });
  const rows = poll.data?.rows;
  const sender = can('broadcasts.send');
  return (
    <>
      {can('broadcasts.write') ? (
        <div className="lw-console-actions">
          <Link to="/broadcasts/new" className="lw-button lw-button--primary lw-button--md">
            New campaign
          </Link>
        </div>
      ) : null}
      <DataGrid<CampaignView>
        id="broadcasts"
        label="Campaigns"
        plain
        rows={rows}
        error={rows === undefined ? poll.error : null}
        onRetry={poll.refresh}
        rowKey={(r) => r.id}
        emptyText="No campaign yet."
        columns={CAMPAIGN_COLUMNS}
        rowActions={(r) => [
          { id: 'stats', label: 'Stats', run: () => setOpen(r) },
          ...(sender
            ? (ACTIONS[r.state] ?? []).map(([verb, label]): RowAction => ({
                id: verb,
                label,
                danger: verb === 'cancel',
                disabled: act.busy,
                run: async () => {
                  await act.run(r, verb);
                },
              }))
            : []),
        ]}
      />
      <StatsDrawer campaign={open} onClose={() => setOpen(null)} />
    </>
  );
}
