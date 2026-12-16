import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { lastLines } from './ssh.mts';
import { isNoState } from './state-file.mts';

/** The result of `terraform plan`. `summary` is the `Plan: ...` line or `No changes.`. */
export interface TerraformPlan {
  changes: boolean;
  summary: string;
}

/** The options of `terraform init` besides the partial backend. */
export interface TerraformInitOptions {
  /** A backend config file of mode 0600 with the secret backend settings: `-backend-config=<file>`. */
  secretFile?: string;
  /**
   * `true`: the backend is a `cloud` block, which refuses `-reconfigure`. `false`: a `backend`
   * block of a state driver, which inits with `-reconfigure` even with no value. Absent: the
   * rule of the partial backend alone.
   */
  cloud?: boolean;
}

/**
 * The Terraform calls of the `aws` target and the `infra` step. Tests pass a fake. The real one
 * runs the CLI. Every call throws LaunchwrightError `deploy.terraform.<verb>` on a failure.
 */
export interface TerraformRunner {
  /** `terraform init` with a partial backend: each entry becomes `-backend-config=key=value`. */
  init(dir: string, backend: Record<string, string>, opts?: TerraformInitOptions): Promise<void>;
  /** `terraform plan -out=<planFile>`. `vars` reach Terraform through a var file, never argv. */
  plan(dir: string, vars: Record<string, unknown>, planFile: string): Promise<TerraformPlan>;
  /** `terraform apply <planFile>`. */
  apply(dir: string, planFile: string): Promise<void>;
  /** `terraform output -json`, as name to value. */
  output(dir: string): Promise<Record<string, unknown>>;
  /** `terraform state pull`: the state of the primary store, or null when it holds none. The bytes stay in memory. */
  statePull(dir: string): Promise<Uint8Array | null>;
  /** `terraform state push -` with `state` on stdin, so the state reaches no file. `-force` when `opts.force`. */
  statePush(dir: string, state: Uint8Array, opts?: { force?: boolean }): Promise<void>;
  /** The `terraform_version` of `terraform version -json`, such as `1.11.0`. */
  version(): Promise<string>;
}

/** The state file names that mean a root keeps local state. */
export const LOCAL_STATE_FILES = ['terraform.tfstate', 'terraform.tfstate.backup'];

/**
 * Throws `deploy.aws.local-state` when a Terraform root holds a local state file. State lives in the
 * remote backend. A local file is a leftover that holds secrets and that no other operator sees.
 */
export function refuseLocalState(dir: string): void {
  const found = LOCAL_STATE_FILES.filter((f) => existsSync(join(dir, f)));
  if (found.length > 0) {
    throw new LaunchwrightError(
      'deploy.aws.local-state',
      `${dir} holds ${found.join(' and ')}. State lives in the S3 backend: move it there with \`terraform init -migrate-state\`, then delete the local file.`,
      { context: { dir, files: found } },
    );
  }
}

export type ExecFileLike = (
  file: string,
  args: string[],
  opts: { env?: NodeJS.ProcessEnv; maxBuffer: number; timeout: number; input?: Uint8Array },
) => Promise<{ code: number; stdout: string; stderr: string }>;

/**
 * The budget of one Terraform call: 60 minutes, so a stuck provider cannot hold a deploy forever.
 * Key `terraformTimeoutMs` of the `aws` target driver and of the `infra` step has the same default.
 */
export const TERRAFORM_TIMEOUT_MS = 3_600_000;

/** `input` goes to the stdin of the child, which then closes. Without `input`, stdin stays open and unused. */
const realExec: ExecFileLike = (file, args, { input, ...opts }) =>
  new Promise((resolve, reject) => {
    let stdinError: Error | undefined;
    const child = execFile(file, args, { ...opts, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (err?.killed === true) {
        reject(new LaunchwrightError('deploy.terraform.timeout', `${file} ${args.find((a) => !a.startsWith('-')) ?? ''} ran past its ${opts.timeout} ms budget and was killed`, { cause: err, context: { binary: file, timeoutMs: opts.timeout } }));
        return;
      }
      if (err && typeof (err as NodeJS.ErrnoException).code === 'string') {
        reject(new LaunchwrightError('deploy.terraform.binary', `cannot run ${file}: ${err.message}`, { cause: err, context: { binary: file } }));
        return;
      }
      if (!err && stdinError !== undefined) {
        reject(new LaunchwrightError('deploy.terraform.stdin', `${file} exited before it read its input`, { cause: stdinError, context: { binary: file } }));
        return;
      }
      resolve({ code: err ? ((err as { code?: number }).code ?? 1) : 0, stdout, stderr });
    });
    if (input === undefined) return;
    // A child that exits before it reads gives EPIPE here. The exit callback above reports it.
    child.stdin?.on('error', (e) => {
      stdinError = e;
    });
    child.stdin?.end(input);
  });

/** The `terraform` CLI. `env` adds variables to the child process, for example AWS keys. */
export class CliTerraformRunner implements TerraformRunner {
  private readonly binary: string;
  private readonly env: Record<string, string>;
  private readonly exec: ExecFileLike;
  private readonly timeoutMs: number;

