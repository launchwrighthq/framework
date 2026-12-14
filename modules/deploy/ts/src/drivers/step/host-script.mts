import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import type { DeployService } from '../../services/deployer.mts';
import { MASK, masker } from '../../services/mask.mts';
import { fillStepValues, type NodeScope, type StepValuesScope } from '../../services/step-values.mts';
import type { RunNode } from '../../services/targets.mts';
import type { DeployTarget, NodeFileWriter } from '../target/contract.mts';
import { type DeployStep, type RunContext, STEP_SPEC_VERSION, type StepOutputs, type StepPlan, type StepResult, type TargetScope } from './contract.mts';

/** A path inside the project: relative, with no `..` segment. */
const projectPath = z.string().min(1).refine((p) => !p.startsWith('/') && !p.split('/').includes('..'), 'must be a path inside the project');

/**
 * The target placeholders that a value of `env` may hold. The target driver fills them on each
 * node. The step fills `{steps.<step>.<key>}` and `{node.<path>}` itself (`fillStepValues`).
 */
export const HOST_SCRIPT_PLACEHOLDERS = ['dir', 'release', 'compose', 'env', 'hostEnv'] as const;

const envValue = z.string().refine((v) => [...v.matchAll(/\{([A-Za-z]*)\}/g)].every((m) => (HOST_SCRIPT_PLACEHOLDERS as readonly string[]).includes(m[1] as string)), {
  message: `a placeholder is one of ${HOST_SCRIPT_PLACEHOLDERS.map((p) => `{${p}}`).join(', ')}, {steps.<step>.<key>} or {node.<path>}`,
});

const outputName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_-]*$/, 'an output name is letters, digits, _ and -');

/** A line of script output that gives a value: `lw-output <name>=<value>`. */
const OUTPUT_LINE = /^lw-output ([A-Za-z_][A-Za-z0-9_-]*)=(.*)$/;

export const hostScriptStepConfig = z.strictObject({
  /** The scripts to run on each node, in order. Each one runs with `bash` in `dir`. */
  scripts: z
    .array(
      z.strictObject({
        /** The script, a path from the project root. The node gets it as `<dir>/<file name>`. */
        path: projectPath,
        /** The arguments of the script. An argument may hold `{steps.<step>.<key>}` and `{node.<path>}`. */
        args: z.array(z.string()).default([]),
        /** `true` runs the script with `sudo -n`. */
        sudo: z.boolean().default(false),
        /** An absolute path on the node. The script runs only when that path does not exist there. */
        creates: z.string().startsWith('/').optional(),
      }),
    )
    .min(1),
  /** Files copied beside the scripts and not run, such as a library that a script sources. An entry may be a folder: the step copies every file under it. */
  files: z.array(projectPath).default([]),
  /**
   * A folder of the project that the node folder mirrors. A file lands at its path under `base`
   * (`deploy/host/systemd/a.service` lands at `<dir>/systemd/a.service`), and a script runs from
   * that path. Without `base`, each file lands flat as `<dir>/<file name>`.
   */
  base: projectPath.optional(),
  /**
   * Environment variables of every script, by name. A value may hold `{dir}` (the deploy folder of
   * the target), `{release}` (the id in `current`), `{compose}` (that release's Compose file),
   * `{env}` (that release's `.env`) and `{hostEnv}` (the target's `hostEnv` file). A placeholder of
   * a release is empty on a node with no release yet. `{steps.<step>.<key>}` reads an output of an
   * earlier step of the run, and `{node.name}`, `{node.index}` and `{node.<path>}` a value of the
   * node (`fillStepValues`).
   */
  env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), envValue).default({}),
  /** The folder on each node. The step makes it. */
  dir: z.string().startsWith('/').default('/var/tmp/lw-host-scripts'),
  /**
   * The names that the scripts give with a line `lw-output <name>=<value>`. Each node must print
   * each name. The step gives `<node>.<name>`, and `<name>` as an object of node name to value.
   */
  outputs: z.array(outputName).default([]),
  /** The names of `outputs` whose values the log and the run record mask. */
  secretOutputs: z.array(outputName).default([]),
}).refine((c) => c.secretOutputs.every((n) => c.outputs.includes(n)), { message: 'each name of secretOutputs must be in outputs', path: ['secretOutputs'] });

/** One file for a node: its name in the node folder and its content. */
export interface HostScriptFile {
  name: string;
  content: string;
}

