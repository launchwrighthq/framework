/** @jsxImportSource react */
// The Claims tab of the Referrals page: every claim of the tenant by state and search, and the
// review of a claim. An operator with `referrals.write` releases a held claim or rejects a claim
// with a reason.
import { consolePage, EndpointGrid, Link, refreshAll, shortId, useConsole, useWrite } from '@launchwrighthq/console/react';
import { Button, ReasonDialog, type StatusTone } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { ClaimView } from '../http/claims.mts';

export const meta = consolePage({
  path: '/referrals',
  permission: 'referrals.read',
  nav: { group: 'growth', label: 'Referrals', icon: 'link', order: 10 },
  section: 'Referrals',
  tab: { label: 'Claims', order: 10 },
});

const TONES: Record<ClaimView['state'], StatusTone> = { pending: 'info', confirmed: 'success', held: 'warning', rejected: 'error' };

const STATES = [
  { value: '', label: 'Any state' },
  { value: 'pending', label: 'Pending' },
  { value: 'held', label: 'Held' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'rejected', label: 'Rejected' },
];

/** A user id that opens the Network tab of that user. */
function UserCell({ id }: { id: string }): ReactNode {
  return (
    <Link to={`/referrals/network?user=${encodeURIComponent(id)}`} title={id} onClick={(event) => event.stopPropagation()}>
      {shortId(id)}
    </Link>
  );
}

/** Release for a held claim, reject for a claim that is not rejected yet. */
function ClaimActions({ claim, onReject, release }: { claim: ClaimView; onReject: (c: ClaimView) => void; release: (id: string) => Promise<unknown> }): ReactNode {
  return (
    <span className="lw-console-row-actions">
      {claim.state === 'held' ? (
        <Button size="sm" onClick={() => void release(claim.id)}>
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
        filters={[
          { key: 'state', label: 'State', type: 'select', options: STATES },
          { key: 'q', label: 'User id or link', type: 'text' },
        ]}
        columns={[
          { key: 'inviterId', label: 'Inviter', render: (r) => <UserCell id={r.inviterId} /> },
          { key: 'inviteeId', label: 'Invitee', render: (r) => <UserCell id={r.inviteeId} /> },
          { key: 'linkToken', label: 'Link' },
          { key: 'state', label: 'State', kind: 'status', cell: { tone: (v) => TONES[v as ClaimView['state']] ?? 'neutral' } },
          { key: 'signals', label: 'Signals', render: (r) => r.signals.join(', ') },
          { key: 'claimedAt', label: 'Claimed at', kind: 'datetime' },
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
