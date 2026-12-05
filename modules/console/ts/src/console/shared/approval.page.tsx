import type { ApprovalView } from '../../services/wire.mts';
import { Badge, Button, Card, Input } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { useConfirm } from '../../react/services/confirm.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll, useWrite } from '../../react/services/data.mts';
import { consolePage } from '../../react/services/page.mts';
import { useReviewComponent } from '../../react/services/review.tsx';
import { Link, useParams } from '../../react/services/router.tsx';
import { STATE_TONE } from './approvals.page.tsx';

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
      <Card title={request.kind}>
        <Component request={request} />
      </Card>
      {request.lastError ? (
        <p className="lw-console-form-error" role="alert">
          The last approval failed: {request.lastError}
        </p>
      ) : null}
      {request.state === 'pending' && can('approvals.review') ? (
        <Card title="Decision">
          <Input label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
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

/** One approval request with the review component of its kind. */
export default function Approval(): ReactNode {
  const { client } = useConsole();
  const { id } = useParams();
  const poll = usePoll((signal) => client.get<ApprovalView>(`/approvals/${encodeURIComponent(id ?? '')}`, undefined, signal), null, { key: id });
  const request = poll.data;
  return (
    <>
      <Link to="/approvals">Back to the queue</Link>
      {poll.error ? (
        <p className="lw-console-form-error" role="alert">
          {poll.error.message}
        </p>
      ) : null}
      {request ? (
        <>
          <p>
            <Badge tone={STATE_TONE[request.state]}>{request.state}</Badge> Requested by {request.requestedBy} at {request.createdAt}
            {request.reviewedBy ? ` · decided by ${request.reviewedBy}${request.reason ? `: ${request.reason}` : ''}` : ''}
          </p>
          <Review request={request} onDone={(r) => poll.amend(() => r)} />
        </>
      ) : null}
    </>
  );
}