/** What one node gets: the files to write, then the scripts to run in order. */
export interface HostScriptRequest {
  dir: string;
  files: HostScriptFile[];
  /** The scripts. A script with `creates` runs only when that path does not exist on the node. */
  runs: Array<{ name: string; args: string[]; sudo: boolean; creates?: string }>;
  /** The variables of each script, with the placeholders of `HOST_SCRIPT_PLACEHOLDERS` not yet filled. */
  env: Record<string, string>;
}

/** The node call of a target that runs host scripts. `compose-ssh` and `ssh-nodes` have it. It returns the output lines. */
export interface HostScriptRunner {
  runHostScripts(node: string, req: HostScriptRequest): Promise<string[]>;
}

/** The targets that the host-script step reaches. */
export interface HostScriptService {
  /**
   * The runner and the node names of target `name` in this run, or null when its driver runs no
   * host script. `runNodes` holds the same nodes with their index and output entry.
   */
  nodesOf(name: string, scope?: TargetScope): Promise<{ driver: HostScriptRunner; nodes: string[]; runNodes?: RunNode[] } | null>;
}

/** The host-script service over the targets of the deploy service: the fixed nodes of a target, or its `nodesFrom` nodes of this run. */
export function deployHostScriptService(deploy: Pick<DeployService, 'target' | 'runNodes'>): HostScriptService {
  return {
    async nodesOf(name, scope = {}) {
      const t = await deploy.target(name, scope);
      const d = t.driver as DeployTarget & Partial<HostScriptRunner>;
      if (typeof d.runHostScripts !== 'function') return null;
      const runNodes = await deploy.runNodes(name, scope);
      return { driver: d as HostScriptRunner, nodes: runNodes.map((n) => n.name), runNodes };
    },
  };
}

