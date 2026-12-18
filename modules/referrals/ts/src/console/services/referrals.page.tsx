/** @jsxImportSource react */
// The Claims tab of the Referrals page: every claim of the tenant by state and search, and the
// review of a claim. An operator with `referrals.write` releases a held claim or rejects a claim
// with a reason.
import { consolePage, EndpointGrid, Link, type PillTone, refreshAll, shortId, StatePill, TimeCell, useConsole, useWrite } from '@launchwrighthq/console/react';
import { Button, CopyButton, ReasonDialog } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { ClaimView } from '../http/claims.mts';

export const meta = consolePage({
  path: '/referrals',
  permission: 'referrals.read',
  nav: { group: 'engage', parent: 'growth', label: 'console.nav.referrals', icon: 'trending-up', order: 10 },
  section: 'Referrals',
  tab: { label: 'Claims', order: 10 },
});

const TONES: Record<ClaimView['state'], PillTone> = { pending: 'info', confirmed: 'success', held: 'warning', rejected: 'error' };
const LABELS: Record<ClaimView['state'], string> = { pending: 'Pending', confirmed: 'Confirmed', held: 'Held', rejected: 'Rejected' };

const STATES = [
  { value: '', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'held', label: 'Held' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'rejected', label: 'Rejected' },
];

/** A user as a short id that opens the Network tab of that user, and a button that copies the full id. */
function UserCell({ id }: { id: string }): ReactNode {
  const { t } = useConsole();
  return (
    <span className="lw-console-cell-copy">
      <Link to={`/referrals/network?user=${encodeURIComponent(id)}`} title={id} onClick={(event) => event.stopPropagation()}>
        {shortId(id)}
      </Link>
      <CopyButton text={id} label={t('console.cell.copy')} copiedLabel={t('console.cell.copied')} />
    </span>
  );
}

/** Release for a held claim, reject for a claim that is not rejected yet. */
function ClaimActions({ claim, onReject, release }: { claim: ClaimView; onReject: (c: ClaimView) => void; release: (id: string) => Promise<unknown> }): ReactNode {
  return (
    <span className="lw-console-row-actions">
      {claim.state === 'held' ? (
        <Button size="sm" variant="secondary" onClick={() => void release(claim.id)}>
          Release
        </Button>
      ) : null}
      {claim.state !== 'rejected' ? (
        <Button size="sm" variant="danger" onClick={() => onReject(claim)}>
          Reject
        </Button>
      ) : null}
    </span>
  );
}

export default function ReferralClaims(): ReactNode {
  const { client, can } = useConsole();
  const writer = can('referrals.write');
  const [rejecting, setRejecting] = useState<ClaimView | null>(null);
  const release = useWrite((id: string) => client.post<ClaimView>(`/referrals/claims/${id}/release`), { onDone: refreshAll, key: (id) => id });
  const reject = useWrite((id: string, reason: string) => client.post<ClaimView>(`/referrals/claims/${id}/reject`, { reason }), { onDone: refreshAll });
  return (
    <>
      <EndpointGrid<ClaimView>
        id="referrals-claims"
        label="Referral claims"
        module="referrals"
        path="/referrals/claims"
        rowKey={(r) => r.id}
        search="claims by user id or link"
        emptyText="No one joined through a referral link yet."
        filters={[{ key: 'state', label: 'State', type: 'chips', options: STATES }]}
        columns={[
          { key: 'inviterId', label: 'Inviter', render: (r) => <UserCell id={r.inviterId} /> },
          { key: 'inviteeId', label: 'Invitee', render: (r) => <UserCell id={r.inviteeId} /> },
          { key: 'linkToken', label: 'Link', kind: 'copy' },
          { key: 'state', label: 'State', render: (r) => <StatePill tone={TONES[r.state]}>{LABELS[r.state]}</StatePill> },
          { key: 'signals', label: 'Signals', render: (r) => (r.signals.length === 0 ? '-' : r.signals.join(', ')) },
          { key: 'claimedAt', label: 'Claimed', render: (r) => <TimeCell at={r.claimedAt} /> },
          { key: 'reason', label: 'Reason', hidden: true },
          ...(writer ? [{ key: 'actions', label: '', render: (r: ClaimView) => <ClaimActions claim={r} onReject={setRejecting} release={release.run} /> }] : []),
        ]}
      />
      <ReasonDialog
        open={rejecting !== null}
        onClose={() => setRejecting(null)}
        title="Reject this claim?"
        description="A rejected claim earns nothing and cannot move again."
        reasonLabel="Reason"
        confirmLabel="Reject"
        danger
        maxLength={500}
        onConfirm={async (reason) => {
          if (rejecting === null) return;
          if ((await reject.run(rejecting.id, reason)) !== undefined) setRejecting(null);
        }}
      />
    </>
  );
}
