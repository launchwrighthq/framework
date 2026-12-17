import { BaseDriver, LaunchwrightError, safeEqual, z } from '@launchwrighthq/kernel';
import { COMPUTE_KIND } from '../../services/computed-env.mts';
import type { DeployService } from '../../services/deployer.mts';
import { contentDigest } from '../../services/node-files.mts';
import { type ProcessResult, type ProcessRunner, spawnProcess } from '../../services/process-runner.mts';
import { fillStepValues, type NodeScope, readOutput } from '../../services/step-values.mts';
import type { RunNode } from '../../services/targets.mts';
import type { DeployTarget, NodeFile, NodeFileWriter } from '../target/contract.mts';
import { type DeployStep, type EarlierStep, type RunContext, STEP_SPEC_VERSION, type StepOutputs, type StepPlan, type StepResult, type TargetScope } from './contract.mts';

export const computeStepConfig = z.strictObject({
  /** A shell line that `sh -c` runs in the project root on the deploying machine. */
  run: z.string().min(1),
  /** The earlier outputs that the command reads on stdin, such as `infra.production.mail_gateways`. */
  reads: z.array(z.string().regex(/^[^{}:\s]+$/, 'must be an output name such as infra.production.mail_gateways')).default([]),
  /** The names of the `outputs` field that later steps read. A plan that waits declares them pending, so a later reader waits too. */
  outputs: z.array(z.string().regex(/^[^{}:\s]+$/, 'must be an output name such as gateways')).default([]),
});

/** The pending name that stands for every output of a waiting step. */
export const PENDING_ALL = '*';

/** The default mode and owner of a computed file. */
export const COMPUTE_FILE_MODE = '0644';
export const COMPUTE_FILE_OWNER = 'root:root';

/** The stdout of the command: one JSON object. */
const computeResult = z.strictObject({
  files: z
    .array(
      z.strictObject({
        target: z.string().min(1),
        node: z.string().min(1).optional(),
        path: z.string().startsWith('/'),
        content: z.string(),
        mode: z.string().optional(),
        owner: z.string().optional(),
      }),
    )
    .default([]),
  env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), z.union([z.string(), z.number(), z.boolean()])).default({}),
  outputs: z
    .record(z.string().min(1), z.unknown())
    .refine((o) => !Object.keys(o).some((k) => k === 'env' || k.startsWith('env.')), 'an output name cannot be env or start with env., which hold the computed keys')
    .default({}),
});

/** The file writer and the nodes of a target in this run. */
export interface ComputeTargetService {
  /**
   * The file writer and the node names of target `name`, or null when its driver writes no node
   * file. `runNodes` holds the same nodes with their index and output entry.
   */
  nodesOf(name: string, scope?: TargetScope): Promise<{ writer: NodeFileWriter; nodes: string[]; runNodes?: RunNode[] } | null>;
}

/** The compute targets over the deploy service: the fixed nodes of a target, or its `nodesFrom` nodes of this run. */
export function deployComputeTargets(deploy: Pick<DeployService, 'target' | 'runNodes'>): ComputeTargetService {
  return {
    async nodesOf(name, scope = {}) {
      const d = (await deploy.target(name, scope)).driver as DeployTarget & Partial<NodeFileWriter>;
      if (typeof d.writeNodeFile !== 'function' || typeof d.fileDigest !== 'function') return null;
      const runNodes = await deploy.runNodes(name, scope);
      return { writer: d as NodeFileWriter, nodes: runNodes.map((n) => n.name), runNodes };
    },
  };
}

/** One file on one node, with its state against the node. */
interface NodeWrite {
  target: string;
  node: string;
  writer: NodeFileWriter;
  file: NodeFile;
  change: boolean;
}

/** What one run of the command gave: the file of each node, the step outputs, and the `outputs` field alone for the run record. */
interface Computed {
  writes: NodeWrite[];
  outputs: StepOutputs;
  given: Record<string, unknown>;
}

type ComputeFile = z.infer<typeof computeResult>['files'][number];

/** The run record of a compute step: the node files, the `outputs` field, and the names of the env keys, never their values. */
function computeRecord(got: Computed): Record<string, unknown> {
  return { files: got.writes.map((w) => `${w.target}/${w.node}:${w.file.path}`), keys: Object.keys(got.outputs.env as Record<string, string>), outputs: got.given };
}

function computeError(message: string, context: Record<string, unknown>): LaunchwrightError {
  return new LaunchwrightError('deploy.step.compute', message, { context });
}

