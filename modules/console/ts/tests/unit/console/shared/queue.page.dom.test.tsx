// The queue page: jobs by state and kind, one job with its effects and result, and the operator actions.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import Queue from '../../../../src/console/shared/queue.page.tsx';
import { createMemoryHistory } from '../../../../src/react/index.mts';
import type { EscalatedEffectView, QueueEffectView, QueueFiguresView, QueueJobRowView, QueueJobView } from '../../../../src/services/queue-wire.mts';
import { fakeApi, meOf, preferenceRoutes, type Route, T1, WithConsole } from '../../../support/dom.tsx';

afterEach(() => cleanup());

const JOB_ID = '0190f0f0-0000-7000-8000-0000000000a4';
const EFFECT_ID = '0190f0f0-0000-7000-8000-0000000000b1';

const ROW: QueueJobRowView = {
  id: JOB_ID,
  kind: 'report.send',
  state: 'waiting',
  attempts: 1,
  maxAttempts: 5,
  tenantId: T1,
  runAt: '2026-11-16T10:00:00.000Z',
  createdAt: '2026-11-16T10:00:00.000Z',
  updatedAt: '2026-11-16T10:00:00.000Z',
  lastError: null,
  cancelRequestedAt: null,
};

const EFFECT: QueueEffectView = {
  id: EFFECT_ID,
  jobId: JOB_ID,
  name: 'report.upload',
  key: 'report-1',
  state: 'uncertain',
  policy: 'manual',
  payload: { title: 'hello' },
  result: null,
  lastError: 'TimeoutError: no answer',
  calls: 1,
  checks: 0,
  nextCheckAt: null,
  holder: 'w1',
  createdAt: '2026-11-16T10:00:00.000Z',
  submittedAt: '2026-11-16T10:00:01.000Z',
  settledAt: null,
  escalated: true,
};

const JOB: QueueJobView = {
  ...ROW,
  payload: { reportId: 'p1' },
  result: null,
  priority: 0,
  dedupeKey: null,
  leaseOwner: `effect.settled:${EFFECT_ID}`,
  leaseUntil: null,
  leaseLosses: 0,
  pausedFrom: null,
  effects: [EFFECT],
};

function mount(permissions: string[], path = '/queue', extra: Route[] = []) {
  const api = fakeApi([
    ...extra,
    (c) => (c.method === 'GET' && c.path === '/queue/jobs' ? { body: { rows: [ROW], total: 1 } } : undefined),
    (c) => (c.method === 'GET' && c.path === '/queue/kinds' ? { body: ['report.send'] } : undefined),
    (c) => (c.method === 'GET' && c.path === `/queue/jobs/${JOB_ID}` ? { body: JOB } : undefined),
    (c) => (c.method === 'POST' && c.path === `/queue/jobs/${JOB_ID}/pause` ? { body: { id: JOB_ID, state: 'paused', cancelRequested: false } } : undefined),
    (c) => (c.method === 'POST' && c.path === `/queue/effects/${EFFECT_ID}/decide` ? { body: { id: EFFECT_ID, state: 'confirmed', resumed: [JOB_ID] } } : undefined),
    preferenceRoutes,
  ]);
  const history = createMemoryHistory(path);
  render(
    <WithConsole me={meOf(['console.queue.read', ...permissions])} client={api.client} history={history}>
      <Queue />
    </WithConsole>,
  );
  return { api, history };
}

const posts = (api: ReturnType<typeof fakeApi>) => api.calls.filter((c) => c.method === 'POST').map((c) => [c.path, c.body]);

