import { existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Server } from '../drivers/server/contract.mts';
import type { LoadSignal } from '../services/autoscaler.mts';
import type { RecordSet } from '../services/dns-sync.mts';
import type { TerraformInitOptions, TerraformPlan, TerraformRunner } from '../services/terraform.mts';

/** One call of FakeTerraform. */
export interface FakeTerraformCall {
  verb: string;
  dir: string;
  backend?: Record<string, string>;
  vars?: Record<string, unknown>;
  planFile?: string;
  /** init: the secret backend config file, and its mode at the time of the call. */
  secretFile?: string;
  secretMode?: number;
  cloud?: boolean;
  /** state push: the force switch. */
  force?: boolean;
}

/**
 * Terraform in memory. plan() writes the vars as JSON to the plan file, as Terraform writes the
 * input values into its plan, and reports changes when they differ from the applied vars. apply()
 * reads the vars back from the plan file it gets and calls `onApply`. `outputs` is what output()
 * answers. `calls` records the plan file path of each plan and apply.
 *
 * `state` is the state of the primary store: statePull() gives it and statePush() replaces it.
 * apply() replaces it with `nextState` when that is set. version() gives `terraformVersion`.
 *
 * With `cacheBackend`, init() writes the backend settings and the lines of the secret file to
 * `<dir>/.terraform/terraform.tfstate`, as Terraform does, and each other call on a folder without
 * that file throws `Backend initialization required`, as Terraform does. `failPlan` makes plan() throw.
 */
export class FakeTerraform implements TerraformRunner {
  readonly calls: FakeTerraformCall[] = [];
  outputs: Record<string, unknown> = {};
  applied: Record<string, unknown> | null = null;
  failApply = false;
  onApply?: (vars: Record<string, unknown>) => void;
  state: Uint8Array | null = null;
  nextState: Uint8Array | null = null;
  terraformVersion = '1.11.0';
  cacheBackend = false;
  failPlan = false;

  async init(dir: string, backend: Record<string, string>, opts: TerraformInitOptions = {}): Promise<void> {
    const call: FakeTerraformCall = { verb: 'init', dir, backend };
    if (opts.secretFile !== undefined) Object.assign(call, { secretFile: opts.secretFile, secretMode: (await stat(opts.secretFile)).mode & 0o777 });
    if (opts.cloud !== undefined) call.cloud = opts.cloud;
    this.calls.push(call);
    if (!this.cacheBackend) return;
    const secret = opts.secretFile === undefined ? '' : await readFile(opts.secretFile, 'utf8');
    await mkdir(join(dir, '.terraform'), { recursive: true });
    await writeFile(join(dir, '.terraform', 'terraform.tfstate'), JSON.stringify({ backend, secret }));
  }

  async plan(dir: string, vars: Record<string, unknown>, planFile: string): Promise<TerraformPlan> {
    this.calls.push({ verb: 'plan', dir, vars, planFile });
    this.needBackend('plan', dir);
    if (this.failPlan) throw new LaunchwrightError('deploy.terraform.plan', `terraform plan in ${dir} failed (exit 1)`, { context: { dir } });
    await writeFile(planFile, JSON.stringify(vars));
    const changes = JSON.stringify(vars) !== JSON.stringify(this.applied);
    return { changes, summary: changes ? 'Plan: 0 to add, 1 to change, 0 to destroy.' : 'No changes.' };
  }

  async apply(dir: string, planFile: string): Promise<void> {
    this.calls.push({ verb: 'apply', dir, planFile });
    this.needBackend('apply', dir);
    if (this.failApply) throw new LaunchwrightError('deploy.terraform.apply', `terraform apply in ${dir} failed (exit 1): Error: creating ECS Service`, { context: { dir } });
    const text = await readFile(planFile, 'utf8').catch((cause: unknown) => {
      throw new LaunchwrightError('deploy.terraform.apply', `no plan file ${planFile}`, { cause, context: { dir } });
    });
    const vars = JSON.parse(text) as Record<string, unknown>;
    this.applied = vars;
    if (this.nextState !== null) this.state = this.nextState;
    this.onApply?.(vars);
  }

  async output(dir: string): Promise<Record<string, unknown>> {
    this.calls.push({ verb: 'output', dir });
    this.needBackend('output', dir);
    return { ...this.outputs };
  }

  async statePull(dir: string): Promise<Uint8Array | null> {
    this.calls.push({ verb: 'state-pull', dir });
    this.needBackend('state-pull', dir);
    return this.state === null ? null : new Uint8Array(this.state);
  }

  async statePush(dir: string, state: Uint8Array, opts: { force?: boolean } = {}): Promise<void> {
    this.calls.push({ verb: 'state-push', dir, force: opts.force === true });
    this.needBackend('state-push', dir);
    this.state = new Uint8Array(state);
  }

  /** With `cacheBackend`: throws as Terraform does on a folder whose backend cache is gone. */
  private needBackend(verb: string, dir: string): void {
    if (!this.cacheBackend || existsSync(join(dir, '.terraform', 'terraform.tfstate'))) return;
    throw new LaunchwrightError(`deploy.terraform.${verb}`, `terraform ${verb.replace('-', ' ')} in ${dir} failed (exit 1): Error: Backend initialization required, please run "terraform init"`, {
      context: { dir, verb, code: 1 },
    });
  }

  async version(): Promise<string> {
    this.calls.push({ verb: 'version', dir: '' });
    return this.terraformVersion;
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