/** The files at `path`: the file itself, or every file under a folder, as project paths in sorted order. */
async function filesUnder(root: string, path: string): Promise<string[]> {
  let info;
  try {
    info = await stat(join(root, path));
  } catch (cause) {
    throw new LaunchwrightError('deploy.step.host-script.read', `cannot read host script file ${path}`, { cause, context: { path } });
  }
  if (!info.isDirectory()) return [path];
  const entries = await readdir(join(root, path), { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile())
    .map((e) => relative(root, join(e.parentPath, e.name)))
    .sort();
}

/** A target of the step in this run: its runner, or null when its driver runs no host script, and its nodes. */
interface ReachedTarget {
  target: string;
  driver: (HostScriptRunner & Partial<Pick<NodeFileWriter, 'pathExists'>>) | null;
  nodes: NodeScope[];
}

/** The env and the args of each script for one node, with the step and node values filled. `waits` names each value that only a later apply gives. */
interface NodeValues {
  env: Record<string, string>;
  args: string[][];
  waits: string[];
}

/** Adds one script output of a node: as `<node>.<name>`, and under `<name>` as an object of node name to value. */
function addOutput(into: StepOutputs, node: string, name: string, value: unknown): void {
  into[`${node}.${name}`] = value;
  into[name] = { ...(into[name] as Record<string, unknown> | undefined), [node]: value };
}

/** The name and value of an `lw-output` line, or null for another line. */
function outputLine(line: string): { name: string; value: string } | null {
  const m = OUTPUT_LINE.exec(line.replace(/\r$/, ''));
  return m === null ? null : { name: m[1] as string, value: m[2] as string };
}

/**
 * The `host-script` step. For each target of the step with a host-script runner, and each node of
 * the run, it copies the named files to `dir` and runs the scripts in order over the SSH of the
 * target. `env` and `args` get the step and node values of each node. The plan lists each script
 * and node, and contacts a node only to check the `creates` path of a script. The apply runs once
 * per run and reads the `lw-output` lines of `outputs`. A script that exits non-zero fails the step
 * with `deploy.step.host-script`, and the scripts after it do not run on that node.
 */
export class HostScriptStep extends BaseDriver implements DeployStep {
  private readonly cfg: z.infer<typeof hostScriptStepConfig>;
  private readonly targets: HostScriptService;
  /** The outputs of the apply in this run, set after the scripts ran: a later plan says `unchanged` and gives them again. */
  private given: StepOutputs | undefined;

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
    if (this.given !== undefined) return { state: 'unchanged', summary: 'ran in this run', outputs: this.given };
    for (const name of this.waits(ctx)) ctx.log(`waits for ${name}`);
    const reached: string[] = [];
    const nodes: string[] = [];
    let runs = 0;
    for (const t of await this.reach(ctx)) {
      if (t.driver === null) {
        ctx.log(`${t.target}: the driver runs no host script`);
        continue;
      }
      if (t.nodes.length === 0) ctx.log(`${t.target}: no node`);
      for (const node of t.nodes) {
        this.nodeValues(ctx, node);
        runs += await this.planNode(ctx, t.target, t.driver, node.name);
        reached.push(`${t.target}/${node.name}`);
        nodes.push(node.name);
      }
    }
    if (reached.length === 0) return { state: 'unchanged', summary: 'no node runs a host script' };
    if (runs === 0 && this.cfg.outputs.length === 0) return { state: 'unchanged', summary: `every script skips on ${reached.join(', ')}: its creates path exists` };
    const pending = this.cfg.outputs.length === 0 ? {} : { pending: [...this.cfg.outputs, ...nodes.flatMap((n) => this.cfg.outputs.map((o) => `${n}.${o}`))] };
    return { state: 'planned', summary: `run ${this.cfg.scripts.length} scripts on ${reached.join(', ')}`, record: { nodes: reached, scripts: this.names() }, ...pending };
  }

  /** Logs the scripts of one node, each as `run` or as `skip` when its `creates` path exists there. Returns the number that run. */
  private async planNode(ctx: RunContext, target: string, driver: NonNullable<ReachedTarget['driver']>, node: string): Promise<number> {
    const names = this.names();
    let runs = 0;
    for (const [i, s] of this.cfg.scripts.entries()) {
      if (s.creates !== undefined && typeof driver.pathExists === 'function' && (await driver.pathExists(node, s.creates, { sudo: s.sudo }))) {
        ctx.log(`${target}/${node}: skip ${names[i]}, ${s.creates} exists`);
        continue;
      }
      ctx.log(`${target}/${node}: run ${names[i]}`);
      runs++;
    }
    return runs;
  }

  /** The targets of the step in this run with their nodes, each node with its index and output entry. */
  private async reach(ctx: RunContext): Promise<ReachedTarget[]> {
    const out: ReachedTarget[] = [];
    for (const target of ctx.targets) {
      const found = await this.targets.nodesOf(target, { earlier: ctx.earlier });
      if (found === null) {
        out.push({ target, driver: null, nodes: [] });
        continue;
      }
      const nodes = found.runNodes?.map((n) => ({ name: n.name, index: n.index, ...(n.entry ? { entry: n.entry } : {}) })) ?? found.nodes.map((name, i) => ({ name, index: i + 1 }));
      out.push({ target, driver: found.driver, nodes });
    }
    return out;
  }

  /** The step values that `env` and `args` wait for, without a node. Throws `deploy.step.values` for a missing step or key. */
  private waits(ctx: RunContext): string[] {
    const texts = [...Object.values(this.cfg.env), ...this.cfg.scripts.flatMap((s) => s.args)];
    return [...new Set(texts.flatMap((t) => fillStepValues(t, { earlier: ctx.earlier }).waits))];
  }

  /** The env and args of one node. Throws `deploy.step.values`, for example for `{node.<path>}` on a fixed node. */
  private nodeValues(ctx: RunContext, node: NodeScope): NodeValues {
    const scope: StepValuesScope = { earlier: ctx.earlier, node };
    const waits = new Set<string>();
    const fill = (text: string): string => {
      const filled = fillStepValues(text, scope);
      for (const w of filled.waits) waits.add(w);
      return filled.value;
    };
    const env = Object.fromEntries(Object.entries(this.cfg.env).map(([k, v]) => [k, fill(v)]));
    return { env, args: this.cfg.scripts.map((s) => s.args.map(fill)), waits: [...waits] };
  }

  /** The files and scripts of every node. `env` is empty and the args are as set: `nodeRequest` fills them. */
  private async request(ctx: RunContext): Promise<HostScriptRequest> {
    const read = async (path: string): Promise<HostScriptFile> => {
      try {
        return { name: this.nameOf(path), content: await readFile(join(ctx.root, path), 'utf8') };
      } catch (cause) {
        if (cause instanceof LaunchwrightError) throw cause;
        throw new LaunchwrightError('deploy.step.host-script.read', `cannot read host script file ${path}`, { cause, context: { path } });
      }
    };
    const listed = await Promise.all(this.cfg.files.map((f) => filesUnder(ctx.root, f)));
    const paths = [...new Set([...listed.flat(), ...this.cfg.scripts.map((s) => s.path)])];
    const files = await Promise.all(paths.map(read));
    const clash = files.map((f) => f.name).find((n, i, all) => all.indexOf(n) !== i);
    if (clash !== undefined) throw new LaunchwrightError('deploy.step.host-script.name', `two host script files land as ${clash} in ${this.cfg.dir}: set base, or rename one`, { context: { name: clash } });
    const runs = this.cfg.scripts.map((s) => ({ name: this.nameOf(s.path), args: s.args, sudo: s.sudo, ...(s.creates !== undefined ? { creates: s.creates } : {}) }));
    return { dir: this.cfg.dir, files, runs, env: {} };
  }

  /** The request of one node: `env` and `args` with its values. Throws `deploy.step.values` for a value that still waits. */
  private nodeRequest(ctx: RunContext, base: HostScriptRequest, node: NodeScope): HostScriptRequest {
    const v = this.nodeValues(ctx, node);
    if (v.waits.length > 0) {
      throw new LaunchwrightError('deploy.step.values', `the env and args of the host scripts wait for ${v.waits.join(', ')}, and no earlier step of this run applied it`, { context: { waits: v.waits } });
    }
    return { ...base, env: v.env, runs: base.runs.map((r, i) => ({ ...r, args: v.args[i] ?? [] })) };
  }

  /** The name of a project path on the node: its file name, or its path under `base`. */
  private nameOf(path: string): string {
    const base = this.cfg.base;
    if (base === undefined) return basename(path);
    const rel = relative(base, path);
    if (rel.startsWith('..') || rel === '') throw new LaunchwrightError('deploy.step.host-script.base', `${path} is not under base ${base}`, { context: { path, base } });
    return rel;
  }

  async apply(_plan: StepPlan, ctx: RunContext): Promise<StepResult> {
    const base = await this.request(ctx);
    const done: string[] = [];
    const given: StepOutputs = {};
    const shown: StepOutputs = {};
    for (const t of await this.reach(ctx)) {
      if (t.driver === null) continue;
      for (const node of t.nodes) {
        const where = `${t.target}/${node.name}`;
        const lines = await t.driver.runHostScripts(node.name, this.nodeRequest(ctx, base, node));
        for (const [name, value] of this.nodeOutputs(ctx, where, lines)) {
          addOutput(given, node.name, name, value);
          addOutput(shown, node.name, name, this.cfg.secretOutputs.includes(name) ? MASK : value);
        }
        done.push(where);
      }
    }
    this.given = given;
    const summary = `ran ${this.cfg.scripts.length} scripts on ${done.join(', ')}`;
    return this.cfg.outputs.length === 0 ? { state: 'changed', summary } : { state: 'changed', summary, outputs: given, record: { outputs: shown } };
  }

  /**
   * Logs the output lines of one node, with the values of `secretOutputs` masked, and returns the
   * values of its `lw-output` lines that `outputs` lists; the last line of a name wins. Throws
   * `deploy.step.host-script.output` when a listed name has no line.
   */
  private nodeOutputs(ctx: RunContext, where: string, lines: readonly string[]): Map<string, string> {
    const values = new Map<string, string>();
    for (const line of lines) {
      const out = outputLine(line);
      if (out !== null && this.cfg.outputs.includes(out.name)) values.set(out.name, out.value);
    }
    const secret = (name: string): boolean => this.cfg.secretOutputs.includes(name);
    const mask = masker([...values].filter(([n]) => secret(n)).map(([, v]) => v));
    for (const line of lines) {
      const out = outputLine(line);
      ctx.log(`${where}: ${out !== null && secret(out.name) ? `lw-output ${out.name}=${MASK}` : mask(line)}`);
    }
    const missing = this.cfg.outputs.filter((n) => !values.has(n));
    if (missing.length > 0) {
      throw new LaunchwrightError('deploy.step.host-script.output', `${where}: the scripts printed no line lw-output <name>=<value> for ${missing.join(', ')}`, { context: { node: where, outputs: missing } });
    }
    return values;
  }
}