/** The value of one read output, or the `<step>.<output>` it waits for. A step that declared pending outputs answers through `fillStepValues`. */
function readOne(ref: string, earlier: readonly EarlierStep[]): { value: unknown } | { waits: string } {
  const name = ref.split('.')[0];
  if (!earlier.some((s) => s.name === name && (s.pending?.length ?? 0) > 0)) return { value: readOutput(earlier, ref) };
  const filled = fillStepValues(`{steps.${ref}:json}`, { earlier });
  return filled.waits[0] !== undefined ? { waits: filled.waits[0] } : { value: JSON.parse(filled.value) as unknown };
}

/** The last stderr line of a failed command. Stdout holds the computed values, so it never goes into a message. */
function stderrLine(r: ProcessResult): string {
  return r.stderr.trim().split('\n').at(-1) ?? '';
}

/** Parses the stdout of the command. Throws `deploy.step.compute` that names the field paths and no value. */
function parseResult(run: string, stdout: string): z.infer<typeof computeResult> {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    // The JSON.parse message quotes stdout, which holds the computed values, so it stays out of the error.
    throw computeError(`${run} printed no JSON object on stdout`, { run });
  }
  const parsed = computeResult.safeParse(raw);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.map(String).join('.') || '(root)'}: ${i.message}`);
    throw computeError(`${run} printed a bad result: ${problems.join('; ')}`, { run });
  }
  return parsed.data;
}

/**
 * The `compute` step. It runs `run` on the deploying machine in the project root, with the `reads`
 * outputs on stdin as one JSON object. Stdout is one JSON object: `files` for the nodes of the step
 * targets, `env` keys that become the output `env` and reach `[secrets] computed`, and `outputs`.
 * The plan runs the command when every read output is known, and compares each file digest with
 * the node. The apply writes the files that differ, by an atomic rename. A file path and content
 * take the `{node.*}` values of each node. The log names keys and paths, never a value.
 */
export class ComputeStep extends BaseDriver implements DeployStep {
  readonly title = 'Writing computed files';
  private readonly cfg: z.infer<typeof computeStepConfig>;
  private readonly targets: ComputeTargetService;
  private readonly spawn: ProcessRunner;
  private computed: Computed | undefined;

  constructor(settings: Record<string, unknown>, opts: { targets: ComputeTargetService; run?: ProcessRunner }) {
    super(COMPUTE_KIND, STEP_SPEC_VERSION, []);
    this.cfg = computeStepConfig.parse(settings);
    this.targets = opts.targets;
    this.spawn = opts.run ?? spawnProcess;
  }

  requires(): string[] {
    return [];
  }

  /** The value of each read output by its name in `reads`, and the outputs that wait for an apply. */
  private inputs(earlier: readonly EarlierStep[]): { input: Record<string, unknown>; waits: string[] } {
    const input: Record<string, unknown> = {};
    const waits: string[] = [];
    for (const ref of this.cfg.reads) {
      const got = readOne(ref, earlier);
      if ('waits' in got) waits.push(got.waits);
      else input[ref] = got.value;
    }
    return { input, waits };
  }

  /** Runs the command once with `input` on stdin, and gives the parsed result. */
  private async runCommand(ctx: RunContext, input: Record<string, unknown>): Promise<z.infer<typeof computeResult>> {
    const r = await this.spawn({ command: 'sh', args: ['-c', this.cfg.run], cwd: ctx.root, env: ctx.env, stdin: JSON.stringify(input) });
    if (r.code !== 0) throw computeError(`${this.cfg.run} exited ${r.code}: ${stderrLine(r)}`, { run: this.cfg.run, code: r.code });
    return parseResult(this.cfg.run, r.stdout);
  }

  /** The node writes of the result: one per node of each file, with its values filled and the digest of the node. */
  private async writes(ctx: RunContext, files: readonly ComputeFile[]): Promise<NodeWrite[]> {
    const out: NodeWrite[] = [];
    const seen = new Set<string>();
    for (const f of files) {
      const found = await this.fileNodes(ctx, f);
      for (const node of found.nodes) {
        const file = this.nodeFile(ctx, f, node);
        const id = `${f.target}/${node.name}:${file.path}`;
        if (seen.has(id)) throw computeError(`${this.cfg.run} gives ${file.path} twice for ${f.target}/${node.name}`, { target: f.target, node: node.name, path: file.path });
        seen.add(id);
        const digest = await found.writer.fileDigest(node.name, file.path, { sudo: true });
        out.push({ target: f.target, node: node.name, writer: found.writer, file, change: digest === null || !safeEqual(digest, contentDigest(file.content)) });
      }
    }
    return out;
  }

  /** The writer of the target of `f` and the nodes that `f` goes to: its `node`, else every node of the target. Throws `deploy.step.compute`. */
  private async fileNodes(ctx: RunContext, f: ComputeFile): Promise<{ writer: NodeFileWriter; nodes: NodeScope[] }> {
    if (!ctx.targets.includes(f.target)) {
      throw computeError(`${this.cfg.run} gives file ${f.path} for target ${f.target}, which is not a target of this step (targets: ${ctx.targets.join(', ') || 'none'})`, { target: f.target, path: f.path });
    }
    const found = await this.targets.nodesOf(f.target, { earlier: ctx.earlier });
    if (found === null) throw computeError(`target ${f.target} writes no node file, so it cannot take ${f.path}`, { target: f.target, path: f.path });
    if (f.node !== undefined && !found.nodes.includes(f.node)) {
      throw computeError(`${this.cfg.run} gives file ${f.path} for node ${f.node}, which target ${f.target} lacks (nodes: ${found.nodes.join(', ') || 'none'})`, { target: f.target, node: f.node, path: f.path });
    }
    if (found.nodes.length === 0) ctx.log(`${f.target}: no node`);
    const all: NodeScope[] = found.runNodes ?? found.nodes.map((name, i) => ({ name, index: i + 1 }));
    return { writer: found.writer, nodes: f.node === undefined ? all : all.filter((n) => n.name === f.node) };
  }

  /**
   * The file of `f` on one node: `path` and `content` with the `{node.*}` values of that node and the
   * `{steps.*}` values filled. Throws `deploy.step.values` for a bad placeholder, and
   * `deploy.step.compute` for a value that waits for an apply.
   */
  private nodeFile(ctx: RunContext, f: ComputeFile, node: NodeScope): NodeFile {
    const scope = { earlier: ctx.earlier, node };
    const path = fillStepValues(f.path, scope);
    const content = fillStepValues(f.content, scope);
    const waits = [...new Set([...path.waits, ...content.waits])];
    if (waits.length > 0) {
      throw computeError(`${this.cfg.run} gives file ${f.path} for ${f.target}/${node.name} with values that wait for ${waits.join(', ')}`, { target: f.target, node: node.name, waits });
    }
    return { path: path.value, content: content.value, mode: f.mode ?? COMPUTE_FILE_MODE, owner: f.owner ?? COMPUTE_FILE_OWNER };
  }

  /** Runs the command and compares its files with the nodes. When a read output waits for an apply, it gives the waits and runs nothing. */
  private async compute(ctx: RunContext): Promise<Computed | { waits: string[] }> {
    const { input, waits } = this.inputs(ctx.earlier);
    if (waits.length > 0) return { waits };
    const result = await this.runCommand(ctx, input);
    const env = Object.fromEntries(Object.entries(result.env).map(([k, v]) => [k, String(v)]));
    return { writes: await this.writes(ctx, result.files), outputs: { ...result.outputs, env }, given: result.outputs };
  }

  async plan(ctx: RunContext): Promise<StepPlan> {
    const got = await this.compute(ctx);
    if ('waits' in got) {
      for (const w of got.waits) ctx.log(`waits for ${w}`);
      this.computed = undefined;
      return { state: 'planned', summary: `waits for ${got.waits.join(', ')}`, pending: [PENDING_ALL, 'env', ...this.cfg.outputs] };
    }
    this.computed = got;
    for (const w of got.writes) ctx.log(`${w.target}/${w.node}: ${w.change ? 'write' : 'unchanged'} ${w.file.path} (mode ${w.file.mode}, owner ${w.file.owner})`);
    for (const key of Object.keys(got.outputs.env as Record<string, string>)) ctx.log(`env ${key}=***`);
    const changed = got.writes.filter((w) => w.change);
    return {
      state: changed.length > 0 ? 'planned' : 'unchanged',
      summary: changed.length > 0 ? `write ${changed.map((w) => `${w.target}/${w.node}:${w.file.path}`).join(', ')}` : 'every file matches its node',
      outputs: got.outputs,
      record: computeRecord(got),
    };
  }

  async apply(_plan: StepPlan, ctx: RunContext): Promise<StepResult> {
    const got = this.computed ?? (await this.compute(ctx));
    if ('waits' in got) throw computeError(`the reads of ${this.cfg.run} wait for ${got.waits.join(', ')}, and no earlier step of this run applied them`, { waits: got.waits });
    const written: string[] = [];
    for (const w of got.writes.filter((x) => x.change)) {
      await w.writer.writeNodeFile(w.node, w.file);
      ctx.progress(`${w.target}/${w.node}: wrote ${w.file.path}`);
      written.push(`${w.target}/${w.node}:${w.file.path}`);
    }
    this.computed = undefined;
    const summary = written.length > 0 ? `wrote ${written.join(', ')}` : 'every file matches its node';
    return { state: written.length > 0 ? 'changed' : 'unchanged', summary, outputs: got.outputs, record: computeRecord(got) };
  }
}