  /** `timeoutMs` is the budget of each call. Default: `TERRAFORM_TIMEOUT_MS`. */
  constructor(opts: { binary?: string; env?: Record<string, string>; exec?: ExecFileLike; timeoutMs?: number } = {}) {
    this.binary = opts.binary ?? 'terraform';
    this.env = opts.env ?? {};
    this.exec = opts.exec ?? realExec;
    this.timeoutMs = opts.timeoutMs ?? TERRAFORM_TIMEOUT_MS;
  }

  /** One CLI call. `verb` names the error code `deploy.terraform.<verb>`. stdout and `input` never reach an error. */
  private async call(verb: string, dir: string | undefined, args: string[], ok: number[] = [0], input?: Uint8Array): Promise<{ code: number; stdout: string }> {
    const r = await this.exec(this.binary, [...(dir === undefined ? [] : [`-chdir=${dir}`]), ...args], {
      env: { ...process.env, TF_IN_AUTOMATION: '1', ...this.env },
      maxBuffer: 64 * 1024 * 1024,
      timeout: this.timeoutMs,
      ...(input === undefined ? {} : { input }),
    });
    if (!ok.includes(r.code)) {
      const where = dir === undefined ? '' : ` in ${dir}`;
      throw new LaunchwrightError(`deploy.terraform.${verb}`, `terraform ${verb.replace('-', ' ')}${where} failed (exit ${r.code}): ${lastLines(r.stderr)}`, {
        context: { ...(dir === undefined ? {} : { dir }), verb, code: r.code },
      });
    }
    return r;
  }

  private run(verb: string, dir: string, args: string[], ok: number[] = [0]): Promise<{ code: number; stdout: string }> {
    // `terraform output` refuses -input; it never prompts.
    const input = verb === 'output' ? [] : ['-input=false'];
    return this.call(verb, dir, [verb, ...input, '-no-color', ...args], ok);
  }

  /**
   * `-reconfigure` with a partial backend or with the `backend` block of a state driver: terraform
   * refuses it for a root with a `cloud` block.
   */
  async init(dir: string, backend: Record<string, string>, opts: TerraformInitOptions = {}): Promise<void> {
    const config = Object.entries(backend).map(([k, v]) => `-backend-config=${k}=${v}`);
    if (opts.secretFile !== undefined) config.push(`-backend-config=${opts.secretFile}`);
    const reconfigure = opts.cloud !== true && (config.length > 0 || opts.cloud === false);
    await this.run('init', dir, reconfigure ? ['-reconfigure', ...config] : config);
  }

  async plan(dir: string, vars: Record<string, unknown>, planFile: string): Promise<TerraformPlan> {
    const tmp = await mkdtemp(join(tmpdir(), 'lw-tfvars-'));
    const varFile = join(tmp, 'vars.tfvars.json');
    try {
      await writeFile(varFile, JSON.stringify(vars), { mode: 0o600 });
      await chmod(varFile, 0o600);
      const r = await this.run('plan', dir, ['-detailed-exitcode', `-out=${planFile}`, `-var-file=${varFile}`], [0, 2]);
      const summary = r.stdout.split('\n').map((l) => l.trim()).filter((l) => /^Plan: |^No changes\./.test(l)).at(-1) ?? (r.code === 2 ? 'changes' : 'No changes.');
      return { changes: r.code === 2, summary };
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }

  async apply(dir: string, planFile: string): Promise<void> {
    await this.run('apply', dir, [planFile]);
  }

  async output(dir: string): Promise<Record<string, unknown>> {
    const r = await this.run('output', dir, ['-json']);
    let parsed: Record<string, { value?: unknown }>;
    try {
      parsed = JSON.parse(r.stdout || '{}') as Record<string, { value?: unknown }>;
    } catch (cause) {
      throw new LaunchwrightError('deploy.terraform.output', `terraform output in ${dir} is not JSON`, { cause, context: { dir } });
    }
    return Object.fromEntries(Object.entries(parsed).map(([k, v]) => [k, v?.value]));
  }

  /** `state pull` and `state push` take neither `-input` nor `-no-color`. */
  async statePull(dir: string): Promise<Uint8Array | null> {
    const r = await this.call('state-pull', dir, ['state', 'pull']);
    return isNoState(r.stdout) ? null : new TextEncoder().encode(r.stdout);
  }

  async statePush(dir: string, state: Uint8Array, opts: { force?: boolean } = {}): Promise<void> {
    await this.call('state-push', dir, ['state', 'push', ...(opts.force === true ? ['-force'] : []), '-'], [0], state);
  }

  async version(): Promise<string> {
    const r = await this.call('version', undefined, ['version', '-json']);
    let parsed: { terraform_version?: unknown };
    try {
      parsed = JSON.parse(r.stdout) as { terraform_version?: unknown };
    } catch (cause) {
      throw new LaunchwrightError('deploy.terraform.version', 'terraform version -json gave no JSON', { cause });
    }
    if (typeof parsed.terraform_version !== 'string') {
      throw new LaunchwrightError('deploy.terraform.version', 'terraform version -json has no terraform_version');
    }
    return parsed.terraform_version;
  }
}
