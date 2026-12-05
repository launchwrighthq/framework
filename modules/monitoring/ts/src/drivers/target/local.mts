import { spawn } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { checkPaths, ENV_FILE, envFileText, scrub } from '../../services/bundle.mts';
import { gitTreeOf, writePrivate, writeTree } from '../../services/files.mts';
import { type ApplyResult, type StackBundle, type StackTarget, TARGET_SPEC_VERSION } from './contract.mts';

export const localTargetConfig = z.strictObject({
  /** The absolute stack folder on this machine, for example `/opt/monitoring`. Never inside a git work tree. */
  dir: z.string().refine(isAbsolute, 'an absolute path such as /opt/monitoring'),
  /** true: run `docker compose up -d` after the files are in place. */
  start: z.boolean().default(true),
  /** The compose command. */
  compose: z.array(z.string().min(1)).min(1).default(['docker', 'compose']),
  /** The budget of one command. Past it the command gets SIGTERM and the apply fails. */
  commandTimeoutMs: z.number().int().positive().default(900_000),
});
export type LocalTargetConfig = z.infer<typeof localTargetConfig>;

/** Runs a command and gives its exit code and output. Tests replace it. */
export type CommandRunner = (cmd: string, args: string[], opts: { cwd: string }) => Promise<{ code: number; stdout: string; stderr: string }>;

/** The budget of one command of the local target: 15 minutes, so `docker compose up` can pull its images. */
export const COMMAND_TIMEOUT_MS = 900_000;

/**
 * A runner that spawns without a shell. A command that runs past `timeoutMs` gets SIGTERM, and
 * the call rejects with `monitoring.target.timeout`.
 */
export function spawnRunnerWithin(timeoutMs: number): CommandRunner {
  return (cmd, args, opts) =>
    new Promise((done, fail) => {
      const child = spawn(cmd, args, { cwd: opts.cwd, stdio: ['ignore', 'pipe', 'pipe'], timeout: timeoutMs });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (b: Buffer) => (stdout += b.toString()));
      child.stderr.on('data', (b: Buffer) => (stderr += b.toString()));
      child.on('error', (e) => fail(new LaunchwrightError('monitoring.target.exec', `Cannot run ${cmd}`, { cause: e, context: { cmd } })));
      child.on('close', (code) => {
        // Only the `timeout` option of spawn kills the child, so a killed child ran past its budget.
        if (child.killed) fail(new LaunchwrightError('monitoring.target.timeout', `${cmd} ran past its ${timeoutMs} ms budget and was stopped`, { context: { cmd, timeoutMs } }));
        else done({ code: code ?? 1, stdout, stderr });
      });
    });
}

/** The default runner, with the budget `COMMAND_TIMEOUT_MS`. */
export const spawnRunner: CommandRunner = spawnRunnerWithin(COMMAND_TIMEOUT_MS);

/**
 * Runs the stack on this machine: the ops box itself, or a box where `lw` runs. It writes the
 * files to `dir`, the env to `dir/.env` at mode 0600, and runs `docker compose up -d`. It refuses
 * a `dir` inside a git work tree, so a secret value never sits next to committed files.
 */
export class LocalStackTarget extends BaseDriver implements StackTarget {
  private readonly cfg: LocalTargetConfig;
  private readonly run: CommandRunner;

  constructor(cfg: Record<string, unknown>, opts: { run?: CommandRunner } = {}) {
    const parsed = localTargetConfig.parse(cfg);
    super('local', TARGET_SPEC_VERSION, parsed.start ? ['start'] : []);
    this.cfg = parsed;
    this.run = opts.run ?? spawnRunnerWithin(parsed.commandTimeoutMs);
  }

  async apply(bundle: StackBundle): Promise<ApplyResult> {
    checkPaths(bundle.files);
    const envText = envFileText(bundle.env);
    const tree = await gitTreeOf(this.cfg.dir);
    if (tree !== null) {
      throw new LaunchwrightError('monitoring.target.git', `The local target folder ${this.cfg.dir} is inside the git work tree ${tree}. Use a folder outside it, such as /opt/${bundle.project}.`, {
        context: { dir: this.cfg.dir, tree },
      });
    }
    const files = await writeTree(this.cfg.dir, bundle.files);
    if (envText !== '') await writePrivate(join(this.cfg.dir, ENV_FILE), envText);
    if (!this.supports('start')) {
      return { target: 'local', location: this.cfg.dir, files, started: false, detail: `${files.length} files written; start the stack with docker compose up -d in ${this.cfg.dir}` };
    }
    const [cmd, ...pre] = this.cfg.compose as [string, ...string[]];
    const args = [...pre, '--project-name', bundle.project, 'up', '-d', '--remove-orphans'];
    const r = await this.run(cmd, args, { cwd: this.cfg.dir });
    if (r.code !== 0) {
      const tail = scrub(r.stderr.trim().split('\n').slice(-5).join('\n'), bundle.env);
      throw new LaunchwrightError('monitoring.target.start', `docker compose up failed with exit code ${r.code} in ${this.cfg.dir}: ${tail}`, { context: { dir: this.cfg.dir, code: r.code } });
    }
    return { target: 'local', location: this.cfg.dir, files, started: true, detail: `${files.length} files written, stack started` };
  }
}
