import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { HcpStateDriver } from '../../../../src/drivers/tfstate/hcp.mts';
import { type HttpFixture, replay } from '../../../support/replay.mts';

const fixture = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', '..', '..', 'fixtures', 'replay', 'tfstate', 'hcp.json'), 'utf8')) as HttpFixture & {
  config: { token: string };
};
const ref = { project: 'acme', environment: 'production', root: 'app' };
const env = { TF_TOKEN_app_terraform_io: fixture.config.token };

function driver(scenario: string): HcpStateDriver {
  return new HcpStateDriver({ organization: 'acme' }, { request: replay(fixture, scenario).fetch });
}

async function rejection(p: Promise<unknown>): Promise<LaunchwrightError> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(LaunchwrightError);
  return err as LaunchwrightError;
}

describe('HcpStateDriver', () => {
  it('seeds an empty workspace with the lineage of the state under the lock, then unlocks', async () => {
    // A state push into an empty workspace gets a new lineage that HCP then refuses to change (2026-12-16).
    const http = replay(fixture, 'primary-seed');
    const sent: string[] = [];
    const d = new HcpStateDriver({ organization: 'acme' }, { request: (url, init) => (sent.push(`${init.method} ${new URL(url).pathname}`), http.fetch(url, init)) });
    await d.seed(ref, env, Buffer.from((fixture as unknown as { state: string }).state), { run: 'r-seed' });
    expect([d.fixedLineage, sent.map((s) => s.split('/').at(-1)), http.remaining()]).toEqual([true, ['acme-production-app', 'current-state-version', 'lock', 'state-versions', 'unlock'], 0]);
  });

  it('passes the preflight of a workspace in local execution mode', async () => {
    await expect(driver('workspace-local').preflight(ref, env)).resolves.toBeUndefined();
  });

  it('refuses a workspace in remote execution mode with deploy.state.hcp-mode', async () => {
    const err = await rejection(driver('workspace-remote').preflight(ref, env));
    expect(err.code).toBe('deploy.state.hcp-mode');
    expect(err.context).toMatchObject({ workspace: 'acme-production-app', executionMode: 'remote' });
  });

  it('refuses a missing workspace with deploy.state.hcp-workspace', async () => {
    const err = await rejection(driver('workspace-missing').preflight(ref, env));
    expect(err.code).toBe('deploy.state.hcp-workspace');
  });

  it('throws deploy.state.env before any request when the token is missing', async () => {
    const err = await rejection(driver('workspace-local').preflight(ref, {}));
    expect(err.code).toBe('deploy.state.env');
    expect(err.context).toEqual({ driver: 'hcp', key: 'TF_TOKEN_app_terraform_io' });
  });

  it('names the token key of a host with dots and hyphens', () => {
    const d = new HcpStateDriver({ organization: 'acme', hostname: 'tfe.my-corp.example' });
    expect(d.requires()).toEqual(['TF_TOKEN_tfe_my__corp_example']);
  });

  it('takes a workspace name from the settings', () => {
    const d = new HcpStateDriver({ organization: 'acme', workspace: 'shared-state' });
    expect(d.block(ref).settings).toMatchObject({ workspaces: { name: 'shared-state' } });
  });

  it('appends the root to a set workspace name when two roots share the state table', () => {
    const d = new HcpStateDriver({ organization: 'acme', workspace: 'shared-state' }, { rootCount: 2 });
    expect([d.workspace(ref), d.workspace({ ...ref, root: 'data' })]).toEqual(['shared-state-app', 'shared-state-data']);
  });

  it('keeps the default workspace name of each root when two roots share the state table', () => {
    const d = new HcpStateDriver({ organization: 'acme' }, { rootCount: 2 });
    expect(d.workspace(ref)).toBe('acme-production-app');
  });
});
