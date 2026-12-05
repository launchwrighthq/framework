// The abtests routes on the booted playground API: the launch answer with a group
// and its proof, an exposure and an action, and the client store that exposes before the launch.
import { randomUUID } from 'node:crypto';
import { ABTESTS, type Launch } from '@launchwrighthq/abtests';
import { createAbtests } from '@launchwrighthq/abtests/client';
import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { notesLayout } from '../../apps/api/src/domain/abtests/catalog.mts';
import { type Booted, bootPlayground, request, signedIn } from '../support/playground.mts';

const TEST = notesLayout.name;
const [CONTROL, OTHER] = notesLayout.groups as [string, string];
const ACTION = notesLayout.actions?.[0] as string;
const CSRF = 'c'.repeat(32);

let booted: Booted;
beforeAll(async () => {
  booted = await bootPlayground();
  await booted.app.get(ABTESTS).writeSplit(TEST, { enabled: true, weights: { [CONTROL]: 0, [OTHER]: 100 } }, 'admin:playground', 'start the test');
});
afterAll(async () => booted?.app.shutdown());

const launchOf = async (cookie: string): Promise<Launch> => {
  const res = await request(booted.hono, '/v1/abtests/launch', { headers: { cookie } });
  expect([res.status, res.headers.get('cache-control')]).toEqual([200, 'no-store']);
  return (await res.json()) as Launch;
};

const postEvent = (cookie: string, body: unknown): Promise<Response> =>
  request(booted.hono, '/v1/abtests/events', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', cookie: `${cookie}; __Host-lw_csrf=${CSRF}`, 'x-csrf-token': CSRF },
  });

/** The people, exposures and people with the action in group `OTHER`. Both cases write rows to one database. */
const countsOf = async (): Promise<{ exposed: number; impressions: number; acted: number }> => {
  const group = (await booted.app.get(ABTESTS).results(TEST, { tenantId: DEFAULT_TENANT_ID })).groups.find((g) => g.group === OTHER);
  return { exposed: group?.exposed ?? 0, impressions: group?.impressions ?? 0, acted: group?.actions[ACTION] ?? 0 };
};

describe('the abtests routes of the playground', () => {
  it('gives the launch group with a proof, records an exposure and an action, and refuses a wrong proof', async () => {
    const before = await countsOf();
    const { cookie } = await signedIn(booted.app, []);
    const launch = await launchOf(cookie);
    expect(launch.groups).toEqual({ [TEST]: OTHER });
    const proof = launch.proofs[TEST] as string;
    const wrong = await postEvent(cookie, { kind: 'exposed', exposureId: randomUUID(), test: TEST, surface: 'web', group: CONTROL, proof });
    expect(wrong.status).toBe(403);
    expect(await wrong.json()).toMatchObject({ error: { code: 'abtests.proof.invalid' } });
    const exposureId = randomUUID();
    const exposed = await postEvent(cookie, { kind: 'exposed', exposureId, test: TEST, surface: 'web', group: OTHER, proof });
    expect([exposed.status, await exposed.json()]).toEqual([200, { ok: true }]);
    const acted = await postEvent(cookie, { kind: 'action', exposureId, test: TEST, surface: 'web', action: ACTION });
    expect([acted.status, await acted.json()]).toEqual([200, { ok: true }]);
    const after = await countsOf();
    expect([after.exposed - before.exposed, after.impressions - before.impressions, after.acted - before.acted]).toEqual([1, 1, 1]);
  });

  it('accepts the exposure that the client store takes before the launch answer arrives', async () => {
    const { cookie } = await signedIn(booted.app, []);
    const statuses: number[] = [];
    const errors: unknown[] = [];
    const client = createAbtests({
      surface: 'web',
      controls: { [TEST]: CONTROL },
      storage: null,
      post: async (body) => {
        const res = await postEvent(cookie, body);
        statuses.push(res.status);
        if (!res.ok) throw new Error(`abtests ${body.kind} answered ${res.status}`);
      },
      onError: (error) => void errors.push(error),
    });
    client.expose(TEST, { hold: true });
    client.act(TEST, ACTION);
    expect(client.shown(TEST)).toBeNull();
    client.setLaunch(await launchOf(cookie));
    await expect.poll(() => statuses.length).toBe(2);
    expect([statuses, errors]).toEqual([[200, 200], []]);
    expect(client.shown(TEST)).toBe(OTHER);
  });
});
