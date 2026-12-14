import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { DeployService } from '../../services/deployer.mts';
import { fixedNodes } from '../../services/targets.mts';
import type { DeployTarget } from '../target/contract.mts';
import { type DeployStep, type RunContext, STEP_SPEC_VERSION, type StepPlan, type StepResult } from './contract.mts';

/** A path inside the project: relative, with no `..` segment. */
const projectPath = z.string().min(1).refine((p) => !p.startsWith('/') && !p.split('/').includes('..'), 'must be a path inside the project');

export const hostScriptStepConfig = z.strictObject({
  /** The scripts to run on each node, in order. Each one runs with `bash` in `dir`. */
  scripts: z
    .array(
      z.strictObject({
        /** The script, a path from the project root. The node gets it as `<dir>/<file name>`. */
        path: projectPath,
        /** The arguments of the script. */
        args: z.array(z.string()).default([]),
        /** `true` runs the script with `sudo -n`. */
        sudo: z.boolean().default(false),
      }),
    )
    .min(1),
  /** Files copied beside the scripts and not run, such as a library that a script sources. */
  files: z.array(projectPath).default([]),
  /** The folder on each node. The step makes it. */
  dir: z.string().startsWith('/').default('/var/tmp/lw-host-scripts'),
});

/** One file for a node: its name in the node folder and its content. */
export interface HostScriptFile {
  name: string;
  content: string;
}

/** What one node gets: the files to write, then the scripts to run in order. */
export interface HostScriptRequest {
  dir: string;
  files: HostScriptFile[];
  runs: Array<{ name: string; args: string[]; sudo: boolean }>;
}

/** The node call of a target that runs host scripts. `compose-ssh` has it. It returns the output lines. */
export interface HostScriptRunner {
  runHostScripts(node: string, req: HostScriptRequest): Promise<string[]>;
}

/** The targets that the host-script step reaches. */
export interface HostScriptService {
  /** The runner and the fixed node names of target `name`, or null when its driver runs no host script. */
  nodesOf(name: string): Promise<{ driver: HostScriptRunner; nodes: string[] } | null>;
}

/** The host-script service over the targets of the deploy service. */
export function deployHostScriptService(deploy: Pick<DeployService, 'target' | 'file'>): HostScriptService {
  return {
    async nodesOf(name) {
      const t = await deploy.target(name);
      const d = t.driver as DeployTarget & Partial<HostScriptRunner>;
      if (typeof d.runHostScripts !== 'function') return null;
      return { driver: d as HostScriptRunner, nodes: fixedNodes(await deploy.file(), t.entry).map((n) => n.name) };
    },
  };
}

/**
 * The `host-script` step. For each target of the environment with a host-script runner, and each
 * fixed node, it copies the named files to `dir` and runs the scripts in order over the SSH of the
 * target. The plan lists each script and node and contacts no node. The apply runs once per run.
 * A script that exits non-zero fails the step with `deploy.step.host-script`, and the scripts
 * after it do not run on that node.
 */
export class HostScriptStep extends BaseDriver implements DeployStep {
  private readonly cfg: z.infer<typeof hostScriptStepConfig>;
  private readonly targets: HostScriptService;
  /** True after the scripts ran in this run: a later plan says `unchanged`. */
  private ran = false;

  constructor(settings: Record<string, unknown>, opts: { targets: HostScriptService }) {
    super('host-script', STEP_SPEC_VERSION, []);
    this.cfg = hostScriptStepConfig.parse(settings);
    this.targets = opts.targets;
  }

  requires(): string[] {
    return ['DEPLOY_SSH_KEY', 'DEPLOY_HOST_KEYS'];
  }

  private names(): string[] {
    return this.cfg.scripts.map((s) => `${s.sudo ? 'sudo ' : ''}${s.path}${s.args.length > 0 ? ` ${s.args.join(' ')}` : ''}`);
  }

  async plan(ctx: RunContext): Promise<StepPlan> {
    if (this.ran) return { state: 'unchanged', summary: 'ran in this run' };
    const reached: string[] = [];
    for (const target of ctx.targets) {
      const found = await this.targets.nodesOf(target);
      if (found === null) {
        ctx.log(`${target}: the driver runs no host script`);
        continue;
      }
      for (const node of found.nodes) {
        for (const line of this.names()) ctx.log(`${target}/${node}: run ${line}`);
        reached.push(`${target}/${node}`);
      }
    }
    if (reached.length === 0) return { state: 'unchanged', summary: 'no node runs a host script' };
    return { state: 'planned', summary: `run ${this.cfg.scripts.length} scripts on ${reached.join(', ')}`, record: { nodes: reached, scripts: this.names() } };
  }

  private async request(ctx: RunContext): Promise<HostScriptRequest> {
    const read = async (path: string): Promise<HostScriptFile> => {
      try {
        return { name: basename(path), content: await readFile(join(ctx.root, path), 'utf8') };
      } catch (cause) {
        throw new LaunchwrightError('deploy.step.host-script.read', `cannot read host script file ${path}`, { cause, context: { path } });
      }
    };
    const paths = [...new Set([...this.cfg.files, ...this.cfg.scripts.map((s) => s.path)])];
    const files = await Promise.all(paths.map(read));
    const runs = this.cfg.scripts.map((s) => ({ name: basename(s.path), args: s.args, sudo: s.sudo }));
    return { dir: this.cfg.dir, files, runs };
  }

  async apply(_plan: StepPlan, ctx: RunContext): Promise<StepResult> {
    const req = await this.request(ctx);
    const done: string[] = [];
    for (const target of ctx.targets) {
      const found = await this.targets.nodesOf(target);
      if (found === null) continue;
      for (const node of found.nodes) {
        for (const line of await found.driver.runHostScripts(node, req)) ctx.log(`${target}/${node}: ${line}`);
        done.push(`${target}/${node}`);
      }
    }
    this.ran = true;
    return { state: 'changed', summary: `ran ${this.cfg.scripts.length} scripts on ${done.join(', ')}` };
  }
}
