/** @jsxImportSource react */
// The Settlements page of the partner console: the terms, the balances, the payout wallet that the
// manager sets, Request payout with a confirm dialog, the earnings table and the payout requests.
// The operator sees the same panel through the twin route and never requests.
import { consolePage, RangeSelect, StatStrip, useConsole, usePoll, useSearchParams, useWrite } from '@launchwrighthq/console/react';
import { Alert, Badge, Button, Card, Dialog, SectionHead, Select, Tooltip } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { PayoutLineView, SettlementsView } from '../../http/settlements.mts';
import { EmptyPanel } from './empty-panel.tsx';
import { FIRST_RANGE, money, partnerRange, PARTNER_RANGES, shortDay } from './figures.tsx';
import { PanelHead } from './panel-head.tsx';
import { usePartnerScope } from './scope.tsx';
import { EarningsTable, RequestsGrid, shareBaseLine, termsLine, WaitingPayments } from './settlements-parts.tsx';
import { partnerNav } from './top-entries.mts';

export const meta = consolePage({
  path: '/settlements',
  permission: 'settlements.read',
  kinds: ['partner'],
  title: 'Settlements',
  nav: partnerNav('settlements'),
});

interface Quote {
  amountMinor: number;
  currency: string;
  railLabel: string;
  address: string;
  minimumMinor: number;
}

const GROUPS = [
  { value: 'day', label: 'Days' },
  { value: 'week', label: 'Weeks' },
  { value: 'month', label: 'Months' },
];

/** The confirm dialog of a payout request: what the request takes now, then the request. */
function RequestDialog({ onClose, onDone }: { onClose: () => void; onDone: (line: PayoutLineView) => void }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const quote = usePoll((signal) => client.get<Quote>(scope.path('/settlements/quote'), undefined, signal), null);
  const send = useWrite((q: Quote) => client.post<PayoutLineView>(scope.path('/settlements'), { expectedMinor: q.amountMinor }), { done: 'Payout requested.', onDone });
  const q = quote.data;
  return (
    <Dialog open onClose={onClose} title="Request payout" description="The whole available balance goes to the wallet your manager set.">
      {quote.error !== null ? <Alert tone="error">{quote.error.message}</Alert> : null}
      {q !== undefined ? (
        <dl className="lw-partners-facts">
          <dt>Amount</dt>
          <dd>{money(q.amountMinor, q.currency)}</dd>
          <dt>Network</dt>
          <dd>{q.railLabel}</dd>
          <dt>Address</dt>
          <dd className="lw-partners-mono">{q.address}</dd>
        </dl>
      ) : null}
      <div className="lw-console-actions">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={q === undefined || send.busy} onClick={() => q !== undefined && void send.run(q)}>
          Request payout
        </Button>
      </div>
    </Dialog>
  );
}

function RequestButton({ page, onOpen }: { page: SettlementsView; onOpen: () => void }): ReactNode {
  const scope = usePartnerScope();
  if (scope.operator || !scope.canWrite('settlements.write')) return null;
  if (page.canRequest) return <Button onClick={onOpen}>Request</Button>;
  const why =
    page.open !== null
      ? `A request of ${money(page.open.amountMinor, page.open.currency)} is open. Your manager usually decides within ${page.usualWaitHours} hours.`
      : page.wallet === null
        ? 'Your manager has not set a payout wallet yet.'
        : `The available balance is under the minimum of ${money(page.balance.minimumMinor, page.terms.currency)}.`;
  return (
    <Tooltip content={why}>
      {(trigger) => (
        <span {...trigger} tabIndex={0}>
          <Button disabled>Request</Button>
        </span>
      )}
    </Tooltip>
  );
}

