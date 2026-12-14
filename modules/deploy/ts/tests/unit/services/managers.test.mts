import { BaseDriver, createContainer } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { type DeployStep, DeployStepManager, FakeStep, STEP_SPEC_VERSION, type StepPlan, type StepResult } from '../../../src/index.mts';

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
