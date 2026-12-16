import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { HcpApi } from '../../../src/services/hcp-api.mts';
import { type HttpFixture, replay } from '../../support/replay.mts';

type HcpFixture = HttpFixture & { config: { hostname: string; token: string; organization: string; workspace: string }; state: string };

const fixture = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'replay', 'tfstate', 'hcp.json'), 'utf8')) as HcpFixture;
const { hostname, token, organization, workspace } = fixture.config;
const WS_ID = 'ws-8DfQwvNdeN5ue6ZQ';

function api(scenario: string): { hcp: HcpApi; http: ReturnType<typeof replay>; headers: Array<Record<string, string>> } {
  const http = replay(fixture, scenario);
  const headers: Array<Record<string, string>> = [];
  const hcp = new HcpApi({
    hostname,
    token,
    fetch: (url, init) => {
      headers.push(init.headers);
      return http.fetch(url, init);
    },
  });
  return { hcp, http, headers };
}

describe('HcpApi', () => {
  it('reads the id and the execution mode of a workspace', async () => {
    const { hcp, http } = api('workspace-remote');
    expect(await hcp.workspace(organization, workspace)).toEqual({ id: WS_ID, name: workspace, executionMode: 'remote' });
    expect(http.remaining()).toBe(0);
  });

  it('returns null for a workspace that HCP does not know', async () => {
    const { hcp } = api('workspace-missing');
    expect(await hcp.workspace(organization, workspace)).toBeNull();
  });

  it('downloads the current state version through the redirect to the object store, without the token there', async () => {
    const { hcp, http, headers } = api('current-state');
    const v = await hcp.currentStateVersion(WS_ID);
    expect(v).toMatchObject({ id: 'sv-g4rqST72reoHMM5a', serial: 7 });
    const bytes = await hcp.download((v as { downloadUrl: string }).downloadUrl);
    expect(Buffer.from(bytes).toString('utf8')).toBe(fixture.state);
    // The hosted_state URL on the HCP host needs the token; the signed object store URL of its 302 must not get it.
    expect([headers[1]?.authorization, headers[2]?.authorization]).toEqual([`Bearer ${token}`, undefined]);
    expect(http.remaining()).toBe(0);
  });

  it('refuses a download redirect without an https Location with deploy.state.redirect', async () => {
    const hcp = new HcpApi({ hostname, token, fetch: async () => new Response(null, { status: 302, headers: { location: 'http://archivist.terraform.io/v1/object/x' } }) });
    await expect(hcp.download(`https://${hostname}/api/state-versions/sv-1/hosted_state`)).rejects.toMatchObject({ code: 'deploy.state.redirect', context: { status: 302 } });
  });

  it('returns null when the workspace holds no state', async () => {
    const { hcp } = api('current-state-none');
    expect(await hcp.currentStateVersion(WS_ID)).toBeNull();
  });

  it('lists every page of finalized state versions with their time, oldest serial first', async () => {
    // The pending version of serial 8 holds no state data yet, so the list leaves it out.
    const { hcp, http } = api('versions');
    const list = await hcp.stateVersions(organization, workspace);
    expect([list.map((v) => [v.serial, v.createdAt]), http.remaining()]).toEqual([
      [
        [5, '2026-12-13T08:00:00.000Z'],
        [6, '2026-12-14T08:00:00.000Z'],
        [7, '2026-12-15T08:00:00.000Z'],
      ],
      0,
    ]);
  });

  it('sends lock, state version and unlock with the bodies of the fixture', async () => {
    const { hcp, http } = api('write');
    const state = Buffer.from(fixture.state);
    const parsed = JSON.parse(fixture.state) as { serial: number; lineage: string };
    await hcp.lock(WS_ID, 'lw deploy state mirror');
    await hcp.createStateVersion(WS_ID, { serial: parsed.serial, lineage: parsed.lineage, md5: createHash('md5').update(state).digest('hex'), state });
    await hcp.unlock(WS_ID);
    expect(http.remaining()).toBe(0);
  });

  it('rejects a refused state version with deploy.state.refused and no token', async () => {
    const { hcp } = api('write-refused');
    const state = Buffer.from(fixture.state);
    const parsed = JSON.parse(fixture.state) as { serial: number; lineage: string };
    await hcp.lock(WS_ID, 'lw deploy state mirror');
    const err = await hcp.createStateVersion(WS_ID, { serial: parsed.serial, lineage: parsed.lineage, md5: createHash('md5').update(state).digest('hex'), state }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(LaunchwrightError);
    expect((err as LaunchwrightError).code).toBe('deploy.state.refused');
    expect(JSON.stringify({ m: (err as LaunchwrightError).message, c: (err as LaunchwrightError).context })).not.toContain(token);
  });
});
