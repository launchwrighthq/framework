import { BaseDriver, createContainer } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { type DeployStep, deployConfig, KEEP_RUNS, RUN_FLUSH_MS, RUN_HEARTBEAT_MS, RUN_LOST_MS, RUN_PROGRESS_MS, DeployStepManager, FakeRunStore, FakeStep, GitRunStore, LocalRunStore, RunStoreManager, S3RunStore, s3RunStoreConfig, STEP_SPEC_VERSION, type StepPlan, type StepResult } from '../../../src/index.mts';
import { fakeGit } from '../../support/fake-git.mts';

/** A project step kind, as a provider would add it. */
class VmStep extends BaseDriver implements DeployStep {
  constructor(readonly settings: Record<string, unknown>) {
    super('vm', STEP_SPEC_VERSION, []);
  }
  requires(): string[] {
    return ['VM_API_TOKEN'];
  }
  async plan(): Promise<StepPlan> {
    return { state: 'unchanged' };
  }
  async apply(): Promise<StepResult> {
    return { state: 'unchanged' };
  }
}

function steps(): DeployStepManager {
  return new DeployStepManager({ default: 'fake', drivers: {} }, createContainer());
}

describe('DeployStepManager', () => {
  it('builds a project step kind that extend adds, with the settings of the entry', () => {
    const m = steps().extend('vm', (cfg) => new VmStep(cfg));
    const step = m.forStep('production', 'vms', 'vm', { template: 9000, driver: 'qemu' });
    expect([step instanceof VmStep, (step as VmStep).settings]).toEqual([true, { template: 9000, driver: 'qemu' }]);
  });

  it('knows the eleven built-in step kinds and the fake kind', () => {
    expect(steps().kinds()).toEqual(['command', 'compute', 'fake', 'host-env', 'host-script', 'images', 'infra', 'migrate', 'network', 'prepare', 'release', 'verify']);
  });

  it('builds a new step for each call', () => {
    const m = steps();
    expect(m.forStep('production', 'a', 'fake', {})).not.toBe(m.forStep('production', 'a', 'fake', {}));
  });

  it('refuses an unknown kind and lists the known kinds', () => {
    expect(() => steps().forStep('production', 'vms', 'vm', {})).toThrow(
      'environment production step vms names kind vm, which is not known (known: command, compute, fake, host-env, host-script, images, infra, migrate, network, prepare, release, verify). A provider adds a kind with DeployStepManager.extend.',
    );
  });

  it('names the environment, the step and the setting of a bad config', () => {
    expect(() => steps().forStep('staging', 'seed', 'fake', { fail: 'never' })).toThrow(expect.objectContaining({ code: 'deploy.step.config', context: expect.objectContaining({ environment: 'staging', step: 'seed', key: 'fail' }) }));
  });

  it('builds the fake step from its settings', () => {
    expect(steps().forStep('production', 'images', 'fake', { requires: ['GHCR_TOKEN'] }).requires()).toEqual(['GHCR_TOKEN']);
    expect(new FakeStep().requires()).toEqual([]);
  });
});

describe('RunStoreManager', () => {
  const stores = (runStore: Record<string, unknown>): RunStoreManager => new RunStoreManager(deployConfig.parse({ runStore }).runStore, createContainer(), { git: fakeGit(), root: '/srv/project' });

  it('gives the git store when the project sets no run store', () => {
    const store = stores({}).driver();
    expect([store instanceof GitRunStore, store.supports('shared')]).toEqual([true, true]);
  });

  it('gives the store that deploy.runStore.default names', () => {
    expect([stores({ default: 'local', drivers: { local: { dir: 'var/runs' } } }).driver() instanceof LocalRunStore, stores({ default: 'fake' }).driver() instanceof FakeRunStore]).toEqual([true, true]);
  });

  it('gives the s3 store from the keys of deploy.runStore.drivers.s3', () => {
    expect(stores({ default: 's3', drivers: { s3: { bucket: 'acme-deploy-runs', prefix: 'runs' } } }).driver()).toBeInstanceOf(S3RunStore);
  });

  it('refuses the s3 store with deploy.run.store when the config has no bucket', () => {
    expect(() => stores({ default: 's3' }).driver()).toThrow(expect.objectContaining({ code: 'deploy.run.store', context: { store: 's3', key: 'deploy.runStore.drivers.s3.bucket' } }));
  });

  it('refuses an unknown key of a store in the config section', () => {
    expect(deployConfig.safeParse({ runStore: { drivers: { git: { remote: 'origin', branch: 'main' } } } }).success).toBe(false);
  });

  it('gives the run store defaults of the config section', () => {
    expect(deployConfig.parse({}).runStore).toEqual({ default: 'git', heartbeatMs: RUN_HEARTBEAT_MS, flushMs: RUN_FLUSH_MS, progressMs: RUN_PROGRESS_MS, lostMs: RUN_LOST_MS, keepRuns: KEEP_RUNS, drivers: { git: { remote: 'origin' }, s3: s3RunStoreConfig.parse({}), local: { dir: '' } } });
  });
});
