import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Server } from '../drivers/server/contract.mts';
import type { LoadSignal } from '../services/autoscaler.mts';
import type { RecordSet } from '../services/dns-sync.mts';
import type { TerraformPlan, TerraformRunner } from '../services/terraform.mts';

/**
 * Terraform in memory. plan() reports changes when the vars differ from the applied vars.
 * apply() keeps the planned vars and calls `onApply`. `outputs` is what output() answers.
 */
export class FakeTerraform implements TerraformRunner {
  readonly calls: Array<{ verb: string; dir: string; backend?: Record<string, string>; vars?: Record<string, unknown> }> = [];
  outputs: Record<string, unknown> = {};
  applied: Record<string, unknown> | null = null;
  failApply = false;
  onApply?: (vars: Record<string, unknown>) => void;
  private readonly planned = new Map<string, Record<string, unknown>>();

  async init(dir: string, backend: Record<string, string>): Promise<void> {
    this.calls.push({ verb: 'init', dir, backend });
  }

  async plan(dir: string, vars: Record<string, unknown>, planFile: string): Promise<TerraformPlan> {
    this.calls.push({ verb: 'plan', dir, vars });
    this.planned.set(planFile, vars);
    const changes = JSON.stringify(vars) !== JSON.stringify(this.applied);
    return { changes, summary: changes ? 'Plan: 0 to add, 1 to change, 0 to destroy.' : 'No changes.' };
  }

  async apply(dir: string, planFile: string): Promise<void> {
    this.calls.push({ verb: 'apply', dir });
    if (this.failApply) throw new LaunchwrightError('deploy.terraform.apply', `terraform apply in ${dir} failed (exit 1): Error: creating ECS Service`, { context: { dir } });
    const vars = this.planned.get(planFile);
    if (!vars) throw new LaunchwrightError('deploy.terraform.apply', `no plan file ${planFile}`, { context: { dir } });
    this.applied = vars;
    this.onApply?.(vars);
  }

  async output(dir: string): Promise<Record<string, unknown>> {
    this.calls.push({ verb: 'output', dir });
    return { ...this.outputs };
  }
}

/** A record set in memory. `log` holds each add and remove in order. */
export class FakeRecordSet implements RecordSet {
  readonly records = new Set<string>();
  readonly log: string[] = [];
  constructor(readonly name = 'origin.example.com') {}

  async addresses(): Promise<string[]> {
    return [...this.records];
  }

  async add(address: string): Promise<void> {
    this.records.add(address);
    this.log.push(`add ${address}`);
  }

  async remove(address: string): Promise<void> {
    this.records.delete(address);
    this.log.push(`remove ${address}`);
  }
}

/** A load signal that answers a fixed count per pool. */
export class FixedLoadSignal implements LoadSignal {
  readonly asked: Array<{ pool: string; members: number }> = [];
  constructor(public counts: Record<string, number>) {}

  async desired(pool: string, members: Server[]): Promise<number> {
    this.asked.push({ pool, members: members.length });
    return this.counts[pool] ?? 0;
  }
}
