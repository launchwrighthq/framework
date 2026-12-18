import type { QueueActionView, QueueFiguresView, QueueJobRowView, QueueJobView } from '../../services/queue-wire.mts';
import { Button, Card, CodePanel, Input } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import { actionApplies, JOB_STATES, type JobAction, type QueueJobState } from '../../services/queue-rules.mts';
import { StatStrip, type StatStripCell } from '../../react/services/charts.tsx';
import { useConfirm } from '../../react/services/confirm.tsx';
import { useConsole } from '../../react/services/context.tsx';
import { usePoll, useWrite } from '../../react/services/data.mts';
import { EndpointGrid } from '../../react/services/endpoint-grid.tsx';
import { type PillTone, StatePill, TimeCell } from '../../react/services/grid-cells.tsx';
import { consolePage } from '../../react/services/page.mts';
import { ActionButton, PageHeader } from '../../react/services/page-header.tsx';
import { useSearchParams } from '../../react/services/router.tsx';
import { EffectCard, EscalatedEffects, json } from './queue-effects.tsx';

export const meta = consolePage({
  path: '/queue',
  permission: 'console.queue.read',
  nav: { group: 'platform', parent: 'operations', label: 'console.nav.queue', icon: 'list-checks', order: 10 },
});

export const JOB_TONE: Record<QueueJobState, PillTone> = {
  queued: 'warning',
  running: 'info',
  succeeded: 'success',
  failed: 'error',
  dead: 'error',
  cancelled: 'neutral',
  waiting: 'warning',
  paused: 'neutral',
};

const count = (n: number): string => new Intl.NumberFormat('en-US').format(n);

/** The jobs that wait or run now, and the jobs that ended in the last 24 hours against the 24 hours before. */
function QueueFigures(): ReactNode {
  const { client } = useConsole();
  const poll = usePoll((signal) => client.get<QueueFiguresView>('/queue/figures', undefined, signal), 15_000);
  const f = poll.data;
  // Queued, running and waiting are counts of now: a job leaves the state, so no prior period exists.
  const snapshot = (key: 'queued' | 'running' | 'waiting', label: string): StatStripCell => ({ key, label, value: f === undefined ? '-' : count(f[key]), hint: 'Now' });
  const ended = (key: 'failed' | 'dead' | 'succeeded', label: string): StatStripCell => ({
    key,
    label,
    value: f === undefined ? '-' : count(f.current[key]),
    hint: 'Last 24 hours',
    ...(f === undefined ? {} : { delta: { current: f.current[key], prior: f.prior[key], inverse: key !== 'succeeded' } }),
  });
  return (
    <StatStrip
      label="Jobs by state"
      loading={f === undefined && poll.error === null}
      cells={[snapshot('queued', 'Queued'), snapshot('running', 'Running'), snapshot('waiting', 'Waiting'), ended('failed', 'Failed'), ended('dead', 'Dead'), ended('succeeded', 'Done')]}
    />
  );
}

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
      <PageHeader
        {...(job ? { title: job.kind, description: `Job ${job.id}` } : {})}
        actions={
          <ActionButton icon="chevron-left" variant="secondary" onClick={onClose}>
            Back to the jobs
          </ActionButton>
        }
      />
      {poll.error ? (
        <p className="lw-console-form-error" role="alert">
          {poll.error.message}
        </p>
      ) : null}
      {job ? (
        <>
          <Card title="Job">
            <p>
              <StatePill tone={JOB_TONE[job.state]}>{job.state}</StatePill> Attempt {job.attempts} of {job.maxAttempts}, lease lost {job.leaseLosses} times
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
      <QueueFigures />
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
          { key: 'kind', label: 'Job' },
          { key: 'state', label: 'State', render: (r) => <StatePill tone={JOB_TONE[r.state]}>{r.state}</StatePill> },
          { key: 'attempts', label: 'Attempts', render: (r) => `${r.attempts} of ${r.maxAttempts}` },
          { key: 'runAt', label: 'Run at', render: (r) => <TimeCell at={r.runAt} /> },
          { key: 'createdAt', label: 'Age', render: (r) => <TimeCell at={r.createdAt} /> },
          { key: 'lastError', label: 'Last error', grow: true },
        ]}
      />
    </>
  );
}
