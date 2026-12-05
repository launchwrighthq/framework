import { BaseDriver, createContainer, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { describe } from 'vitest';
import { type DeployStep, DeployStepManager, FakeStep, type RunContext, STEP_SPEC_VERSION, type StepPlan, type StepResult } from '../../src/index.mts';
import { runDeployStepContract } from '../../src/testing/deploy-step-contract.mts';
import { imagesWorld, verifyWorld } from '../support/image-worlds.mts';
import { BUILT_IN_STEP_WORLDS, type StepWorld } from '../support/step-worlds.mts';

/** A project step kind with its own world: it makes the VMs of its template that a fake hypervisor lacks. */
class VmStep extends BaseDriver implements DeployStep {
  private readonly cfg: { template: number; count: number };
  readonly hypervisor = new Set<string>();

  constructor(settings: Record<string, unknown>) {
    super('vm', STEP_SPEC_VERSION, []);
    this.cfg = z.object({ template: z.number().int(), count: z.number().int().min(1).default(2) }).parse(settings);
  }

  requires(): string[] {
    return ['VM_API_TOKEN'];
  }

  private missing(): string[] {
    return Array.from({ length: this.cfg.count }, (_, i) => `vm-${this.cfg.template}-${i + 1}`).filter((n) => !this.hypervisor.has(n));
  }

  async plan(ctx: RunContext): Promise<StepPlan> {
    const missing = this.missing();
    ctx.log(`template ${this.cfg.template}: ${missing.length} to create`);
    return missing.length === 0 ? { state: 'unchanged', summary: 'every vm runs' } : { state: 'planned', summary: `create ${missing.join(', ')}`, outputs: { create: missing } };
  }

  async apply(_plan: StepPlan, ctx: RunContext): Promise<StepResult> {
    if ((ctx.env.VM_API_TOKEN ?? '') === '') throw new LaunchwrightError('deploy.step.vm', 'VM_API_TOKEN is empty');
    const made = this.missing();
    for (const n of made) this.hypervisor.add(n);
    return { state: 'changed', summary: `created ${made.join(', ')}`, outputs: { vms: [...this.hypervisor] } };
  }
}

describe('fake step', () => {
  runDeployStepContract(() => new FakeStep({ requires: ['DEPLOY_TOKEN'], print: ['planning the fake step'] }));
});

describe('project step registered with DeployStepManager.extend', () => {
  const steps = new DeployStepManager({ default: 'fake', drivers: {} }, createContainer()).extend('vm', (cfg) => new VmStep(cfg));
  runDeployStepContract(() => steps.forStep('production', 'vms', 'vm', { template: 9000 }));
});

for (const [kind, make] of Object.entries({ ...BUILT_IN_STEP_WORLDS, images: imagesWorld, verify: verifyWorld })) {
  describe(`built-in step ${kind}`, () => {
    let world: StepWorld | undefined;
    runDeployStepContract(
      async () => {
        world = await make();
        return world.step;
      },
      { context: (step) => (world as StepWorld).context(step) },
    );
  });
}
