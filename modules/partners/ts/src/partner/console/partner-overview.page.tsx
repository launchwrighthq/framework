/** @jsxImportSource react */
// The Overview page of the partner console: the bot filter and the dashboard board. The bot filter
// narrows every widget to the links of one bot and lives in the address (`?bot=`).
import { consolePage, useConsole, usePoll, useSearchParams } from '@launchwrighthq/console/react';
import { Select } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { OverviewBot } from './figures.tsx';
import { PartnerBoard } from './overview-board.tsx';
import { PanelHead } from './panel-head.tsx';
import { usePartnerScope } from './scope.tsx';
import { partnerNav } from './top-entries.mts';

export const meta = consolePage({
  path: '/',
  permission: 'overview.read',
  kinds: ['partner'],
  title: 'Overview',
  nav: partnerNav('overview'),
});

function BotFilter({ value, onChange }: { value: string; onChange: (bot: string) => void }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const bots = usePoll((signal) => client.get<{ rows: Array<{ id: string; name: string }> }>(scope.path('/overview/bots'), undefined, signal), null, { key: scope.path('') });
  const options = [{ value: '', label: 'All bots' }, ...(bots.data?.rows ?? []).map((b) => ({ value: b.id, label: b.name }))];
  return <Select className="lw-partners-bot-filter" label="Bot" options={options} value={value} onChange={(e) => onChange(e.target.value)} />;
}

/** The Overview panel, for the partner console and the Overview tab of the operator, read only there. */
export function OverviewPanel({ level = 1, readOnly = false }: { level?: 1 | 2; readOnly?: boolean }): ReactNode {
  const { me } = useConsole();
  const [params, setParams] = useSearchParams();
  const bot = params.get('bot') ?? '';
  const pick = (next: string): void => {
    const p = new URLSearchParams(params);
    if (next === '') p.delete('bot');
    else p.set('bot', next);
    setParams(p);
  };
  return (
    <OverviewBot.Provider value={bot === '' ? null : bot}>
      <PanelHead level={level} title="Overview" {...(level === 1 && me.operator?.name ? { description: me.operator.name } : {})} />
      <PartnerBoard readOnly={readOnly} lead={<BotFilter value={bot} onChange={pick} />} />
    </OverviewBot.Provider>
  );
}

export default function PartnerOverview(): ReactNode {
  return <OverviewPanel />;
}
