// The console endpoints of `gpu` (`gpuConsole`) and the guard of its keys, through the test console.
import { CONFIG_REGISTRY, configOverrides, DYNAMIC_CONFIG } from '@launchwrighthq/config';
import { bootConsoleTest, type ConsoleTest, json, OWNER_USER, SYSTEM } from '@launchwrighthq/console/testing';
import { DB } from '@launchwrighthq/db';
import { provider } from '@launchwrighthq/kernel';
import { RBAC } from '@launchwrighthq/rbac';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type FleetView, gpuConsole, type PreviewView } from '../../../src/console/index.mts';
import { gpuProvider, gpuTables } from '../../../src/index.mts';
import { gpuRegistry, insertState, makeState } from '../../support/fleet.mts';

const READER = 'u-reader';
const TENANT_READER = 'u-tenant-reader';
const STATE = '/v1/console/gpu/state';
const PREVIEW = '/v1/console/gpu/preview';
const CHANGES = '/v1/console/gpu/changes';
const PRODUCTION = { scope: 'environment', scopeId: 'production' };
const LOWER = { key: 'gpu.group.video.daily', value: { USD: 4000 } };

let t: ConsoleTest;
beforeEach(async () => {
  const keys = provider({
    name: 'keys',
    register(app) {
      app.instance(CONFIG_REGISTRY, gpuRegistry);
    },
  });
  t = await bootConsoleTest({ providers: [keys, gpuProvider], tables: gpuTables, extensions: [gpuConsole] });
  const rbac = t.app.get(RBAC);
  const role = await rbac.createRole(SYSTEM, { slug: 'gpu-reader', label: 'GPU reader' });
  await rbac.grant(SYSTEM, role.id, ['gpu.read']);
  await rbac.assign(SYSTEM, READER, role.id);
  await t.grant(TENANT_READER, ['gpu.read']);
});
afterEach(async () => {
  await t.close();
});

async function viewOf<T>(res: Promise<Response>): Promise<T> {
  return (await (await res).json()) as T;
}

async function overrides(): Promise<unknown[]> {
  const { key, scope, scopeId, value } = configOverrides;
  return t.app.get(DB).select({ key, scope, scopeId, value }).from(configOverrides);
}

async function refusal(res: Promise<Response>): Promise<[number, string]> {
  const answer = await res;
  return [answer.status, ((await answer.json()) as { error: { code: string } }).error.code];
}

describe('GET /v1/console/gpu/state', () => {
  it('gives an empty view when no control process wrote a state', async () => {
    expect(await viewOf<FleetView>(t.call(READER, STATE))).toEqual({ environments: [], state: null, saved: [], editable: true });
  });

  it('gives the written state as it is, with who saved each live value', async () => {
    const state = makeState();
    await insertState(t.app.get(DB), state);
    await t.app.get(DYNAMIC_CONFIG).set('gpu.group.video.daily', { USD: 5000 }, 'ann', 'raise it', PRODUCTION);
    const view = await viewOf<FleetView>(t.call(READER, STATE));
    expect(view.state).toEqual(state);
    expect(view.saved).toEqual([{ key: 'gpu.group.video.daily', scope: 'environment', updatedBy: 'ann', updatedAt: expect.any(String), reason: 'raise it' }]);
  });

  it('reads the environment that the query names', async () => {
    await insertState(t.app.get(DB), makeState());
    await insertState(t.app.get(DB), makeState({ environment: 'staging' }));
    const view = await viewOf<FleetView>(t.call(READER, `${STATE}?environment=staging`));
    expect([view.state?.environment, view.environments.map((row) => row.name)]).toEqual(['staging', ['production', 'staging']]);
  });

  it('refuses a reader whose role belongs to one tenant', async () => {
    expect(await refusal(t.call(TENANT_READER, STATE))).toEqual([403, 'gpu.read.global']);
    expect((await t.call('u-nobody', STATE)).status).toBe(403);
  });
});

