/** @jsxImportSource react */
// The GPU page in jsdom on the shared fleet state: the numbers of the design board, the panel of a
// group, and the review that names what stops before anything is saved. The answers of the preview
// come from the same functions as on the server.
import { ConsoleApp, createConsoleClient, createMemoryHistory, type Me } from '@launchwrighthq/console/react';
import { createToastStore } from '@launchwrighthq/ui/react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { FleetView } from '../../../../src/console/index.mts';
// The pages load here, because a dom test waits in fake time and a chunk arrives in real time.
import '../../../../src/console/services/gpu.page.tsx';
import { GPU_PAGES } from '../../../../src/console/services/pages.mts';
import type { SettingChange } from '../../../../src/services/setting-change.mts';
import type { FleetState } from '../../../../src/services/state.mts';
import { previewChanges } from '../../../../src/services/stop-preview.mts';
import { makeState, withLimit } from '../../../support/fleet.mts';

afterEach(() => cleanup());

const TENANT = '0190f0f0-0000-7000-8000-000000000001';
const SAVED: FleetView['saved'] = [
  { key: 'gpu.group.video.daily', scope: 'environment', updatedBy: 'ann', updatedAt: '2026-12-22T16:48:00Z', reason: 'more video' },
  { key: 'gpu.group.training.mode', scope: 'environment', updatedBy: 'ann', updatedAt: '2026-12-21T09:00:00Z', reason: 'later' },
];

interface Sent {
  path: string;
  body: { environment: string; changes: SettingChange[]; reason?: string };
}

interface MountOptions {
  state?: FleetState | null;
  /** The leaves of the operator beside `gpu.read`. */
  leaves?: string[];
}

/** The page at `path`, and the bodies that it posts. */
function mount(path: string, { state = fresh(), leaves = ['console.settings.write'] }: MountOptions = {}): Sent[] {
  const sent: Sent[] = [];
  const me: Me = {
    actor: { userId: 'u-1', tenantId: TENANT, via: 'session', impersonatorId: null },
    permissions: ['console.enter', 'gpu.read', ...leaves],
    tenant: { id: TENANT },
    environment: 'production',
    version: '1.4.0',
    release: 'r1',
    modules: ['console', 'gpu'],
  };
  const view: FleetView = { environments: state === null ? [] : [{ name: state.environment, at: state.at }], state, saved: state === null ? [] : SAVED, editable: true };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const to = new URL(String(input), 'http://console.test').pathname.replace(/^\/v1\/console/, '');
    if (to === '/me') return Response.json(me);
    if (to === '/gpu/state') return Response.json(view);
    if (init?.method === 'POST' && state !== null) {
      const body = JSON.parse(String(init.body)) as Sent['body'];
      sent.push({ path: to, body });
      return Response.json(to === '/gpu/preview' ? previewChanges(state, body.changes) : { saved: body.changes.map((change) => change.key) });
    }
    return Response.json({ error: { code: 'http.not_found', message: 'Not found' } }, { status: 404 });
  };
  // The toasts stay until the test ends: no dismiss timer outlives it.
  const toasts = createToastStore({ setTimer: () => undefined, clearTimer: () => undefined });
  render(<ConsoleApp pages={GPU_PAGES} client={createConsoleClient({ fetch })} toasts={toasts} history={createMemoryHistory(path)} />);
  return sent;
}

/** The fixture as if its last pass was now, so the page shows no stale banner. */
const fresh = (): FleetState => makeState({ at: new Date().toISOString() });

async function rowOf(table: string, name: string): Promise<HTMLElement> {
  const grid = await screen.findByRole('table', { name: table });
  return (await within(grid).findByRole('link', { name })).closest('tr') as HTMLElement;
}
const cells = (row: HTMLElement): string[] => [...row.querySelectorAll('td')].map((cell) => cell.textContent ?? '');

/** Opens the review of the daily limit of group `video`. */
async function lowerVideo(amount: string): Promise<HTMLElement> {
  const panel = await screen.findByRole('dialog', { name: /^video/ });
  fireEvent.change(within(panel).getByLabelText('Daily limit'), { target: { value: amount } });
  fireEvent.click(within(panel).getByRole('button', { name: 'Review changes' }));
  return screen.findByRole('dialog', { name: /limit to/ });
}

