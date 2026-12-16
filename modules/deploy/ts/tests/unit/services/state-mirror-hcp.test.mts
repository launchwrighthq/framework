import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HcpApi } from '../../../src/services/hcp-api.mts';
import { parseState } from '../../../src/services/state-file.mts';
import { HcpStateMirror } from '../../../src/services/state-mirror-hcp.mts';
import { type HttpFixture, replay } from '../../support/replay.mts';
import { FakeHcpApi, makeState } from '../../support/state-files.mts';

const REF = { project: 'acme', environment: 'production', root: 'app' };
const WORKSPACE = 'acme-production-app-mirror';

type HcpFixture = HttpFixture & { config: { hostname: string; token: string; organization: string }; state: string; state6: string };
const fixture = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'replay', 'tfstate', 'hcp.json'), 'utf8')) as HcpFixture;

/** The mirror on the real HcpApi with the replay fetch of one recorded scenario, and the requests it sent. */
function recorded(scenario: string): { mirror: HcpStateMirror; sent: string[]; remaining: () => number } {
  const http = replay(fixture, scenario);
  const sent: string[] = [];
  const { hostname, token, organization } = fixture.config;
  const api = new HcpApi({
    hostname,
    token,
    fetch: (url, init) => {
      sent.push(`${init.method} ${new URL(url).pathname}`);
      return http.fetch(url, init);
    },
  });
  // The recorded workspace is acme-production-app, so the mirror names the workspace without -mirror.
  return { mirror: new HcpStateMirror({ name: 'hcp-copy', api, organization, workspace: '<project>-<environment>-<root>' }), sent, remaining: http.remaining };
}

const WS_PATH = '/api/v2/workspaces/ws-8DfQwvNdeN5ue6ZQ';
const WRITE_CALLS = [
  'GET /api/v2/organizations/acme/workspaces/acme-production-app',
  `GET ${WS_PATH}/current-state-version`,
  'GET /api/state-versions/sv-6c3RhdGUtdjY/hosted_state',
  'GET /v1/object/dmF1bHQ6djE6c3RhdGUtdjY',
  `POST ${WS_PATH}/actions/lock`,
  `POST ${WS_PATH}/state-versions`,
  `POST ${WS_PATH}/actions/unlock`,
];

describe('HcpStateMirror on recorded HCP Terraform answers', () => {
  it('reads the workspace and the current version, then sends lock, state version and unlock in that order', async () => {
    const r = recorded('mirror-write');
    const result = await r.mirror.write(REF, Buffer.from(fixture.state), { run: 'r-1' });
    expect([result, r.sent, r.remaining()]).toEqual(['written', WRITE_CALLS, 0]);
  });

  it('sends the unlock after a refused state version and fails the write', async () => {
    const r = recorded('mirror-write-refused');
    await expect(r.mirror.write(REF, Buffer.from(fixture.state), { run: 'r-1' })).rejects.toMatchObject({ code: 'deploy.state.refused' });
    expect([r.sent, r.remaining()]).toEqual([WRITE_CALLS, 0]);
  });

  it('lists the versions and downloads the one of the serial for a restore', async () => {
    const r = recorded('mirror-restore');
    const bytes = await r.mirror.read(REF, 6);
    expect([Buffer.from(bytes).toString('utf8'), r.sent, r.remaining()]).toEqual([
      fixture.state6,
      ['GET /api/v2/organizations/acme/workspaces/acme-production-app', 'GET /api/v2/state-versions', 'GET /api/state-versions/sv-6c3RhdGUtdjY/hosted_state', 'GET /v1/object/dmF1bHQ6djE6c3RhdGUtdjY'],
      0,
    ]);
  });
});

function world(): { api: FakeHcpApi; mirror: HcpStateMirror; wsId: string } {
  const api = new FakeHcpApi();
  const ws = api.addWorkspace(WORKSPACE);
  return { api, wsId: ws.id, mirror: new HcpStateMirror({ name: 'hcp-copy', api, organization: 'acme-org' }) };
}

