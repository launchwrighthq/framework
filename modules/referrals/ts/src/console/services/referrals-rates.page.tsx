/** @jsxImportSource react */
// The Rates tab of the Referrals page: the network depth from config, the rate of each level, the
// rate editor with a reason, and the history of rate changes.
import { consolePage, DataGrid, EndpointGrid, type GridColumn, refreshAll, useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Button, Card, Input } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { RateChangeView, RatesView } from '../http/rates.mts';

export const meta = consolePage({
  path: '/referrals/rates',
  permission: 'referrals.read',
  title: 'Referrals',
  section: 'Referrals',
  tab: { label: 'Rates', order: 20 },
});

/** A rate in percent with at most two decimals, 100 at most. */
const PERCENT = /^\d{1,3}(?:\.\d{1,2})?$/;

/** Basis points as a percent, `12.50 %`. */
const percent = (bp: number): string => `${(bp / 100).toFixed(2)} %`;

/** One row of the rates in force: the level, from 1, and its rate in basis points. */
interface LevelRate {
  level: number;
  bp: number;
}

const RATE_COLUMNS: GridColumn<LevelRate>[] = [
  { key: 'level', label: 'Level', kind: 'number' },
  { key: 'bp', label: 'Rate', render: (l) => percent(l.bp) },
];

/** The basis points of a typed percent, or null while the text is not a rate. */
function basisPointsOf(text: string): number | null {
  const t = text.trim();
  if (!PERCENT.test(t)) return null;
  const bp = Math.round(Number(t) * 100);
  return bp <= 10_000 ? bp : null;
}

/** One percent field per level and the reason. Save stays off until each field is a rate and the reason is given. */
function RateEditor({ rates, onSaved }: { rates: number[]; onSaved: () => void }): ReactNode {
  const { client } = useConsole();
  const [texts, setTexts] = useState(() => rates.map((bp) => (bp / 100).toFixed(2)));
  const [reason, setReason] = useState('');
  const parsed = texts.map(basisPointsOf);
  const ready = parsed.every((bp) => bp !== null) && reason.trim() !== '';
  const write = useWrite(() => client.put<RateChangeView>('/referrals/rates', { rates: parsed, reason: reason.trim() }), {
    onDone: () => {
      setReason('');
      onSaved();
    },
  });
  return (
    <Card title="Change the rates" description="The new rates apply to rewards from now. Past rewards keep their rates.">
      {texts.map((text, i) => (
        <Input
          key={`level-${i + 1}`}
          label={`Level ${i + 1} (%)`}
          inputMode="decimal"
          value={text}
          error={parsed[i] === null ? 'Give a percent from 0 to 100 with at most two decimals.' : undefined}
          onChange={(e) => setTexts(texts.map((t, j) => (j === i ? e.currentTarget.value : t)))}
        />
      ))}
      <Input label="Reason" value={reason} onChange={(e) => setReason(e.currentTarget.value)} />
      {write.error ? <p className="lw-console-form-error">{write.error.message}</p> : null}
      <Button onClick={() => void write.run()} disabled={write.busy || !ready}>
        Save rates
      </Button>
    </Card>
  );
}

export default function ReferralRates(): ReactNode {
  const { client, can } = useConsole();
  const poll = usePoll((signal) => client.get<RatesView>('/referrals/rates', undefined, signal), null);
  const r = poll.data;
  return (
    <>
      {poll.error ? <p className="lw-console-form-error">{poll.error.message}</p> : null}
      {r ? (
        <Card
          title="Rates in force"
          description={`The network pays ${r.depth} ${r.depth === 1 ? 'level' : 'levels'}. The depth comes from referrals.network.depth in config. ${r.source === 'config' ? 'The rates come from config.' : `An operator set these rates on ${new Date(r.fromAt ?? 0).toISOString().slice(0, 10)}.`}`}
        >
          <DataGrid<LevelRate> id="referrals.rates.levels" label="Rates in force" plain rows={r.rates.map((bp, i) => ({ level: i + 1, bp }))} rowKey={(l) => String(l.level)} columns={RATE_COLUMNS} />
        </Card>
      ) : null}
      {r && can('referrals.write') ? (
        <RateEditor
          key={r.rates.join(',')}
          rates={r.rates}
          onSaved={refreshAll}
        />
      ) : null}
      <EndpointGrid<RateChangeView>
        id="referrals-rates"
        label="Rate changes"
        module="referrals"
        path="/referrals/rates/history"
        rowKey={(c) => c.id}
        columns={[
          { key: 'fromAt', label: 'From', kind: 'datetime' },
          { key: 'rates', label: 'Rates', render: (c) => c.rates.map(percent).join(' / ') },
          { key: 'actorId', label: 'Operator' },
          { key: 'reason', label: 'Reason' },
        ]}
      />
    </>
  );
}
