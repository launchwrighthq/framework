import type { ApprovalView } from '../../services/wire.mts';
import { Button, Card, Textarea } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { useConfirm } from '../../react/services/confirm.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll, useWrite } from '../../react/services/data.mts';
import { StatePill, TimeCell } from '../../react/services/grid-cells.tsx';
import { ActionButton, PageHeader } from '../../react/services/page-header.tsx';
import { useReviewComponent } from '../../react/services/review.tsx';
import { useNavigate, useParams } from '../../react/services/router.tsx';
import { ActorCell } from './actor-cell.tsx';
import { STATE_TONE } from './approvals.page.tsx';
import { canReadPeople, lookupPeople } from './people.mts';

export { approvalFacts as meta } from './page-facts.mts';

function Review({ request, onDone }: { request: ApprovalView; onDone: (r: ApprovalView) => void }): ReactNode {
  const { client, can } = useConsole();
  const confirm = useConfirm();
  const [reason, setReason] = useState('');
  const [input, setInput] = useState<unknown>();
  const Component = useReviewComponent(request.kind);
  const decide = useWrite((decision: 'approve' | 'reject') => client.post<ApprovalView>(`/approvals/${request.id}/review`, { decision, reason, reviewedBy: request.reviewedBy, ...(decision === 'approve' && input !== undefined ? { input } : {}) }), {
    onDone,
    refusals: {
      'approvals.review.self': 'You cannot review your own request.',
      'approvals.transition.conflict': 'Another reviewer decided first.',
      'approvals.held.conflict': 'Another reviewer approved this request already.',
      'approvals.reject.capability': 'This request is approved, and its kind cannot take the approval back.',
      'approvals.input.invalid': 'The approval needs valid input. Check the fields of the request.',
    },
  });
  const ask = async (decision: 'approve' | 'reject'): Promise<void> => {
    if (await confirm({ title: decision === 'approve' ? 'Approve this request?' : 'Reject this request?', danger: decision === 'reject' })) await decide.run(decision);
  };
  const canReview = request.state === 'pending' && can('approvals.review');
  // An approved request that its kind keeps open is still `pending`: only a rejection is left.
  const canApprove = canReview && request.reviewedBy === null;
  return (
    <>
      <Card title="Request">
        <Component request={request} setInput={canApprove ? setInput : undefined} />
      </Card>
      {request.detailFailed ? (
        <p className="lw-console-form-error" role="alert">
          The detail of this request did not load. The request itself is complete.
        </p>
      ) : null}
      {request.lastError ? (
        <p className="lw-console-form-error" role="alert">
          The last approval failed: {request.lastError}
        </p>
      ) : null}
      {canReview ? (
        <Card title="Decision">
          <Textarea label="Reason" value={reason} rows={3} onChange={(e) => setReason(e.target.value)} />
          <div className="lw-console-actions">
            <Button variant="danger" loading={decide.busy} onClick={() => void ask('reject')}>
              Reject
            </Button>
            {canApprove ? (
              <Button loading={decide.busy} onClick={() => void ask('approve')}>
                Approve
              </Button>
            ) : null}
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
          <Review request={request} onDone={(r) => poll.amend((was) => ({ ...r, detail: was?.detail, detailFailed: was?.detailFailed }))} />
        </>
      ) : null}
    </>
  );
}
