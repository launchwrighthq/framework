// The campaign list and the stats drawer.
import { consolePage, Link, useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Button, Sheet } from '@launchwrighthq/ui/react';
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

/** The stats of one campaign in a drawer: totals, then one row per A/B group and per channel. */
export function StatsDrawer({ campaign, onClose }: { campaign: CampaignView | null; onClose: () => void }): ReactNode {
  const { client } = useConsole();
  const id = campaign?.id ?? '';
  const read = useCallback((signal: AbortSignal) => client.get<StatsView>(`/broadcasts/${encodeURIComponent(id)}/stats`, undefined, signal), [client, id]);
  const poll = usePoll(read, campaign !== null && campaign.state === 'sending' ? POLL_MS : null, { key: id, skip: campaign === null });
  const s = poll.data;
  return (
    <Sheet open={campaign !== null} onClose={onClose} title={campaign === null ? '' : `Stats of ${campaign.name}`}>
      {poll.error !== null && s === undefined ? <p role="alert">The stats did not load: {poll.error.message}</p> : null}
      {s === undefined ? (
        <p aria-busy="true">Loading the stats.</p>
      ) : (
        <>
          <p>
            Recipients: {s.recipients}. Without an address: {s.unreached}.
          </p>
          <table className="lw-console-table" aria-label="Stats per group">
            <thead>
              <tr>
                <th scope="col">Group</th>
                <th scope="col" className="lw-console-num">
                  Recipients
                </th>
                {STAT_FIGURES.map(([key, label]) => (
                  <th key={key} scope="col" className="lw-console-num">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">All</th>
                <td className="lw-console-num">{s.recipients}</td>
                {STAT_FIGURES.map(([key]) => (
                  <td key={key} className="lw-console-num">
                    {s.totals[key]}
                  </td>
                ))}
              </tr>
              {s.groups
                .filter((g) => g.group !== null)
                .map((g) => (
                  <tr key={g.group}>
                    <th scope="row">{g.group}</th>
                    <td className="lw-console-num">{g.recipients}</td>
                    {STAT_FIGURES.map(([key]) => (
                      <td key={key} className="lw-console-num">
                        {g[key]}
                      </td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
          <table className="lw-console-table" aria-label="Stats per channel">
            <thead>
              <tr>
                <th scope="col">Channel</th>
                {STAT_FIGURES.map(([key, label]) => (
                  <th key={key} scope="col" className="lw-console-num">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {s.channels.map((c) => (
                <tr key={c.channel}>
                  <th scope="row">{c.channel}</th>
                  {STAT_FIGURES.map(([key]) => (
                    <td key={key} className="lw-console-num">
                      {c[key]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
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
      {poll.error !== null && rows === undefined ? <p role="alert">The campaigns did not load: {poll.error.message}</p> : null}
      <div className="lw-console-grid">
        <div className="lw-console-scroll">
          <table className="lw-console-table" aria-label="Campaigns" data-state={rows === undefined ? 'loading' : rows.length === 0 ? 'empty' : 'ready'}>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">State</th>
                <th scope="col">Channels</th>
                <th scope="col" className="lw-console-num">
                  Recipients
                </th>
                <th scope="col">Send time</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(rows ?? []).map((r) => (
                <tr key={r.id}>
                  <th scope="row">
                    <Link to={`/broadcasts/${r.id}`}>{r.name}</Link>
                  </th>
                  <td>{r.state}</td>
                  <td>{r.channels.join(', ')}</td>
                  <td className="lw-console-num">{r.recipientCount}</td>
                  <td>{r.sendAt ?? '-'}</td>
                  <td>
                    <Button size="sm" variant="ghost" onClick={() => setOpen(r)}>
                      Stats
                    </Button>
                    {sender
                      ? (ACTIONS[r.state] ?? []).map(([verb, label]) => (
                          <Button key={verb} size="sm" variant="ghost" disabled={act.busy} onClick={() => void act.run(r, verb)}>
                            {label}
                          </Button>
                        ))
                      : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows !== undefined && rows.length === 0 ? <p className="lw-console-empty">No campaign yet.</p> : null}
      </div>
      <StatsDrawer campaign={open} onClose={() => setOpen(null)} />
    </>
  );
}