describe('Queue page', () => {
  it('counts the jobs of now and the ended jobs of the last 24 hours against the 24 hours before', async () => {
    const figures: QueueFiguresView = { hours: 24, queued: 14, running: 3, waiting: 2, current: { succeeded: 912, failed: 5, dead: 1 }, prior: { succeeded: 760, failed: 4, dead: 1 } };
    mount([], '/queue', [(c) => (c.method === 'GET' && c.path === '/queue/figures' ? { body: figures } : undefined)]);
    const strip = await screen.findByRole('group', { name: 'Jobs by state' });
    await waitFor(() => expect(within(strip).getByText('912')).toBeTruthy());
    expect(within(strip).getByText('14')).toBeTruthy();
    // Done 912 against 760; failed 5 against 4, where a rise is bad news; dead did not change.
    expect(within(strip).getByLabelText('+20.0% against the prior period').getAttribute('data-good')).toBe('true');
    expect(within(strip).getByLabelText('+25.0% against the prior period').getAttribute('data-good')).toBe('false');
    expect(strip.querySelectorAll('.lw-console-compare')).toHaveLength(2);
  });

  it('lists the jobs and asks again with the state filter', async () => {
    const { api } = mount([]);
    expect(await screen.findByText('report.send', { selector: 'td .lw-console-cut-text' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('State'), { target: { value: 'dead' } });
    await waitFor(() => expect(api.calls.some((c) => c.path === '/queue/jobs' && c.search.get('state') === 'dead')).toBe(true));
  });

  it('opens a job with its payload and escalated effect from a row click', async () => {
    const { history } = mount([]);
    fireEvent.click(await screen.findByText('report.send', { selector: 'td .lw-console-cut-text' }));
    expect(await screen.findByText('report.upload')).toBeTruthy();
    expect(screen.getByText('escalated')).toBeTruthy();
    expect(screen.getByText('TimeoutError: no answer')).toBeTruthy();
    expect(history.location().search).toBe(`?job=${JOB_ID}`);
  });

  it('pauses the job with the reason after the confirm', async () => {
    const { api } = mount(['console.queue.write'], `/queue?job=${JOB_ID}`);
    await screen.findByText('report.upload');
    fireEvent.change(screen.getByLabelText('Reason (optional)'), { target: { value: 'provider outage' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(posts(api)).toEqual([[`/queue/jobs/${JOB_ID}/pause`, { reason: 'provider outage' }]]));
  });

  it('confirms the escalated effect with the reason and the result', async () => {
    const { api } = mount(['console.queue.write'], `/queue?job=${JOB_ID}`);
    await screen.findByText('report.upload');
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'report is delivered' } });
    fireEvent.change(screen.getByLabelText('Result for a confirm (JSON, optional)'), { target: { value: '{"reportId":"p9"}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm done' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
    await waitFor(() =>
      expect(posts(api)).toEqual([[`/queue/effects/${EFFECT_ID}/decide`, { decision: 'confirmed', reason: 'report is delivered', result: { reportId: 'p9' } }]]),
    );
  });

  it('lists the escalated effects over the jobs and opens the job of one', async () => {
    const row: EscalatedEffectView = { ...EFFECT, jobKind: 'report.send', jobState: 'waiting' };
    const escalated: Route = (c) => (c.method === 'GET' && c.path === '/queue/effects/escalated' ? { body: { rows: [row], total: 1 } } : undefined);
    const { history } = mount([], '/queue', [escalated]);
    const list = await screen.findByRole('region', { name: 'Escalated effects' });
    expect(within(list).getByText('Escalated effects (1)')).toBeTruthy();
    fireEvent.click(within(list).getByRole('button', { name: 'Open job report.send (waiting)' }));
    await waitFor(() => expect(history.location().search).toBe(`?job=${JOB_ID}`));
  });

  it('releases a job that a lease loss held after the confirm', async () => {
    const held: QueueJobView = { ...JOB, leaseOwner: `job.held:${JOB_ID}`, leaseLosses: 1, effects: [] };
    const job: Route = (c) => (c.method === 'GET' && c.path === `/queue/jobs/${JOB_ID}` ? { body: held } : undefined);
    const release: Route = (c) => (c.method === 'POST' && c.path === `/queue/jobs/${JOB_ID}/release` ? { body: { id: JOB_ID, state: 'queued', cancelRequested: false } } : undefined);
    const { api } = mount(['console.queue.write'], `/queue?job=${JOB_ID}`, [job, release]);
    fireEvent.click(await screen.findByRole('button', { name: 'Release' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(posts(api)).toEqual([[`/queue/jobs/${JOB_ID}/release`, {}]]));
  });

  it('offers no release for a job that waits on an effect', async () => {
    mount(['console.queue.write'], `/queue?job=${JOB_ID}`);
    await screen.findByRole('button', { name: 'Pause' });
    expect(screen.queryByRole('button', { name: 'Release' })).toBeNull();
  });

  it('shows no actions without console.queue.write', async () => {
    mount([], `/queue?job=${JOB_ID}`);
    await screen.findByText('report.upload');
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Confirm done' })).toBeNull();
  });
});