describe('POST /v1/console/gpu/preview', () => {
  it('names the machines that a lower limit stops and saves nothing', async () => {
    await insertState(t.app.get(DB), makeState());
    const view = await viewOf<PreviewView>(t.call(READER, PREVIEW, json('POST', { environment: 'production', changes: [LOWER] })));
    expect(view.stops.map((stop) => [stop.label, stop.way, stop.seconds])).toEqual([
      ['lw-production-video-short-1', 'now', 0],
      ['lw-production-video-long-1', 'grace', 600],
    ]);
    expect(await overrides()).toEqual([]);
  });

  it('gives the refusal of the save before anything is saved', async () => {
    await insertState(t.app.get(DB), makeState());
    const changes = [{ key: 'gpu.limit.daily', value: { USD: 100 } }];
    expect(await refusal(t.call(READER, PREVIEW, json('POST', { environment: 'production', changes })))).toEqual([400, 'gpu.limit.shares']);
  });

  it('answers 404 for an environment with no state', async () => {
    expect(await refusal(t.call(READER, PREVIEW, json('POST', { environment: 'staging', changes: [LOWER] })))).toEqual([404, 'gpu.state.missing']);
  });
});

describe('POST /v1/console/gpu/changes', () => {
  const save = (user: string, changes: unknown[]) => t.call(user, CHANGES, json('POST', { environment: 'production', changes, reason: 'keep it low' }));

  it('saves in scope environment with one audit row, and a null value removes it again', async () => {
    await insertState(t.app.get(DB), makeState());
    expect((await save(OWNER_USER, [LOWER])).status).toBe(200);
    expect(await overrides()).toEqual([{ ...LOWER, ...PRODUCTION }]);
    const audit = (await t.app.get(DB).execute(sql`select entity_id, reason from audit_log where entity = 'config'`)) as unknown as { rows: unknown[] };
    expect(audit.rows).toEqual([{ entity_id: LOWER.key, reason: 'keep it low' }]);
    expect((await save(OWNER_USER, [{ key: LOWER.key, value: null }])).status).toBe(200);
    expect(await overrides()).toEqual([]);
  });

  it('refuses a reader without console.settings.write', async () => {
    await insertState(t.app.get(DB), makeState());
    expect((await save(READER, [LOWER])).status).toBe(403);
  });

  it('saves nothing when one change of a batch is refused', async () => {
    await insertState(t.app.get(DB), makeState());
    expect(await refusal(save(OWNER_USER, [LOWER, { key: 'gpu.group.chat.cards', value: [] }]))).toEqual([400, 'gpu.group.no_cards']);
    expect(await overrides()).toEqual([]);
    expect(t.app.get(DYNAMIC_CONFIG).get(LOWER.key, { scopeIds: { environment: 'production' } })).toBeNull();
  });

  it('raises the total and a share in one batch, in the order that stays valid', async () => {
    await insertState(t.app.get(DB), makeState());
    const changes = [
      { key: 'gpu.group.chat.share_daily', value: { USD: 13_000 } },
      { key: 'gpu.group.chat.daily', value: { USD: 13_000 } },
      { key: 'gpu.limit.daily', value: { USD: 20_000 } },
    ];
    expect((await save(OWNER_USER, changes)).status).toBe(200);
  });
});

describe('gpuProvider', () => {
  it('refuses a bad value that another page or project code saves', async () => {
    await insertState(t.app.get(DB), makeState());
    const saving = t.app.get(DYNAMIC_CONFIG).set('gpu.group.music.daily', { USD: 1 }, 'ann', 'typo', PRODUCTION);
    await expect(saving).rejects.toMatchObject({ code: 'gpu.group.unknown' });
    expect(await overrides()).toEqual([]);
  });

  it('counts a value that was saved after the last pass', async () => {
    await insertState(t.app.get(DB), makeState());
    const config = t.app.get(DYNAMIC_CONFIG);
    await config.set('gpu.limit.daily', { USD: 6000 }, 'ann', 'lower', PRODUCTION);
    await expect(config.set('gpu.group.livestream.share_daily', { USD: 1500 }, 'ann', 'share', PRODUCTION)).rejects.toMatchObject({ code: 'gpu.limit.shares' });
  });

  it('checks a global value against each environment that has a state', async () => {
    await insertState(t.app.get(DB), makeState());
    await expect(t.app.get(DYNAMIC_CONFIG).set('gpu.limit.daily', { USD: 100 }, 'ann', 'everywhere')).rejects.toMatchObject({ code: 'gpu.limit.shares' });
  });

  it('lets a value through when no control process wrote a state', async () => {
    await t.app.get(DYNAMIC_CONFIG).set('gpu.group.music.daily', { USD: 1 }, 'ann', 'before the first pass', PRODUCTION);
    expect(await overrides()).toHaveLength(1);
  });
});
