/** @jsxImportSource react */
// The partner requests of the operator console: one queue over `approvals`, open requests first,
// with the filters state, type and partner, and a sheet per request with the review of its kind
// (payout, bot, bot edit, broadcast, landing), Approve (a payout takes its transaction hash, a
// broadcast asks to confirm its reach) and Reject with a reason. A landing request shows the item,
// the ask and a preview of the generation that it publishes.
import { type ConsoleClient, consolePage, DataGrid, type GridQuery, PageHeader, type PillTone, StatePill, TimeCell, useConfirm, useConsole, usePoll, useWrite } from '@launchwrighthq/console/react';
import { Alert, Badge, Button, Input, ReasonDialog, Sheet, useNow } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { RequestRowView } from '../../http/requests.mts';
import { dayTime, money } from '../../partner/console/figures.tsx';
import { IdCell } from '../../partner/console/grid-filters.tsx';
import { LandingReview, type LandingReviewDetail, isLanding } from './landing-review.tsx';
import { BOT_KIND, BOT_UPDATE_KIND, BROADCAST_KIND, broadcastConfirm, KIND_TONES, kindReview } from './request-reviews.tsx';

/** The count of the open requests, for the badge of the sidebar entry. */
async function openRequests(client: ConsoleClient, signal: AbortSignal): Promise<number | null> {
  const page = await client.get<{ total: number }>('/partner-requests', { state: 'pending', page: 1, pageSize: 1 }, signal);
  return page.total > 0 ? page.total : null;
}

export const meta = consolePage({
  path: '/partner-requests',
  permission: 'approvals.read',
  title: 'Partner requests',
  nav: { group: 'growth', label: 'console.nav.partnerRequests', icon: 'inbox', order: 45, parent: 'growth' },
  navCount: openRequests,
});

type RequestDetail = RequestRowView & { detail: unknown };

/** The review of a payout request: the payout and the balance it leaves. */
interface PayoutDetail {
  payout: { amountMinor: number; currency: string; rail: string; address: string; requestedAt: string; txHash: string | null; note: string | null; reason: string | null };
  balanceMinor: number;
}

const STATE: Record<RequestRowView['state'], { label: string; tone: PillTone }> = {
  pending: { label: 'Open', tone: 'warning' },
  approved: { label: 'Approved', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'error' },
  cancelled: { label: 'Withdrawn', tone: 'neutral' },
};

const REFUSALS: Record<string, string> = {
  'partners.payout.tx_required': 'This network needs the transaction hash.',
  'partners.payout.tx_invalid': 'That transaction hash does not fit the network of the payout.',
  'partners.payout.tx_used': 'That transaction hash pays another payout.',
  'approvals.transition.conflict': 'Somebody decided this request already.',
  'partners.broadcast.empty': 'Nobody is in this audience now. Reject it with a reason.',
  'partners.bot.not_live': 'The bot is not live any more.',
};

const APPROVE_HINTS: Record<string, string> = {
  [BOT_KIND]: 'Approve keeps the request open until the bot is live.',
  [BOT_UPDATE_KIND]: 'Approve applies the whole proposed face at once.',
  [BROADCAST_KIND]: 'Approve sends the broadcast once, at its time.',
};

const HOUR_MS = 3_600_000;

/** The state filter of the grid: open requests when it is empty. */
const stateOf = (value: string | undefined): string => (value === undefined || value === '' ? 'pending' : value);

