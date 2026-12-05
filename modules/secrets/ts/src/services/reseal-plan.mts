// `lw secrets reseal --plan`: the Python reseal of a project plan. It
// runs the console script `lw-secrets-reseal` in the folder of a Python app, with the env slice
// of that app and a private config file that holds the sections `secrets.sealed` and `db`.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { keyBytes } from './sealed-keys.mts';

/** The built-in plan that seals every value again with the key of `secrets.sealed.current`. */
export const ROTATE_PLAN = 'launchwright.secrets:ROTATE';
/** The console script of `launchwright-secrets` that runs a plan. */
export const RESEAL_SCRIPT = 'lw-secrets-reseal';

const PLAN_REF = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*:[A-Za-z_][A-Za-z0-9_]*$/;
const APP_NAME = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)?$/;

/** Runs `cmd args` in `cwd` with `env` and the terminal attached. Resolves with the exit code. */
export type PlanSpawner = (cmd: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv }) => Promise<number>;

export interface PlanRun {
  /** The project root: the folder of `contracts/apps.json`. */
  root: string;
  app: string;
  /** `<python module>:<attribute>`, for example `app.sealed:RESEAL_PLAN`. */
  plan: string;
  /** The project plan whose columns `ROTATE_PLAN` seals again. */
  columns?: string | undefined;
  dryRun: boolean;
  /** Sync the venv of the app first (`uv run` without `--no-sync`). Default: no sync. */
  sync?: boolean | undefined;
  /** The rows of each fetch (`--batch-size`). A `ResealTable.batch_size` wins. Default: 1000 in Python. */
  batchSize?: number | undefined;
  /** The env file of the run, such as `.env.local`. Python names it in a config error. */
  envFile?: string | undefined;
}

export interface PlanDeps {
  /** The project config sections. The run passes `secrets.sealed` and `db` to Python. */
  config: Record<string, unknown>;
  /** The env of the Python process: the env slice of the app. */
  env: NodeJS.ProcessEnv;
  spawn?: PlanSpawner;
}

/** True for a plan reference `<python module>:<attribute>`. */
export function isPlanRef(text: string): boolean {
  return PLAN_REF.test(text);
}

/** True for an app name or `<app>.<process>`: letters, digits and `-` on each side of the dot. */
export function isAppName(text: string): boolean {
  return APP_NAME.test(text);
}

function appError(message: string, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('secrets.reseal.app', message, cause === undefined ? {} : { cause });
}

/**
 * The folder of the Python app `target` (an app, or `<app>.<process>`), from `contracts/apps.json`
 * that `lw apps contract` writes.
 */
export async function pythonAppFolder(root: string, target: string): Promise<string> {
  const name = target.split('.')[0] as string;
  const file = join(root, 'contracts', 'apps.json');
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (cause) {
    throw appError(`cannot read ${file}; run lw apps contract`, cause);
  }
  let apps: Record<string, { runtime?: unknown; path?: unknown }>;
  try {
    apps = (JSON.parse(text) as { apps?: typeof apps }).apps ?? {};
  } catch (cause) {
    throw appError(`${file} is not valid JSON; run lw apps contract`, cause);
  }
  const app = Object.hasOwn(apps, name) ? apps[name] : undefined;
  if (app === undefined) throw appError(`no app ${name} in ${file}; the apps are ${Object.keys(apps).sort().join(', ') || 'none'}`);
  if (app.runtime !== 'python' || typeof app.path !== 'string') throw appError(`app ${name} has runtime ${String(app.runtime)}; a reseal plan runs in a python app`);
  return resolve(root, app.path);
}

/** The sections that the Python command reads: `secrets` with `sealed` only, and `db`. */
export function planConfig(config: Record<string, unknown>): Record<string, unknown> {
  const sealed = (config.secrets as { sealed?: unknown } | undefined)?.sealed;
  return { ...(sealed === undefined ? {} : { secrets: { sealed } }), ...(config.db === undefined ? {} : { db: config.db }) };
}