describe('HcpStateMirror', () => {
  it('sends lock, state version and unlock in that order', async () => {
    const { api, mirror, wsId } = world();
    expect(await mirror.write(REF, makeState({ serial: 2 }), { run: 'r1' })).toBe('written');
    expect(api.calls).toEqual([
      ['lock', wsId],
      ['create', wsId],
      ['unlock', wsId],
    ]);
  });

  it('uploads the serial, lineage and md5 of the state bytes', async () => {
    const { api, mirror, wsId } = world();
    const state = makeState({ serial: 2 });
    await mirror.write(REF, state, { run: 'r1' });
    const version = api.versionsById.get(wsId)?.[0];
    expect([version?.serial, version?.lineage, version?.md5]).toEqual([2, 'lineage-a', createHash('md5').update(state).digest('hex')]);
  });

  it('unlocks the workspace after a failed state version', async () => {
    const { api, mirror, wsId } = world();
    api.failCreate = true;
    await expect(mirror.write(REF, makeState({ serial: 2 }), { run: 'r1' })).rejects.toMatchObject({ code: 'deploy.state.request' });
    expect(api.calls).toEqual([
      ['lock', wsId],
      ['create', wsId],
      ['unlock', wsId],
    ]);
  });

  it('reports present and takes no lock for the current version', async () => {
    const { api, mirror } = world();
    const state = makeState({ serial: 2 });
    await mirror.write(REF, state, { run: 'r1' });
    expect([await mirror.write(REF, state, { run: 'r2' }), api.calls.length]).toEqual(['present', 3]);
  });

  it('refuses a state of another lineage', async () => {
    const { mirror } = world();
    await mirror.write(REF, makeState({ serial: 2 }), { run: 'r1' });
    await expect(mirror.write(REF, makeState({ serial: 3, lineage: 'lineage-b' }), { run: 'r2' })).rejects.toMatchObject({ code: 'deploy.state.lineage' });
  });

  it('refuses the current serial with another hash', async () => {
    const { mirror } = world();
    await mirror.write(REF, makeState({ serial: 2, resources: 1 }), { run: 'r1' });
    await expect(mirror.write(REF, makeState({ serial: 2, resources: 2 }), { run: 'r2' })).rejects.toMatchObject({ code: 'deploy.state.diverged' });
  });

  it('refuses a missing workspace', async () => {
    const { mirror } = world();
    await expect(mirror.write({ ...REF, root: 'data' }, makeState(), { run: 'r1' })).rejects.toMatchObject({
      code: 'deploy.state.hcp-workspace',
      context: { workspace: 'acme-production-data-mirror' },
    });
  });

  it('downloads the version of one serial for a restore', async () => {
    const { mirror } = world();
    const states = [1, 2, 3].map((serial) => makeState({ serial }));
    for (const state of states) await mirror.write(REF, state, { run: 'r' });
    expect(Buffer.from(await mirror.read(REF, 2)).equals(Buffer.from(states[1] as Uint8Array))).toBe(true);
  });

  it('lists every version with its lineage, hash and time', async () => {
    const { mirror } = world();
    const states = [1, 2].map((serial) => makeState({ serial }));
    for (const state of states) await mirror.write(REF, state, { run: 'r' });
    const times = ['2026-12-15T08:00:00.000Z', '2026-12-15T08:01:00.000Z'];
    expect(await mirror.versions(REF)).toEqual(states.map((s, i) => ({ lineage: 'lineage-a', serial: parseState(s).serial, sha256: parseState(s).sha256, time: times[i] })));
  });

  it('throws missing for a serial that the workspace lacks', async () => {
    await expect(world().mirror.read(REF, 9)).rejects.toMatchObject({ code: 'deploy.state.missing', context: { serial: 9 } });
  });
});
