// The GPU page of the playground console: its three endpoints and the guard of the `gpu.*` keys, on
// the fleet of `deploy/fleet.toml`. The keys come from Python through the config document.
import { randomUUID } from 'node:crypto';
import { AUDIT } from '@launchwrighthq/audit';
import { DYNAMIC_CONFIG } from '@launchwrighthq/config';
import type { FleetView, PreviewView } from '@launchwrighthq/gpu/console';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recordedFleet, writeFleet } from '../../examples/showcase/gpu.mts';
import { type Booted, bootPlayground, request, signedIn, signedInGlobally, SYSTEM } from '../support/playground.mts';

const CSRF = randomUUID();
const LEAVES = ['console.enter', 'gpu.read', 'console.settings.write'];

let booted: Booted;
let cookie: string;
beforeAll(async () => {
  booted = await bootPlayground();
  await writeFleet(booted.app, await recordedFleet(new Date()));
  ({ cookie } = await signedInGlobally(booted.app, LEAVES));
});
afterAll(async () => booted?.app.shutdown());

function send(path: string, body: unknown): Promise<Response> {
  const headers = { 'content-type': 'application/json', cookie: `${cookie}; __Host-lw_csrf=${CSRF}`, 'x-csrf-token': CSRF };
  return request(booted.hono, path, { method: 'POST', headers, body: JSON.stringify(body) });
}

const change = (key: string, value: unknown) => ({ environment: 'local', changes: [{ key, value }] });

async function refusal(res: Response): Promise<[number, string]> {
  return [res.status, ((await res.json()) as { error: { code: string } }).error.code];
}

describe('the GPU page of the playground', () => {
  it('gives the three groups of the plan to an operator with a global role only', async () => {
    const res = await request(booted.hono, '/v1/console/gpu/state', { headers: { cookie } });
    const view = (await res.json()) as FleetView;
    expect(view.editable).toBe(true);
    expect(view.state?.groups.map((group) => group.name)).toEqual(['chat', 'video', 'livestream']);

    const tenant = await signedIn(booted.app, LEAVES);
    const denied = await request(booted.hono, '/v1/console/gpu/state', { headers: { cookie: tenant.cookie } });
    expect(await refusal(denied)).toEqual([403, 'gpu.read.global']);
  });

  it('names the machines that a stopped group ends, each with the grace of its group', async () => {
    const res = await send('/v1/console/gpu/preview', change('gpu.group.video.mode', 'stop'));
    const preview = (await res.json()) as PreviewView;
    expect(preview.stops.map(({ pool, way, seconds }) => ({ pool, way, seconds }))).toEqual([{ pool: 'video-long', way: 'grace', seconds: 900 }]);
    expect(preview.groups).toEqual([{ name: 'video', queued: 'wait' }]);
  });

  it('saves a change for one environment with its reason and its audit row', async () => {
    const res = await send('/v1/console/gpu/changes', { ...change('gpu.group.chat.max_gpus', 6), reason: 'More chats today' });
    expect([res.status, await res.json()]).toEqual([200, { saved: ['gpu.group.chat.max_gpus'] }]);

    const state = await request(booted.hono, '/v1/console/gpu/state?environment=local', { headers: { cookie } });
    const view = (await state.json()) as FleetView;
    expect(view.saved).toEqual([expect.objectContaining({ key: 'gpu.group.chat.max_gpus', scope: 'environment', reason: 'More chats today' })]);
    const { rows } = await booted.app.get(AUDIT).query({ tenantId: SYSTEM.tenantId, entityId: 'gpu.group.chat.max_gpus', limit: 10 });
    expect(rows.map((row) => row.after)).toEqual([{ value: 6 }]);
  });

  it.each([
    ['gpu.group.chat.share_daily', { USD: 11_000 }, 'gpu.limit.shares'],
    ['gpu.group.podcast.mode', 'hold', 'gpu.group.unknown'],
    ['gpu.pool.live.cards', ['a100-80'], 'gpu.card.invalid'],
  ])('refuses %s with %j in the preview, in the save and in the config service', async (key, value, code) => {
    const answers = [
      await refusal(await send('/v1/console/gpu/preview', change(key, value))),
      await refusal(await send('/v1/console/gpu/changes', { ...change(key, value), reason: 'A test' })),
    ];
    expect(answers).toEqual([
      [400, code],
      [400, code],
    ]);
    const saved = booted.app.get(DYNAMIC_CONFIG).set(key, value, SYSTEM.userId, 'A test', { scope: 'environment', scopeId: 'local' });
    await expect(saved).rejects.toMatchObject({ code });
  });
});