/**
 * The arguments of `uv` for a plan run with the config file `configFile`. The run passes
 * `--no-sync`, so a reseal never changes the venv of the app, unless `sync` is true.
 */
export function planArgs(run: PlanRun, configFile: string): string[] {
  return [
    'run',
    ...(run.sync === true ? [] : ['--no-sync']),
    RESEAL_SCRIPT,
    '--config',
    configFile,
    '--plan',
    run.plan,
    ...(run.columns === undefined ? [] : ['--columns', run.columns]),
    ...(run.dryRun ? ['--dry-run'] : []),
    ...(run.batchSize === undefined ? [] : ['--batch-size', String(run.batchSize)]),
    ...(run.envFile === undefined ? [] : ['--env-file', run.envFile]),
  ];
}

/**
 * Checks each env key that `secrets.sealed.keys` names in the env slice `env` of `--app app`, so a
 * missing or malformed key fails before Python runs. The error names the env key, never a value.
 */
export function checkSliceKeys(names: Readonly<Record<string, string>>, env: NodeJS.ProcessEnv, app: string): void {
  for (const [id, name] of Object.entries(names)) {
    const key = `secrets.sealed.keys.${id}`;
    const context = { key, envKey: name, app };
    const value = env[name];
    if (value === undefined || value === '') {
      throw new LaunchwrightError(
        'secrets.sealed.key',
        `${key}: the env key ${name} is missing from the env slice of --app ${app}. Name an app or process that env.toml gives ${name}, or set ${name} in the env file.`,
        { context: { ...context, cause: 'missing' } },
      );
    }
    try {
      keyBytes(value, `env key ${name}`);
    } catch (cause) {
      throw new LaunchwrightError('secrets.sealed.key', `${key}: the env key ${name} in the env slice of --app ${app} is malformed: ${messageOf(cause)}`, {
        cause,
        context: { ...context, cause: 'malformed' },
      });
    }
  }
}

/** The budget of one reseal run: 60 minutes, so a plan can seal many rows again (config `secrets.resealTimeoutMs`). */
export const RESEAL_TIMEOUT_MS = 3_600_000;

/**
 * A spawner with the terminal attached. A command that runs past `timeoutMs` gets SIGTERM, and
 * the call rejects with `secrets.reseal.timeout`.
 */
export function spawnInheritWithin(timeoutMs: number): PlanSpawner {
  return (cmd, args, opts) =>
    new Promise((done, fail) => {
      const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env, stdio: 'inherit', timeout: timeoutMs });
      child.once('error', (cause) => {
        const missing = (cause as NodeJS.ErrnoException).code === 'ENOENT';
        fail(new LaunchwrightError('secrets.reseal.uv', missing ? `${cmd} is not on PATH; install uv` : `cannot run ${cmd}`, { cause }));
      });
      child.once('close', (code, signal) => {
        // Only the `timeout` option of spawn kills the child, so a killed child ran past its budget.
        if (child.killed) fail(new LaunchwrightError('secrets.reseal.timeout', `${cmd} ran past its ${timeoutMs} ms budget and was stopped`, { context: { cmd, timeoutMs } }));
        else done(code ?? (signal ? 128 : 1));
      });
    });
}

export const spawnInherit: PlanSpawner = spawnInheritWithin(RESEAL_TIMEOUT_MS);

/**
 * Runs the plan with `uv` in the folder of the app. The config file sits in a new private temp
 * folder (file mode 0600) and goes away after the run. Resolves with the exit code of Python.
 */
export async function runPlan(run: PlanRun, deps: PlanDeps): Promise<number> {
  const cwd = await pythonAppFolder(run.root, run.app);
  const dir = await mkdtemp(join(tmpdir(), 'lw-reseal-'));
  try {
    const file = join(dir, 'config.json');
    await writeFile(file, `${JSON.stringify(planConfig(deps.config))}\n`, { mode: 0o600 });
    return await (deps.spawn ?? spawnInherit)('uv', planArgs(run, file), { cwd, env: deps.env });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