describe('GPU page', () => {
  it('shows the spend, the GPUs and the cost of the whole fleet with the kept money', async () => {
    mount('/gpu');
    expect((await screen.findByRole('region', { name: 'Spent today' })).textContent).toContain('$83.40 of $120.00, $7.90 kept for chat');
    expect(screen.getByRole('region', { name: 'GPUs in use' }).textContent).toContain('7 of 12');
    expect(screen.getByRole('region', { name: 'Cost now' }).textContent).toContain('$6.70 an hour, on 5 machines');
  });

  it('shows each group with its spend, GPUs, state, suppliers and cards', async () => {
    mount('/gpu');
    expect(cells(await rowOf('Groups', 'chat')).slice(0, 6)).toEqual(['chat1 pool, $30 guaranteed', '$22.10 of $40', '2 of 4', 'Running', 'defaults', 'rtx-4090']);
    expect(cells(await rowOf('Groups', 'video')).slice(0, 6)).toEqual(['video2 pools, $20 guaranteed', '$41.30 of $50', '4 of 4', 'Near limit', 'defaults', 'a100-80']);
    expect(cells(await rowOf('Groups', 'livestream')).slice(0, 6)).toEqual(['livestream1 pool', '$20.00 of $20', '1 of 2', 'Limit reached', 'runpod', 'rtx-4090']);
    expect(cells(await rowOf('Groups', 'training')).slice(0, 6)).toEqual(['training1 pool', '$0.00 of $15', '0 of 4', 'On hold', 'vast', 'a100-80']);
  });

  it('shows a card type with no daily limit without a bar, and an own machine as free', async () => {
    mount('/gpu');
    const card = await rowOf('Card types', 'a100-80');
    expect(cells(card)).toEqual(['a100-80', '$41.30 no daily limit', '4 of 4 GPUs']);
    expect(within(card).queryByRole('meter')).toBeNull();
    expect(cells(await rowOf('Suppliers', 'local-docker'))).toEqual(['local-docker', 'Free own machine', '1 GPU, not counted']);
  });

  it('opens a card type and a supplier that have no limit and no use yet', async () => {
    const state = fresh();
    mount('/gpu', { state: { ...state, limits: state.limits.filter((limit) => !['h100-80', 'runpod'].includes(limit.name)) } });
    expect(cells(await rowOf('Card types', 'h100-80'))).toEqual(['h100-80', '$0.00 no daily limit', '0 GPUs']);
    const link = within(await rowOf('Suppliers', 'runpod')).getByRole('link', { name: 'runpod' });
    fireEvent.click(link);
    expect(await screen.findByRole('dialog', { name: /^runpod/ })).toBeTruthy();
  });

  it('says why a pool waits, with its amounts as money', async () => {
    mount('/gpu');
    expect(cells(await rowOf('Pools', 'live'))[3]).toBe('Limit reachedgroup livestream at $20.00 of $20.00want 3 is above max 2');
    expect(cells(await rowOf('Pools', 'train'))[3]).toContain('On hold');
  });

  it('says "No daily limit" and draws no bar without a limit of the environment', async () => {
    mount('/gpu', { state: withLimit(fresh(), 'production', { daily: null, kept: null }) });
    const total = await screen.findByRole('region', { name: 'Spent today' });
    expect(total.textContent).toContain('$83.40 No daily limit');
    expect(within(total).queryByRole('meter')).toBeNull();
  });

  it('warns when the last pass is older than three intervals', async () => {
    mount('/gpu', { state: makeState({ at: new Date(Date.now() - 91_000).toISOString() }) });
    expect(await screen.findByText('The GPU control process does not report.')).toBeTruthy();
  });

  it('shows no warning while the passes come in time', async () => {
    mount('/gpu');
    await rowOf('Groups', 'chat');
    expect(screen.queryByText('The GPU control process does not report.')).toBeNull();
  });

  it('shows the empty state when no control process wrote a state', async () => {
    mount('/gpu', { state: null });
    expect(await screen.findByText('No GPU control process has reported.')).toBeTruthy();
  });

  it('lists the saved settings of a group that left the plan on request', async () => {
    mount('/gpu');
    expect(await screen.findByText(/2 saved settings name a group that the plan no longer has/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show them' }));
    expect(within(screen.getByRole('list', { name: 'Unused settings' })).getByText('gpu.group.music.daily')).toBeTruthy();
  });
});

describe('GPU settings panel', () => {
  it('says where each value of a group comes from', async () => {
    mount('/gpu?edit=group.video');
    const panel = await screen.findByRole('dialog', { name: /^video/ });
    const source = (label: string): string => within(panel).getByLabelText(label).closest('.lw-gpu-field')?.querySelector('.lw-gpu-source')?.textContent ?? '';
    expect(source('Daily limit')).toMatch(/^Set live by ann, .*Use inherited$/);
    expect(source('Most GPUs at once')).toBe('Set in the plan file');
    expect(source('Time to finish a job at a limit')).toBe('Built in');
    expect(source('Suppliers')).toBe('From defaults');
    expect(source('Highest price per GPU hour')).toBe('From card type a100-80');
    expect((within(panel).getByLabelText('Highest price per GPU hour') as HTMLInputElement).value).toBe('$1.60');
    expect(within(panel).getByText(/Pool video-long has its own value for "release after idle" \(120 s\)/)).toBeTruthy();
  });

  it('gives an operator without the write leaf read-only fields and no switch', async () => {
    mount('/gpu?edit=group.video', { leaves: [] });
    const panel = await screen.findByRole('dialog', { name: /^video/ });
    expect((within(panel).getByLabelText('Daily limit') as HTMLInputElement).disabled).toBe(true);
    expect(within(panel).queryByRole('button', { name: 'Review changes' })).toBeNull();
    expect(screen.queryByText('Stop all GPUs')).toBeNull();
  });

  it('refuses a text that is no amount before a review', async () => {
    mount('/gpu?edit=group.video');
    const panel = await screen.findByRole('dialog', { name: /^video/ });
    fireEvent.change(within(panel).getByLabelText('Daily limit'), { target: { value: 'ten' } });
    expect(within(panel).getByRole('alert').textContent).toContain('Give an amount such as $40.00');
    expect((within(panel).getByRole('button', { name: 'Review changes' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('GPU review dialog', () => {
  it('names the machines that a limit below the spend stops, and saves only with a reason', async () => {
    const sent = mount('/gpu?edit=group.video');
    const dialog = await lowerVideo('$40.00');
    expect(within(dialog).getByRole('heading').textContent).toBe('Lower the video limit to $40.00?');
    const effects = await within(dialog).findByRole('list', { name: 'What happens' });
    expect(dialog.textContent).toContain('video already spent $41.30 today, so it stops now. It starts again at 00:00 UTC');
    expect(within(effects).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      '1 idle machine is released at oncelw-production-video-short-1 (video-short, 2 x a100-80)',
      '1 busy machine gets 10 min to finish its joblw-production-video-long-1 (video-long, 2 x a100-80)',
      'Waiting jobs of video stay in the queue',
      'chat and livestream do not change',
    ]);
    const confirm = within(dialog).getByRole('button', { name: 'Lower the limit' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    expect(sent.map((call) => call.path)).toEqual(['/gpu/preview']);
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'Keep video low' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(sent.at(-1)).toEqual({ path: '/gpu/changes', body: { environment: 'production', changes: [{ key: 'gpu.group.video.daily', value: { USD: 4000 } }], reason: 'Keep video low' } }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('says that no machine stops for a limit above the spend', async () => {
    mount('/gpu?edit=group.video');
    const dialog = await lowerVideo('45');
    expect(await within(dialog).findByText('No machine stops')).toBeTruthy();
  });

  it('changes a pool with its own value too when the operator asks for it', async () => {
    const sent = mount('/gpu?edit=group.video');
    const panel = await screen.findByRole('dialog', { name: /^video/ });
    fireEvent.change(within(panel).getByLabelText('Release after idle'), { target: { value: '60' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Review changes' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Change pool video-long too' }));
    await waitFor(() =>
      expect(sent.at(-1)?.body.changes).toEqual([
        { key: 'gpu.group.video.idle_seconds', value: 60 },
        { key: 'gpu.pool.video-long.idle_seconds', value: 60 },
      ]),
    );
  });

  it('removes a live value with "Use inherited"', async () => {
    const sent = mount('/gpu?edit=group.video');
    const panel = await screen.findByRole('dialog', { name: /^video/ });
    fireEvent.click(within(panel).getByRole('button', { name: 'Use inherited: Daily limit' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Review changes' }));
    await screen.findByRole('dialog', { name: 'Use the inherited daily limit for video?' });
    await waitFor(() => expect(sent.at(-1)?.body.changes).toEqual([{ key: 'gpu.group.video.daily', value: null }]));
  });

  it('asks for a reason before it stops all GPUs', async () => {
    const sent = mount('/gpu');
    fireEvent.click(await screen.findByRole('button', { name: 'Stop all GPUs' }));
    const dialog = await screen.findByRole('dialog', { name: 'Stop all GPUs?' });
    expect(await within(dialog).findByText('2 idle machines are released at once')).toBeTruthy();
    expect((within(dialog).getByRole('button', { name: 'Stop all GPUs' }) as HTMLButtonElement).disabled).toBe(true);
    expect(sent.map((call) => call.path)).toEqual(['/gpu/preview']);
  });
});
