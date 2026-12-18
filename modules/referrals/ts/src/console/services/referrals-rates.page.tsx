/** @jsxImportSource react */
// The Rates tab of the Referrals page: the network depth from config, the rate of each level, the
// rate editor with a reason in a dialog, and the history of rate changes.
import { consolePage, DataGrid, EndpointGrid, FormField, type GridColumn, PageHeader, refreshAll, shortId, TimeCell, useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Button, Card, Dialog, useKitClass } from '@launchwrighthq/ui/react';
import { type FormEvent, type ReactNode, useState } from 'react';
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

const REASON_MAX = 500;

/** One percent field per level and the reason, in a dialog. Save stays off until each field is a rate and the reason is given. */
function RateDialog({ rates, onClose }: { rates: number[]; onClose: () => void }): ReactNode {
  const { client, t } = useConsole();
  const k = useKitClass('input');
  const [texts, setTexts] = useState(() => rates.map((bp) => (bp / 100).toFixed(2)));
  const [reason, setReason] = useState('');
  const parsed = texts.map(basisPointsOf);
  const ready = parsed.every((bp) => bp !== null) && reason.trim() !== '' && reason.length <= REASON_MAX;
  const write = useWrite(() => client.put<RateChangeView>('/referrals/rates', { rates: parsed, reason: reason.trim() }), {
    onDone: () => {
      refreshAll();
      onClose();
    },
  });
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (ready) void write.run();
  };
  return (
    <Dialog open onClose={onClose} title="Change the rates" description="The new rates apply to rewards from now. Past rewards keep their rates." className="lw-console-form-dialog">
      <form className="lw-console-form lw-console-overlay-form" onSubmit={submit} noValidate>
        {texts.map((text, i) => (
          <FormField key={`level-${i + 1}`} label={`Level ${i + 1} (%)`} error={parsed[i] === null ? 'Give a percent from 0 to 100 with at most two decimals.' : undefined}>
            {(control) => <input {...control} className={k('field')} inputMode="decimal" value={text} onChange={(e) => setTexts(texts.map((was, j) => (j === i ? e.currentTarget.value : was)))} />}
          </FormField>
        ))}
        <FormField label="Reason" info="The reason goes into the audit log with the change." count={{ length: reason.length, max: REASON_MAX }}>
          {(control) => <input {...control} className={k('field')} value={reason} onChange={(e) => setReason(e.currentTarget.value)} />}
        </FormField>
        <div className="lw-console-actions lw-console-overlay-actions">
          <Button variant="secondary" onClick={onClose}>
            {t('console.form.cancel')}
          </Button>
          <Button type="submit" loading={write.busy} disabled={!ready}>
            Save rates
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export default function ReferralRates(): ReactNode {
  const { client, can } = useConsole();
  const poll = usePoll((signal) => client.get<RatesView>('/referrals/rates', undefined, signal), null);
  const [editing, setEditing] = useState(false);
  const r = poll.data;
  return (
    <>
      {r && can('referrals.write') ? <PageHeader primary={{ label: 'Change rates', icon: 'pencil', onClick: () => setEditing(true) }} /> : null}
      {poll.error ? <p className="lw-console-form-error">{poll.error.message}</p> : null}
      {r ? (
        <Card
          title="Rates in force"
          description={`The network pays ${r.depth} ${r.depth === 1 ? 'level' : 'levels'}. The depth comes from referrals.network.depth in config. ${r.source === 'config' ? 'The rates come from config.' : `An operator set these rates on ${new Date(r.fromAt ?? 0).toISOString().slice(0, 10)}.`}`}
        >
          <DataGrid<LevelRate> id="referrals.rates.levels" label="Rates in force" plain rows={r.rates.map((bp, i) => ({ level: i + 1, bp }))} rowKey={(l) => String(l.level)} columns={RATE_COLUMNS} />
        </Card>
      ) : null}
      {r && editing ? <RateDialog key={r.rates.join(',')} rates={r.rates} onClose={() => setEditing(false)} /> : null}
      <EndpointGrid<RateChangeView>
        id="referrals-rates"
        label="Rate changes"
        module="referrals"
        path="/referrals/rates/history"
        rowKey={(c) => c.id}
        emptyText="No operator changed the rates yet. The rates come from config."
        columns={[
          { key: 'fromAt', label: 'From', render: (c) => <TimeCell at={c.fromAt} /> },
          { key: 'rates', label: 'Rates', render: (c) => c.rates.map(percent).join(' / ') },
          { key: 'actorId', label: 'Operator', render: (c) => (c.actorId === null ? '-' : <span title={c.actorId}>{shortId(c.actorId)}</span>) },
          { key: 'reason', label: 'Reason', grow: true },
        ]}
      />
    </>
  );
}