function Tiles({ page, onRequest }: { page: SettlementsView; onRequest: () => void }): ReactNode {
  const cash = (n: number) => money(n, page.terms.currency);
  const wait = page.terms.model === 'cpa' ? `each goal waits ${page.terms.cpaHoldDays} days` : `each payment waits ${page.terms.payoutDays} days`;
  return (
    <StatStrip
      label="Balances"
      cells={[
        { key: 'terms', label: 'Terms', value: termsLine(page.terms), hint: wait },
        { key: 'available', label: 'Available', value: cash(page.balance.availableMinor), hint: `Pending ${cash(page.balance.pendingMinor)}`, corner: <RequestButton page={page} onOpen={onRequest} /> },
        { key: 'withdrawn', label: 'Total withdrawn', value: cash(page.withdrawn.minor), hint: page.withdrawn.lastAt === null ? 'nothing yet' : `last on ${shortDay(page.withdrawn.lastAt)}` },
        { key: 'earned', label: 'Total earned', value: cash(page.earned.totalMinor), hint: 'net of refunds' },
      ]}
    />
  );
}

function Wallet({ wallet }: { wallet: SettlementsView['wallet'] }): ReactNode {
  return (
    <Card title="Payout wallet" description="Set by your manager. Ask them to change it.">
      {wallet === null ? (
        <p>No wallet yet.</p>
      ) : (
        <p>
          <Badge>{wallet.label}</Badge> <span className="lw-partners-mono">{wallet.address}</span>
        </p>
      )}
    </Card>
  );
}

/** What the shares count from, for a viewer who sees payments and a partner with shares. */
function baseLine({ shareBases, terms }: SettlementsView): string | undefined {
  if (shareBases === undefined) return undefined;
  return terms.model === 'share' || shareBases.net + shareBases.price > 0 ? shareBaseLine(shareBases) : undefined;
}

/** The Settlements panel, for the partner console and the Settlements tab of the operator. */
export function SettlementsPanel({ level = 1 }: { level?: 1 | 2 }): ReactNode {
  const { client } = useConsole();
  const scope = usePartnerScope();
  const [params, setParams] = useSearchParams();
  const [group, setGroup] = useState('week');
  const [range, setRange] = useState(FIRST_RANGE);
  const query = { range: 'all', group, earnings: range };
  const poll = usePoll((signal) => client.get<SettlementsView>(scope.path('/settlements'), query, signal), 60_000, { key: JSON.stringify(query) });
  const asking = params.get('request') === '1';
  const ask = (on: boolean): void => {
    const next = new URLSearchParams(params);
    if (on) next.set('request', '1');
    else next.delete('request');
    setParams(next);
  };
  const page = poll.data;
  const head = <PanelHead level={level} title="Settlements" description="Your earnings, your payout wallet and your requests." />;
  if (page === undefined) return poll.error === null ? head : <Alert tone="error">{poll.error.message}</Alert>;
  if (!page.visible) {
    return (
      <>
        {head}
        <EmptyPanel icon="wallet" title="No payouts yet" description="Your manager has not set payout terms." />
      </>
    );
  }
  return (
    <>
      {head}
      <Tiles page={page} onRequest={() => ask(true)} />
      <WaitingPayments waiting={page.waiting} />
      <Wallet wallet={page.wallet} />
      <Card
        title="Earnings"
        description={baseLine(page)}
        actions={
          <>
            <Select label="Group by" options={GROUPS} value={group} onChange={(e) => setGroup(e.target.value)} />
            <RangeSelect variant="ghost" label="Earnings range" ranges={PARTNER_RANGES} value={range} onChange={(r) => setRange(partnerRange(r))} />
          </>
        }
      >
        <EarningsTable earnings={page.earnings} currency={page.terms.currency} paid={page.shareBases !== undefined} />
      </Card>
      <SectionHead level={2} title="Requests" />
      <RequestsGrid rows={page.requests} />
      {asking && page.canRequest && !scope.operator ? (
        <RequestDialog
          onClose={() => ask(false)}
          onDone={() => {
            ask(false);
            poll.refresh();
          }}
        />
      ) : null}
    </>
  );
}

export default function PartnerSettlements(): ReactNode {
  return <SettlementsPanel />;
}
