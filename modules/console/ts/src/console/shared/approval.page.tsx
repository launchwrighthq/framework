import type { ApprovalView } from '../../services/wire.mts';
import { Button, Card, Textarea } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { useConfirm } from '../../react/services/confirm.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll, useWrite } from '../../react/services/data.mts';
import { StatePill, TimeCell } from '../../react/services/grid-cells.tsx';
import { consolePage } from '../../react/services/page.mts';
import { ActionButton, PageHeader } from '../../react/services/page-header.tsx';
import { useReviewComponent } from '../../react/services/review.tsx';
import { useNavigate, useParams } from '../../react/services/router.tsx';
import { ActorCell } from './actor-cell.tsx';
import { STATE_TONE } from './approvals.page.tsx';
import { canReadPeople, lookupPeople } from './people.mts';

export const meta = consolePage({ path: '/approvals/:id', permission: 'approvals.read', title: 'console.nav.approvals' });

function Review({ request, onDone }: { request: ApprovalView; onDone: (r: ApprovalView) => void }): ReactNode {
  const { client, can } = useConsole();
  const confirm = useConfirm();
  const [reason, setReason] = useState('');
  const Component = useReviewComponent(request.kind);
  const decide = useWrite((decision: 'approve' | 'reject') => client.post<ApprovalView>(`/approvals/${request.id}/review`, { decision, reason }), {
    onDone,
    refusals: {
      'approvals.review.self': 'You cannot review your own request.',
      'approvals.transition.conflict': 'Another reviewer decided first.',
    },
  });
  const ask = async (decision: 'approve' | 'reject'): Promise<void> => {
    if (await confirm({ title: decision === 'approve' ? 'Approve this request?' : 'Reject this request?', danger: decision === 'reject' })) await decide.run(decision);
  };
  return (
    <>
      <Card title="Request">
        <Component request={request} />
      </Card>
      {request.lastError ? (
        <p className="lw-console-form-error" role="alert">
          The last approval failed: {request.lastError}
        </p>
      ) : null}
      {request.state === 'pending' && can('approvals.review') ? (
        <Card title="Decision">
          <Textarea label="Reason" value={reason} rows={3} onChange={(e) => setReason(e.target.value)} />
          <div className="lw-console-actions">
            <Button variant="danger" loading={decide.busy} onClick={() => void ask('reject')}>
              Reject
            </Button>
            <Button loading={decide.busy} onClick={() => void ask('approve')}>
              Approve
            </Button>
          </div>
        </Card>
      ) : null}
    </>
  );
}

/** Who asked, when, and who decided, as a term list. */
function Facts({ request }: { request: ApprovalView }): ReactNode {
  const { client, can, me } = useConsole();
  const people = usePoll((signal) => (canReadPeople(me.modules, can) ? lookupPeople(client, [request.requestedBy, request.reviewedBy], signal) : Promise.resolve(new Map())), null, {
    key: `${request.requestedBy}:${request.reviewedBy ?? ''}`,
  });
  return (
    <dl className="lw-console-facts">
      <dt>State</dt>
      <dd>
        <StatePill tone={STATE_TONE[request.state]}>{request.state}</StatePill>
      </dd>
      <dt>Requested by</dt>
      <dd>
        <ActorCell id={request.requestedBy} person={people.data?.get(request.requestedBy)} />
      </dd>
      <dt>Requested</dt>
      <dd>
        <TimeCell at={request.createdAt} />
      </dd>
      {request.reviewedBy ? (
        <>
          <dt>Decided by</dt>
          <dd>
            <ActorCell id={request.reviewedBy} person={people.data?.get(request.reviewedBy)} />
          </dd>
          <dt>Decided</dt>
          <dd>
            <TimeCell at={request.decidedAt} />
          </dd>
        </>
      ) : null}
      {request.reason ? (
        <>
          <dt>Reason</dt>
          <dd>{request.reason}</dd>
        </>
      ) : null}
    </dl>
  );
}

/** One approval request with the review component of its kind. */
export default function Approval(): ReactNode {
  const { client } = useConsole();
  const navigate = useNavigate();
  const { id } = useParams();
  const poll = usePoll((signal) => client.get<ApprovalView>(`/approvals/${encodeURIComponent(id ?? '')}`, undefined, signal), null, { key: id });
  const request = poll.data;
  return (
    <>
      <PageHeader
        {...(request ? { title: request.kind } : {})}
        actions={
          <ActionButton icon="chevron-left" variant="secondary" onClick={() => void navigate('/approvals')}>
            Back to the queue
          </ActionButton>
        }
      />
      {poll.error ? (
        <p className="lw-console-form-error" role="alert">
          {poll.error.message}
        </p>
      ) : null}
      {request ? (
        <>
          <Facts request={request} />
          <Review request={request} onDone={(r) => poll.amend(() => r)} />
        </>
      ) : null}
    </>
  );
}