/** How long a request waits: `2 h` or `3 d`. */
export function waiting(iso: string, now: number): string {
  const hours = Math.max(0, Math.floor((now - new Date(iso).getTime()) / HOUR_MS));
  return hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} d`;
}

const isPayout = (detail: unknown): detail is PayoutDetail => typeof detail === 'object' && detail !== null && 'payout' in detail;

function PayoutReview({ detail }: { detail: PayoutDetail }): ReactNode {
  const p = detail.payout;
  return (
    <dl className="lw-partners-facts">
      <div>
        <dt>Amount</dt>
        <dd>{money(p.amountMinor, p.currency)}</dd>
      </div>
      <div>
        <dt>Network</dt>
        <dd>{p.rail}</dd>
      </div>
      <div>
        <dt>Address</dt>
        <dd className="lw-partners-mono">{p.address}</dd>
      </div>
      <div>
        <dt>Balance after</dt>
        <dd>{money(detail.balanceMinor, p.currency)}</dd>
      </div>
    </dl>
  );
}

/** The sheet of one request: its review, then Approve and Reject while it is open. */
function RequestSheet({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }): ReactNode {
  const { client, can } = useConsole();
  const confirm = useConfirm();
  const read = usePoll((signal) => client.get<RequestDetail>(`/partner-requests/${id}`, undefined, signal), null, { key: id });
  const [txHash, setTxHash] = useState('');
  const [note, setNote] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const approve = useWrite(() => client.post<RequestDetail>(`/partner-requests/${id}/approve`, { ...(txHash.trim() !== '' ? { txHash: txHash.trim() } : {}), ...(note.trim() !== '' ? { note: note.trim() } : {}) }), { done: 'The request is approved.', refusals: REFUSALS, onDone });
  const reject = useWrite((reason: string) => client.post<RequestDetail>(`/partner-requests/${id}/reject`, { reason }), { done: 'The request is rejected.', refusals: REFUSALS, onDone });
  const r = read.data;
  const open = r?.state === 'pending' && can('approvals.review');
  const askApprove = async (): Promise<void> => {
    const ask = r === undefined || r.kind !== BROADCAST_KIND ? null : broadcastConfirm(r.detail);
    if (ask !== null && !(await confirm({ title: ask.title, body: ask.body, confirmLabel: 'Approve' }))) return;
    await approve.run();
  };
  return (
    <Sheet open onClose={onClose} title={r === undefined ? 'Request' : r.label} description={r?.partner === null || r === undefined ? undefined : `${r.partner.name}, filed ${dayTime(r.createdAt)}`}>
      {read.error !== null ? <Alert tone="error">{read.error.message}</Alert> : null}
      {r !== undefined && isPayout(r.detail) ? <PayoutReview detail={r.detail} /> : null}
      {r !== undefined && isLanding(r.detail) && r.partner !== null ? <LandingReview detail={r.detail as LandingReviewDetail} slug={r.partner.slug} /> : null}
      {r !== undefined && !isPayout(r.detail) && !isLanding(r.detail) ? (kindReview(r.kind, r.detail) ?? <pre className="lw-partners-mono">{JSON.stringify(r.detail ?? r.payload, null, 2)}</pre>) : null}
      {r !== undefined && r.state !== 'pending' ? <StatePill tone={STATE[r.state].tone}>{STATE[r.state].label}</StatePill> : null}
      {r?.reason != null ? <p>Reason: {r.reason}</p> : null}
      {open ? (
        <>
          {isPayout(r.detail) ? (
            <>
              <Alert tone="warning">Pay it yourself first. Approving only records it.</Alert>
              <Input label="Transaction hash (optional)" hint="Shown to the partner as a link to the explorer of the network." value={txHash} onChange={(e) => setTxHash(e.currentTarget.value)} />
            </>
          ) : null}
          {APPROVE_HINTS[r.kind] !== undefined ? <p className="lw-partners-muted">{APPROVE_HINTS[r.kind]}</p> : null}
          <Input label="Note to the partner (optional)" maxLength={500} value={note} onChange={(e) => setNote(e.currentTarget.value)} />
          <div className="lw-console-actions">
            <Button variant="ghost" onClick={() => setRejecting(true)} disabled={reject.busy}>
              Reject…
            </Button>
            <Button onClick={() => void askApprove()} disabled={approve.busy}>
              Approve
            </Button>
          </div>
        </>
      ) : null}
      <ReasonDialog open={rejecting} onClose={() => setRejecting(false)} title="Reject the request" description="The reason goes to the partner. A payout returns to Available." reasonLabel="Reason" confirmLabel="Reject" danger onConfirm={async (reason) => {
          await reject.run(reason);
        }}
      />
    </Sheet>
  );
}

const FILTERS = [
  { key: 'state', label: 'State', type: 'select' as const, options: [{ value: '', label: 'Open' }, { value: 'approved', label: 'Approved' }, { value: 'rejected', label: 'Rejected' }, { value: 'cancelled', label: 'Withdrawn' }, { value: 'all', label: 'All states' }] },
  { key: 'kind', label: 'Type', type: 'select' as const, options: [{ value: '', label: 'All types' }, { value: 'partners.payout', label: 'Payout' }, { value: BOT_KIND, label: 'Bot' }, { value: BOT_UPDATE_KIND, label: 'Bot edit' }, { value: BROADCAST_KIND, label: 'Broadcast' }, { value: 'partners.landing', label: 'Landing' }] },
  { key: 'partner', label: 'Partner slug', type: 'text' as const },
];

export default function PartnerRequests(): ReactNode {
  const { client } = useConsole();
  const now = useNow();
  const [open, setOpen] = useState<string | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [stamp, setStamp] = useState(0);
  const source = async (q: GridQuery, signal: AbortSignal) => {
    const f = q.filters;
    const page = await client.get<{ rows: RequestRowView[]; total: number }>(
      '/partner-requests',
      { state: stateOf(f.state), page: q.page, pageSize: q.pageSize, ...(f.kind ? { kind: f.kind } : {}), ...(f.partner ? { partner: f.partner.trim() } : {}) },
      signal,
    );
    if (stateOf(f.state) === 'pending') setTotal(page.total);
    return page;
  };
  return (
    <>
      <PageHeader actions={total !== null ? <StatePill tone={total > 0 ? 'warning' : 'neutral'}>{`Open: ${total}`}</StatePill> : undefined} />
      <DataGrid<RequestRowView>
        id="partner-requests"
        label="Partner requests"
        source={source}
        refreshKey={String(stamp)}
        rowKey={(r) => r.id}
        filters={FILTERS}
        emptyText="No request waits here. A partner files payouts, bots, broadcasts and landings for review."
        onRowClick={(r) => setOpen(r.id)}
        columns={[
          { key: 'label', label: 'Type', render: (r) => <Badge tone={KIND_TONES[r.kind] ?? 'neutral'}>{r.label}</Badge> },
          { key: 'partner', label: 'Partner', grow: true, render: (r) => (r.partner === null ? '-' : <span className="lw-partners-stack"><span>{r.partner.name}</span><small className="lw-partners-mono">{r.partner.slug}</small></span>) },
          { key: 'requestedBy', label: 'Requested by', render: (r) => <IdCell id={r.requestedBy} /> },
          { key: 'filed', label: 'Filed', render: (r) => <TimeCell at={r.createdAt} /> },
          { key: 'createdAt', label: 'Waiting', render: (r) => (r.state === 'pending' ? waiting(r.createdAt, now) : '-') },
          { key: 'state', label: 'State', render: (r) => <StatePill tone={STATE[r.state].tone}>{STATE[r.state].label}</StatePill> },
        ]}
      />
      {open !== null ? (
        <RequestSheet
          id={open}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            setStamp((n) => n + 1);
          }}
        />
      ) : null}
    </>
  );
}
