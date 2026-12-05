import { DEPLOY, DEPLOY_STEPS, type DeployConfig, deployRun, ImagesStep, VerifyStep } from '@launchwrighthq/deploy';
import { FakeRegistry } from '@launchwrighthq/deploy/testing';
import { CONFIG } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { playgroundSections } from '../../apps/api/src/main.mts';
import { type DeployCommit, deployCommit } from '../support/deploy-commit.mts';
import { type Booted, bootPlayground, PLAYGROUND } from '../support/playground.mts';

/** Fake registry keys: the fake registry checks only that both are set. */
const KEYS = { GHCR_USER: 'playground-bot', GHCR_TOKEN: 'ghp_playground_test_token_1' };

let booted: Booted;
let commit: DeployCommit;
const registry = new FakeRegistry();

beforeAll(async () => {
  commit = await deployCommit();
  const sections = playgroundSections();
  booted = await bootPlayground({ sections: { ...sections, deploy: { ...(sections.deploy as DeployConfig), root: PLAYGROUND } } });
  const deploy = booted.app.get(DEPLOY);
  booted.app
    .get(DEPLOY_STEPS)
    .extend('images', (cfg) => new ImagesStep(cfg, { git: () => commit.git, registry: registry.opener() }))
    .extend('verify', (cfg) => new VerifyStep(cfg, { status: async (t) => (await deploy.status(t)).nodes, registry: registry.opener() }));
});
afterAll(async () => booted?.app.shutdown());

describe('lw deploy run test', () => {
  it('plans every step of the test environment on the fake target and the fake registry', async () => {
    const out: string[] = [];
    const err: string[] = [];
    const r = await deployRun({
      environment: 'test',
      apply: false,
      allowUnpushed: false,
      breakLock: false,
      keys: { values: KEYS, operatorKeys: Object.keys(KEYS) },
      root: PLAYGROUND,
      targetsFile: booted.app.get(CONFIG).section<DeployConfig>('deploy').file,
      steps: booted.app.get(DEPLOY_STEPS),
      git: commit.git,
      clock: fakeClock('2026-11-27T10:12:00Z'),
      hostname: 'laptop',
      out: (l) => out.push(l),
      err: (l) => err.push(l),
    });
    expect([r.code, err, r.record.commit]).toEqual([0, [], commit.tree]);
    expect(r.record.steps.map((s) => `${s.name} ${s.state}`)).toEqual(['images planned', 'migrate planned', 'release planned', 'verify planned']);
    expect(r.record.steps[0]?.images).toEqual({ api: expect.stringMatching(/^build in-[0-9a-f]{12}$/) });
    expect(registry.calls).toContainEqual(expect.stringMatching(/^lookup ghcr\.io\/launchwrighthq\/playground-api:in-[0-9a-f]{12}$/));
  });
});
