/** @jsxImportSource react */
// The operator Bots page in the Growth group: every partner bot with its partner, its seven
// activation steps and where it stands, the free bots of the manager's pool, and a sheet per bot.
// It needs the leaf `partners.bots`; the requests of the bots stay in Partner requests too.
import { consolePage, DataGrid, type GridQuery, useConsole, usePoll } from '@launchwrighthq/console/react';
import { Badge, SectionHead } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { BotCell } from '../../partner/console/bot-parts.tsx';
import { shortDay } from '../../partner/console/figures.tsx';
import { BotSheet } from './bot-sheet.tsx';
import { type PoolBotRow, Standing, StepTrack } from './bot-steps.tsx';

export const meta = consolePage({
  path: '/partner-bots',
  permission: 'partners.bots',
  title: 'Partner bots',
  nav: { group: 'growth', label: 'Bots', icon: 'bot', order: 46 },
});

type Row = PoolBotRow & { partner: { id: string; slug: string; name: string }; createdAt: string };

interface Page {
  rows: Row[];
  total: number;
  manager: boolean;
}

interface FreeBot {
  telegramBotId: string;
  username: string | null;
  freeSince: string | null;
}

const FILTERS = [
  {
    key: 'filter',
    label: 'State',
    type: 'select' as const,
    options: [
      { value: '', label: 'Waiting for us' },
      { value: 'live', label: 'Live' },
      { value: 'all', label: 'All states' },
    ],
  },
];

function Pool({ rows }: { rows: readonly FreeBot[] }): ReactNode {
  if (rows.length === 0) return null;
  return (
    <DataGrid<FreeBot>
      id="partner-bots-pool"
      label="In our pool"
      plain
      rows={rows}
      rowKey={(p) => p.telegramBotId}
      columns={[
        { key: 'username', label: 'Free bot', grow: true, render: (p) => (p.username === null ? `Bot ${p.telegramBotId}` : `@${p.username}`) },
        { key: 'freeSince', label: 'Free since', render: (p) => (p.freeSince === null ? 'Never leased' : shortDay(p.freeSince)) },
      ]}
    />
  );
}

export default function PartnerBots(): ReactNode {
  const { client } = useConsole();
  const [open, setOpen] = useState<string | null>(null);
  const [stamp, setStamp] = useState(0);
  const [manager, setManager] = useState<boolean | null>(null);
  const pool = usePoll((signal) => client.get<{ rows: FreeBot[] }>('/partner-bots/pool', undefined, signal), 60_000, { key: 'pool' });
  const source = async (q: GridQuery, signal: AbortSignal): Promise<Page> => {
    const f = q.filters;
    const page = await client.get<Page>('/partner-bots', { filter: f.filter === undefined || f.filter === '' ? 'open' : f.filter, page: q.page, pageSize: q.pageSize, ...(f.q ? { q: f.q.trim() } : {}) }, signal);
    setManager(page.manager);
    return page;
  };
  const free = pool.data?.rows ?? [];
  return (
    <>
      <SectionHead level={1} title="Partner bots" description="The manager bot sends each new Telegram bot here. A lease ties it to a partner." status={<Badge>{`Free in the pool: ${free.length}`}</Badge>} />
      {manager === false ? <p role="alert">The app runs no manager bot, so no bot goes live. Set config telegram.managed.</p> : null}
      <DataGrid<Row>
        id="partner-bots"
        label="Partner bots"
        source={source}
        refreshKey={String(stamp)}
        rowKey={(r) => r.id}
        filters={FILTERS}
        search="bots or partners"
        emptyText="No bots here."
        onRowClick={(r) => setOpen(r.id)}
        columns={[
          { key: 'name', label: 'Bot', grow: true, render: (r) => <BotCell name={r.name} username={r.username} suggested={r.suggestedUsername} /> },
          { key: 'partner', label: 'Partner', render: (r) => <span className="lw-partners-stack"><span>{r.partner.name}</span><small>{r.partner.slug}</small></span> },
          { key: 'activation', label: 'Activation', render: (r) => <StepTrack name={r.name} lease={r.lease} /> },
          { key: 'state', label: 'State', render: (r) => <Standing row={r} /> },
          { key: 'createdAt', label: 'Since', render: (r) => shortDay(r.createdAt) },
        ]}
      />
      <Pool rows={free} />
      {open !== null ? (
        <BotSheet
          id={open}
          onClose={() => setOpen(null)}
          onChanged={() => {
            setStamp((n) => n + 1);
            pool.refresh();
          }}
        />
      ) : null}
    </>
  );
}
