import type { QueueActionView, QueueJobRowView, QueueJobView } from '../../services/queue-wire.mts';
import { Badge, type BadgeTone, Button, Card, CodePanel, Input } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { actionApplies, JOB_STATES, type JobAction, type QueueJobState } from '../../services/queue-rules.mts';
import { useConfirm } from '../../react/services/confirm.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll, useWrite } from '../../react/services/data.mts';
import { EndpointGrid } from '../../react/services/endpoint-grid.tsx';
import { consolePage } from '../../react/services/page.mts';
import { useSearchParams } from '../../react/services/router.tsx';
import { EffectCard, EscalatedEffects, json } from './queue-effects.tsx';

export const meta = consolePage({
  path: '/queue',
  permission: 'console.queue.read',
  nav: { group: 'operations', label: 'Queue', icon: 'activity', order: 20 },
});

const JOB_TONE: Record<QueueJobState, BadgeTone> = {
  queued: 'info',
  running: 'primary',
  succeeded: 'success',
  failed: 'warning',
  dead: 'error',
  cancelled: 'neutral',
  waiting: 'secondary',
  paused: 'tertiary',
};

/** The order of the buttons. `cancel` on a running job asks the worker to stop. `release` frees a job that a lease loss held. */
const ACTIONS: readonly { action: JobAction; label: string; danger: boolean }[] = [
  { action: 'pause', label: 'Pause', danger: false },
  { action: 'resume', label: 'Resume', danger: false },
  { action: 'replay', label: 'Replay', danger: false },
  { action: 'release', label: 'Release', danger: false },
  { action: 'cancel', label: 'Cancel', danger: true },
];

function JobActions({ job, onDone }: { job: QueueJobView; onDone: () => void }): ReactNode {
  const { client } = useConsole();
  const confirm = useConfirm();
  const [reason, setReason] = useState('');
  const write = useWrite((action: JobAction) => client.post<QueueActionView>(`/queue/jobs/${job.id}/${action}`, reason.trim() ? { reason: reason.trim() } : {}), {
    onDone,
    refusals: { 'queue.job.state': 'The job changed state first. The page shows its state now.' },
  });
  const open = ACTIONS.filter((a) => actionApplies(a.action, job));
  if (open.length === 0) return null;
  const run = async (a: (typeof ACTIONS)[number]): Promise<void> => {
    const label = a.action === 'cancel' && job.state === 'running' ? 'Ask the running job to stop?' : `${a.label} job ${job.kind}?`;
    if (await confirm({ title: label, danger: a.danger })) await write.run(a.action);
  };
  return (
    <Card title="Actions">
      <Input label="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
      <div className="lw-console-actions">
        {open.map((a) => (
          <Button key={a.action} variant={a.danger ? 'danger' : 'secondary'} loading={write.busy} onClick={() => void run(a)}>
            {a.action === 'cancel' && job.state === 'running' ? 'Ask to stop' : a.label}
          </Button>
        ))}
      </div>
    </Card>
  );
}

function JobDetail({ id, onClose }: { id: string; onClose: () => void }): ReactNode {
  const { client, can } = useConsole();
  const poll = usePoll((signal) => client.get<QueueJobView>(`/queue/jobs/${encodeURIComponent(id)}`, undefined, signal), 10_000, { key: id });
  const job = poll.data;
  return (
    <>
      <Button variant="ghost" onClick={onClose}>
        Back to the jobs
      </Button>
      {poll.error ? (
        <p className="lw-console-form-error" role="alert">
          {poll.error.message}
        </p>
      ) : null}
      {job ? (
        <>
          <Card title={job.kind} description={`Job ${job.id}`}>
            <p>
              <Badge tone={JOB_TONE[job.state]}>{job.state}</Badge> Attempt {job.attempts} of {job.maxAttempts}, lease lost {job.leaseLosses} times
              {job.pausedFrom ? `, paused from ${job.pausedFrom}` : ''}
              {job.state === 'waiting' && job.leaseOwner ? `, waits on ${job.leaseOwner}` : ''}
              {job.cancelRequestedAt ? `, stop asked at ${job.cancelRequestedAt}` : ''}
            </p>
            {job.lastError ? <p className="lw-console-form-error">Last error: {job.lastError}</p> : null}
            <CodePanel label="Payload" code={json(job.payload)} />
            {job.result !== null ? <CodePanel label="Result" code={json(job.result)} /> : null}
          </Card>
          {can('console.queue.write') ? <JobActions job={job} onDone={poll.refresh} /> : null}
          {job.effects.map((e) => (
            <EffectCard key={e.id} effect={e} onDone={poll.refresh} />
          ))}
        </>
      ) : null}
    </>
  );
}

/**
 * The escalated effects across jobs, then the jobs of the queue by state and kind. A row opens the
 * job with its attempts, effects and result.
 */
export default function Queue(): ReactNode {
  const { client } = useConsole();
  const [params, setParams] = useSearchParams();
  const kinds = usePoll((signal) => client.get<string[]>('/queue/kinds', undefined, signal), null);
  const open = params.get('job');
  const select = (id: string | null): void => {
    const next = new URLSearchParams(params);
    if (id === null) next.delete('job');
    else next.set('job', id);
    setParams(next, { replace: false });
  };
  if (open !== null) return <JobDetail id={open} onClose={() => select(null)} />;
  return (
    <>
      <EscalatedEffects open={select} />
      <EndpointGrid<QueueJobRowView>
        id="queue-jobs"
        label="Queue jobs"
        module="queue"
        path="/queue/jobs"
        rowKey={(r) => r.id}
        onRowClick={(r) => select(r.id)}
        refreshMs={15_000}
        filters={[
          { key: 'state', label: 'State', type: 'select', options: [{ value: '', label: 'Any state' }, ...JOB_STATES.map((s) => ({ value: s, label: s }))] },
          { key: 'kind', label: 'Kind', type: 'select', options: [{ value: '', label: 'Any kind' }, ...(kinds.data ?? []).map((k) => ({ value: k, label: k }))] },
        ]}
        columns={[
          { key: 'kind', label: 'Kind' },
          { key: 'state', label: 'State', render: (r) => <Badge tone={JOB_TONE[r.state]}>{r.state}</Badge> },
          { key: 'attempts', label: 'Attempts', render: (r) => `${r.attempts} of ${r.maxAttempts}` },
          { key: 'runAt', label: 'Run at', kind: 'datetime' },
          { key: 'createdAt', label: 'Created', kind: 'datetime' },
          { key: 'lastError', label: 'Last error' },
        ]}
      />
    </>
  );
}
