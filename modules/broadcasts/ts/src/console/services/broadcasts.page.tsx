// The campaign list with its stat strip, and the stats drawer.
import { consolePage, DataGrid, type GridColumn, Icon, PageHeader, PrimaryAction, type RowAction, StatePill, StatStrip, type StatStripCell, TimeCell, useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { EmptyState, Sheet, useNow } from '@launchwrighthq/ui/react';
import { type ReactNode, useCallback, useState } from 'react';
import type { CampaignView, StatsView } from '../../http/campaigns.mts';
import { STATE_PILLS } from './campaign-states.mts';

export const meta = consolePage({
  path: '/broadcasts',
  permission: 'broadcasts.read',
  nav: { group: 'engage', parent: 'notifications', label: 'console.nav.broadcasts', icon: 'bell', order: 20 },
});

type CampaignState = CampaignView['state'];

const STATE_OPTIONS = [{ value: '', label: 'Any state' }, ...Object.entries(STATE_PILLS).map(([value, pill]) => ({ value, label: pill.label }))];

const DAY_MS = 86_400_000;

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
  { key: 'name', label: 'Name', kind: 'link', grow: true, sortable: true, cell: { href: (r) => `/broadcasts/${r.id}` } },
  { key: 'state', label: 'State', sortable: true, render: (r) => <StatePill tone={STATE_PILLS[r.state].tone}>{STATE_PILLS[r.state].label}</StatePill> },
  { key: 'channels', label: 'Channels', render: (r) => r.channels.join(', ') },
  { key: 'recipientCount', label: 'Recipients', kind: 'number', sortable: true },
  { key: 'sendAt', label: 'Send time', sortable: true, render: (r) => <TimeCell at={r.sendAt ?? r.startedAt} /> },
  { key: 'createdAt', label: 'Created', sortable: true, hidden: true, render: (r) => <TimeCell at={r.createdAt} /> },
];

/** The time a campaign went out or goes out, in milliseconds, or null for a draft. */
const sendMs = (c: CampaignView): number | null => {
  const at = c.startedAt ?? c.sendAt;
  return at === null ? null : Date.parse(at);
};

/** The cards over the list: the campaigns, the scheduled and the sending ones, and the recipients of the last 7 days against the 7 days before. */
export function campaignFigures(rows: readonly CampaignView[], now: number): StatStripCell[] {
  const count = (state: CampaignState): number => rows.filter((r) => r.state === state).length;
  const reached = (fromDays: number, toDays: number): number =>
    rows.reduce((sum, r) => {
      const at = sendMs(r);
      return at !== null && at <= now - fromDays * DAY_MS && at > now - toDays * DAY_MS ? sum + r.recipientCount : sum;
    }, 0);
  const week = reached(0, 7);
  return [
    { key: 'campaigns', label: 'Campaigns', value: rows.length.toLocaleString('en-US') },
    { key: 'scheduled', label: 'Scheduled', value: count('scheduled').toLocaleString('en-US') },
    { key: 'sending', label: 'Sending now', value: count('sending').toLocaleString('en-US') },
    { key: 'recipients', label: 'Recipients, last 7 days', value: week.toLocaleString('en-US'), delta: { current: week, prior: reached(7, 14) } },
  ];
}

/** The page of a tenant with no campaign: the action opens the composer. */
function NoCampaigns({ writer }: { writer: boolean }): ReactNode {
  return (
    <EmptyState
      className="lw-console-empty"
      title={
        <>
          <Icon name="megaphone" size={20} /> No campaign yet.
        </>
      }
      description="A campaign sends one message to an audience, now or at a set time."
      actions={writer ? <PrimaryAction label="New broadcast" to="/broadcasts/new" /> : undefined}
    />
  );
}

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

/** The grid of the campaigns, with a state filter and a search by name. */
function CampaignGrid({ rows, error, onRetry, actions }: { rows: CampaignView[] | undefined; error: Error | null; onRetry: () => void; actions: (r: CampaignView) => RowAction[] }): ReactNode {
  return (
    <DataGrid<CampaignView>
      id="broadcasts"
      label="Campaigns"
      rows={rows}
      error={error}
      onRetry={onRetry}
      rowKey={(r) => r.id}
      search="campaigns"
      filters={[{ key: 'state', label: 'State', type: 'select', options: STATE_OPTIONS }]}
      defaultSort={{ key: 'createdAt', dir: 'desc' }}
      columns={CAMPAIGN_COLUMNS}
      rowActions={actions}
    />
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
  const now = useNow({ tickMs: 0 });
  const rows = poll.data?.rows;
  const sender = can('broadcasts.send');
  const writer = can('broadcasts.write');
  const actions = (r: CampaignView): RowAction[] => [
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
  ];
  return (
    <>
      {writer ? <PageHeader primary={{ label: 'New broadcast', to: '/broadcasts/new' }} /> : null}
      {rows?.length === 0 ? (
        <NoCampaigns writer={writer} />
      ) : (
        <>
          <StatStrip label="Campaign figures" cells={campaignFigures(rows ?? [], now)} loading={rows === undefined} />
          <CampaignGrid rows={rows} error={rows === undefined ? poll.error : null} onRetry={poll.refresh} actions={actions} />
        </>
      )}
      <StatsDrawer campaign={open} onClose={() => setOpen(null)} />
    </>
  );
}
