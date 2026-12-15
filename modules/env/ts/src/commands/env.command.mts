// `lw env`: the env registry, env files and the secret store. Every subcommand
// that reads or writes an env file runs the env engine of the agent harness (`ah env`).
// The registry subcommands (`keys` with no file, `template` with no
// --examples), `check` and the store subcommands stay here. No subcommand prints a value,
// except `get --reveal` for a value the user asked to see.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { lstat, readFile, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { envConfig } from '../config.mts';
import { digestOf, isGuardedEnvFile, parseEnvText, readEnvBytes, renderEnvFile, undeclaredKeys, writeEnvFile } from '../services/envfile.mts';
import { runLayoutCheck } from '../services/layout.mts';
import { gitProjectFiles, misplacedEnvFiles, type ProjectFileLister } from '../services/misplaced.mts';
import { EnvRegistryError, type EnvRegistry, loadEnvRegistry } from '../services/registry.mts';
import { diffValues, type EnvSecretStore, pullValues, pushValues, syncKeys } from '../services/store-sync.mts';
import { CI_TEMPLATE, ciExtraLines, ciTemplateText, deployEnvironments, isEnvironmentKey } from '../services/ci-template.mts';
import { operatorKey, renderEnvTemplate, renderTemplate } from '../services/template.mts';

export interface EnvCommandOptions {
  /** The directory that `lw` runs in: the project root. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The config sections. `env.files` names the env.toml files (default `env.toml`), relative to `cwd`. */
  config?: Record<string, unknown>;
  /** The environment of `lw --env` (default `local`). `--env` after the subcommand wins. */
  env?: string;
  /** The secret store by driver name, or the default driver. The CLI gives it from the `secrets` module. */
  secretStore?: (name?: string) => EnvSecretStore;
  /** The text on standard input, for `lw env set KEY -`. */
  readStdin?: () => Promise<string>;
  /** Runs the env engine (`ah env <args>`). The default runs `python3 <agent-harness>/bin/ah`. */
  engine?: EngineRunner;
  /** Lists the project files for the misplaced env file check of `check`. The default runs `git ls-files`. */
  projectFiles?: ProjectFileLister;
}

/** One run of the env engine: its arguments after `ah env`, and the text for standard input. */
export type EngineRunner = (args: string[], input?: string) => Promise<{ code: number; stdout: string; stderr: string }>;

const USAGE = [
  'usage: lw env check [DIR ...]                      check the env files in each DIR against L1 to L7, and .env.example and .env.ci.example against the templates of env.toml (of env.files for the current directory), and fail each env file that git tracks or would add outside each DIR (default: the current directory)',
  '       lw env template [FILE ...] [--write]        print (or write to .env.example, and .env.ci.example when a key has scope operator, both or tool) the master template from env.toml files, secrets blank (default: the files of env.files that exist, else ./env.toml)',
  '       lw env template --ci [FILE ...] [--write]   print (or write to .env.ci.example) the template of the operator, both and tool keys',
  '       lw env template --env NAME [--write]        print (or write to .env.NAME.example) the template of one environment',
  '       lw env keys [--app APP[.PROCESS]]          list the keys of the registry that the app or process gets: name, type, secret, required, apps',
  '       lw env diff [--all] [--store NAME] [FILE OPTIONS]   name the secret keys whose value differs between the env file and the store',
  '       lw env push [--all] [--dry-run] [--store NAME] [--marker NAME] [FILE OPTIONS]   send the secret keys of the env file to the store',
  '       lw env pull [--all] [--store NAME] [--marker NAME] [FILE OPTIONS]   write the secret keys of the store into the env file',
  'The env engine (ah env) runs these file subcommands, with values masked:',
  '       lw env get KEY [FILE OPTIONS]               whether the env file sets KEY: its length and a sha256 fingerprint, never the value',
  '       lw env get KEY --reveal [FILE OPTIONS]      print the value itself; only for a value the user asked to see',
  '       lw env set KEY [VALUE|-] [FILE OPTIONS]     set one declared key in its master block; no VALUE or - reads standard input',
  '       lw env slice APP [--out .env.NAME] [FILE OPTIONS] list the keys that APP gets, or write its slice to .env.NAME',
  '       lw env keys FILE                            the keys of an env file',
  '       lw env status [FILE ...]                    per file: key count, empty keys, keys missing against the master',
  '       lw env where KEY                            each file, declaration and workflow or infra file that names KEY',
  '       lw env unset KEY FILE                       remove KEY',
  '       lw env copy KEY FROM TO [--as NEW]          copy one key between env files',
  '       lw env move KEY FROM TO                     copy one key, then remove it from FROM',
  '       lw env rename OLD NEW [FILE ...]            rename a key in each env file and in the master',
  '       lw env diff A B                             keys only in A, only in B, and keys whose values differ',
  '       lw env merge FROM TO                        add the keys of FROM that TO lacks',
  '       lw env layout [--fix]                       check L1 to L7; --fix reorders each live file to its master',
  '       lw env template --examples [FILE ...]       write FILE.example for each live env file from its master, values empty',
  '       lw env init FILE                            create FILE from the master, values empty',
  'FILE OPTIONS: --env NAME (the file .env.NAME, default local) or --file .env.NAME. --all takes every declared key, not only the secret ones.',
  'An env file path names a .env or .env.NAME file inside the project root, never a .example file.',
];

/** The subcommands that go to the engine with their arguments as they are. */
const ENGINE_SUBCOMMANDS = new Set(['status', 'where', 'unset', 'copy', 'move', 'rename', 'merge', 'layout', 'init']);

/**
 * The engine launcher: the project install `.claude/agent-harness/bin/ah`, else, in the framework
 * repo, the pinned dev dependency `agent-harness` of this package.
 */
export function enginePath(cwd: string): string | undefined {
  const project = join(cwd, '.claude', 'agent-harness', 'bin', 'ah');
  if (existsSync(project)) return project;
  const framework = fileURLToPath(new URL('../../node_modules/agent-harness/bin/ah', import.meta.url));
  return existsSync(framework) ? framework : undefined;
}

/**
 * The default engine runner: `python3 <launcher> env <args>` in `cwd`. A run longer than
 * `timeoutMs` (config `env.engineTimeoutMs`) gets SIGKILL and rejects with `env.engine.timeout`.
 */
export function processEngine(cwd: string, timeoutMs: number): EngineRunner {
  return async (args, input) => {
    const launcher = enginePath(cwd);
    if (launcher === undefined) {
      throw new EnvCommandError('lw env needs the agent harness for this subcommand; run lw harness sync to install .claude/agent-harness');
    }
    return await new Promise((done, fail) => {
      const child = spawn('python3', [launcher, 'env', ...args], { cwd, stdio: ['pipe', 'pipe', 'pipe'], timeout: timeoutMs, killSignal: 'SIGKILL' });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
      child.on('exit', () => {
        if (child.killed) fail(new LaunchwrightError('env.engine.timeout', `the env engine ran longer than ${timeoutMs} ms and was stopped`, { context: { timeoutMs } }));
      });
      child.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') fail(new EnvCommandError('lw env needs python3 3.11 or newer on PATH for this subcommand'));
        else fail(new LaunchwrightError('env.engine.spawn', `cannot start the env engine ${launcher}`, { cause: error }));
      });
      child.on('close', (code) => done({ code: code ?? 1, stdout, stderr }));
      child.stdin.end(input ?? '');
    });
  };
}

/** Runs the engine with the project root and the existing env.toml files, and prints its output. */
async function runEngine(args: string[], opts: EnvCommandOptions, input?: string): Promise<number> {
  const declarations = registryFiles(opts)
    .filter((file) => existsSync(file))
    .flatMap((file) => ['--declarations', file]);
  const engine = opts.engine ?? processEngine(opts.cwd, engineTimeoutOf(opts));
  const result = await engine(['--root', opts.cwd, ...declarations, ...args], input);
  for (const line of linesOf(result.stdout)) opts.out(line);
  for (const line of linesOf(result.stderr)) opts.err(line);
  return result.code;
}

function linesOf(text: string): string[] {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

const VALUES = ['env', 'file', 'app', 'out', 'store', 'marker'] as const;
const SWITCHES = ['all', 'dry-run', 'reveal'] as const;

type Flags = { env?: string; file?: string; app?: string; out?: string; store?: string; marker?: string; all?: boolean; 'dry-run'?: boolean; reveal?: boolean };

const ENV_NAME = /^[a-z][a-z0-9_-]*$/;

/** A refused request: the command prints `message` and exits 1. A wrong command line is a `UsageError`, exit 2. */
class EnvCommandError extends LaunchwrightError {
  constructor(message: string) {
    super('env.command.usage', message);
  }
}

function usage(opts: EnvCommandOptions): number {
  for (const line of USAGE) opts.err(line);
  return 2;
}

const HELP = new Set(['-h', '--help', 'help']);

/** The text of `.env.ci.example` in `dir` for `reg`, with the extra keys of the file that is there. */
async function ciText(dir: string, reg: EnvRegistry): Promise<string> {
  const file = join(dir, CI_TEMPLATE);
  return ciTemplateText(reg, existsSync(file) ? await readFile(file, 'utf8') : undefined);
}

/**
 * `.env.ci.example` in `cwd` from `reg`. `--write` without `--ci` writes it only when the registry
 * holds an operator, both or tool key, or the file exists.
 */
async function writeCiTemplate(reg: EnvRegistry, opts: EnvCommandOptions, always: boolean): Promise<void> {
  const file = join(opts.cwd, CI_TEMPLATE);
  if (!always && !existsSync(file) && !reg.keys.some(operatorKey)) return;
  await writeFile(file, await ciText(opts.cwd, reg));
  opts.out(`wrote ${file}`);
}

async function template(args: string[], opts: EnvCommandOptions): Promise<number> {
  const parsed = parseCommandArgs({ values: ['env'], switches: ['write', 'ci'] }, args);
  const flags = { env: parsed.values.env, write: parsed.switches.has('write'), ci: parsed.switches.has('ci') };
  const files = parsed.positionals;
  if (flags.env === undefined) {
    const reg = await loadEnvRegistry(files.length > 0 ? files : projectTemplateFiles(opts));
    if (flags.write) {
      if (!flags.ci) {
        const file = join(opts.cwd, MASTER);
        await writeFile(file, renderTemplate(reg, { secretsBlank: true }));
        opts.out(`wrote ${file}`);
      }
      await writeCiTemplate(reg, opts, flags.ci);
      return 0;
    }
    const text = flags.ci ? await ciText(opts.cwd, reg) : renderTemplate(reg, { secretsBlank: true });
    for (const line of text === '' ? [] : text.slice(0, -1).split('\n')) opts.out(line);
    return 0;
  }
  if (flags.ci) throw new UsageError('--ci and --env do not go together');
  if (!ENV_NAME.test(flags.env) || flags.env === 'example') throw new EnvCommandError(`--env must match [a-z][a-z0-9_-]* and not be example, not ${flags.env}`);
  const reg = files.length > 0 ? await loadEnvRegistry(files) : await loadEnvRegistry(registryFiles(opts));
  const text = renderEnvTemplate(reg, flags.env);
  if (!flags.write) {
    for (const line of text.split('\n').slice(0, -1)) opts.out(line);
    return 0;
  }
  const file = join(opts.cwd, `.env.${flags.env}.example`);
  await writeFile(file, text);
  opts.out(`wrote ${file}`);
  return 0;
}

const MASTER = '.env.example';

/** The master template of the env.toml files `paths`: `lw env template`, secrets blank. */
async function masterTemplate(paths: string[]): Promise<string> {
  return renderTemplate(await loadEnvRegistry(paths), { secretsBlank: true });
}

const KEY_START = /^([A-Za-z_][A-Za-z0-9_]*)=/;

/** A line of the master for a message: a key line shows its name only, never its value. */
function lineText(line: string | undefined): string {
  if (line === undefined) return 'the end of the file';
  const key = KEY_START.exec(line);
  return key ? `the key line ${key[1]}=` : `"${line}"`;
}

/** Why the master line `actual` differs from the template line `expected`. It names no value. */
function driftText(expected: string | undefined, actual: string | undefined): string {
  const key = expected === undefined ? null : KEY_START.exec(expected);
  if (key && actual?.startsWith(`${key[1]}=`)) return `the value of ${key[1]} differs from lw env template`;
  return `lw env template writes ${lineText(expected)} here, the file holds ${lineText(actual)}`;
}

/**
 * The finding `<code>` of `file`: the first line where its text `actual` differs from the text
 * `expected` that `lw env template` writes. Undefined when they agree.
 */
function driftFinding(file: string, code: string, expectedText: string, actualText: string): string | undefined {
  const expected = expectedText.split('\n');
  const actual = actualText.split('\n');
  const at = expected.findIndex((line, index) => line !== actual[index]);
  const index = at === -1 ? (actual.length > expected.length ? expected.length : -1) : at;
  if (index === -1) return undefined;
  return `${file}:${index + 1} ${code} ${driftText(expected[index], actual[index])}; run lw env template --write`;
}

/**
 * The env.toml files that the templates of `dir` come from. For the project root (`cwd`), the files
 * of `env.files` that exist. For another folder, `dir/env.toml` when it exists.
 */
function declarationFiles(dir: string, opts: EnvCommandOptions): string[] {
  const files = resolve(dir) === resolve(opts.cwd) ? registryFiles(opts) : [join(dir, 'env.toml')];
  return files.filter((file) => existsSync(file));
}

/** The env.toml files of `lw env template` with no FILE: those of `env.files` that exist, else `./env.toml`. */
function projectTemplateFiles(opts: EnvCommandOptions): string[] {
  const files = declarationFiles(opts.cwd, opts);
  return files.length > 0 ? files : [join(opts.cwd, 'env.toml')];
}

/**
 * The finding `env.master.drift` of `dir`: the first line where `.env.example` differs from the
 * template of the env.toml files of `dir`. Undefined when they agree, or when a file is missing.
 */
async function masterDrift(dir: string, opts: EnvCommandOptions): Promise<string | undefined> {
  const tomls = declarationFiles(dir, opts);
  const master = join(dir, MASTER);
  if (tomls.length === 0 || !existsSync(master)) return undefined;
  return driftFinding(master, 'env.master.drift', await masterTemplate(tomls), await readFile(master, 'utf8'));
}

/**
 * The findings of `.env.ci.example` in `dir`: `env.ci.drift` where it differs from the template of
 * the env.toml files of `dir`, and the notes `env.ci.extra` for each extra key that lw env template
 * keeps. A key `<KEY>_<ENVIRONMENT>` of a declared key and an environment of
 * `deploy/environments.toml` is no extra. Nothing when a file is missing.
 */
async function ciDrift(dir: string, opts: EnvCommandOptions): Promise<{ drift?: string; notes: string[] }> {
  const tomls = declarationFiles(dir, opts);
  const file = join(dir, CI_TEMPLATE);
  if (tomls.length === 0 || !existsSync(file)) return { notes: [] };
  const reg = await loadEnvRegistry(tomls);
  const text = await readFile(file, 'utf8');
  const environments = await deployEnvironments(dir);
  const notes = ciExtraLines(reg, text)
    .filter(({ key }) => !isEnvironmentKey(reg, key, environments))
    .map(({ key }) => `${file} env.ci.extra key ${key} is no operator or both key of env.toml; lw env template --write keeps it`);
  const drift = driftFinding(file, 'env.ci.drift', ciTemplateText(reg, text), text);
  return drift === undefined ? { notes } : { drift, notes };
}

/**
 * The findings `env.file.misplaced` of the project: an env file that git tracks or would add, in a
 * folder that is none of `dirs`. Outside a git repository, one note and no finding.
 */
async function misplaced(dirs: string[], opts: EnvCommandOptions): Promise<string[]> {
  const files = await (opts.projectFiles ?? gitProjectFiles)(opts.cwd);
  if (files === undefined) {
    opts.out(`lw env check: ${opts.cwd} is in no git repository, so the check for misplaced env files did not run`);
    return [];
  }
  // The layout check reads a relative DIR from the process folder, so this check resolves it the same way.
  return misplacedEnvFiles(opts.cwd, dirs.map((dir) => resolve(dir)), files);
}

/** `lw env check`: the layout rules of each DIR, the drift of the two templates of each DIR, then the misplaced env files. */
async function check(dirs: string[], opts: EnvCommandOptions): Promise<number> {
  const layout = await runLayoutCheck(dirs, opts);
  if (layout === 2) return 2;
  let code = layout;
  for (const dir of dirs) {
    const ci = await ciDrift(dir, opts);
    for (const drift of [await masterDrift(dir, opts), ci.drift]) {
      if (drift === undefined) continue;
      opts.out(drift);
      code = 1;
    }
    for (const note of ci.notes) opts.out(note);
  }
  for (const finding of await misplaced(dirs, opts)) {
    opts.out(finding);
    code = 1;
  }
  return code;
}

/** The engine limit of the config section `env`. */
function engineTimeoutOf(opts: EnvCommandOptions): number {
  return envConfig.shape.engineTimeoutMs.parse((opts.config?.env as { engineTimeoutMs?: unknown } | undefined)?.engineTimeoutMs);
}

/** The env.toml files of the config section `env`, resolved against `cwd`. */
function registryFiles(opts: EnvCommandOptions): string[] {
  const section = opts.config?.env as { files?: unknown } | undefined;
  const files = Array.isArray(section?.files) ? section.files.map(String) : ['env.toml'];
  return files.map((f) => (isAbsolute(f) ? f : resolve(opts.cwd, f)));
}

interface Context {
  reg: EnvRegistry;
  flags: Flags;
  /** The environment name: `--env`, else the `lw --env` one, else `local`. */
  env: string;
  /** The env file: `--file`, else `.env.<env>` in `cwd`. */
  file: string;
  opts: EnvCommandOptions;
}

/**
 * The absolute path of an env file that `--file` or `--out` names. It must be inside the project
 * root (`cwd`), have a name that the harness read guards refuse, and not be a symbolic link.
 */
async function envFilePath(cwd: string, path: string, flag: string): Promise<string> {
  const abs = resolve(cwd, path);
  const rel = relative(cwd, abs);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel) || !isGuardedEnvFile(basename(abs))) {
    throw new EnvCommandError(`${flag} must name a .env or .env.NAME file inside the project root ${cwd}, never a .example file, not ${path}`);
  }
  try {
    if ((await lstat(abs)).isSymbolicLink()) throw new EnvCommandError(`${flag} ${path} is a symbolic link; name the file itself`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return abs;
}

async function context(flags: Flags, opts: EnvCommandOptions): Promise<Context> {
  const env = flags.env ?? opts.env ?? 'local';
  if (!ENV_NAME.test(env) || env === 'example') throw new EnvCommandError(`--env must match [a-z][a-z0-9_-]* and not be example, not ${env}`);
  const file = await envFilePath(opts.cwd, flags.file ?? `.env.${env}`, '--file');
  return { reg: await loadEnvRegistry(registryFiles(opts)), flags, env, file, opts };
}

async function fileValues(ctx: Context, mustExist: boolean): Promise<{ values: Record<string, string>; bytes: Buffer | undefined }> {
  const bytes = await readEnvBytes(ctx.file);
  if (bytes === undefined && mustExist) throw new EnvCommandError(`env file ${ctx.file} does not exist`);
  return { values: bytes === undefined ? {} : parseEnvText(bytes.toString('utf8')), bytes };
}

/** Rewrites the env file in the layout of the master. It refuses a file that holds a key the registry does not declare. */
async function rewrite(ctx: Context, values: Record<string, string>): Promise<Buffer> {
  const extra = undeclaredKeys(ctx.reg, values);
  if (extra.length > 0) {
    throw new EnvCommandError(`${ctx.file} holds keys that no env.toml declares: ${extra.join(', ')}. Declare or remove them first.`);
  }
  const text = renderEnvFile(ctx.reg, values);
  await writeEnvFile(ctx.file, text);
  return Buffer.from(text, 'utf8');
}

function storeOf(ctx: Context): EnvSecretStore {
  if (ctx.opts.secretStore === undefined) throw new EnvCommandError('lw env needs the secrets module for this subcommand; run lw add secrets');
  return ctx.opts.secretStore(ctx.flags.store);
}

/** Writes `<file>.pushed-<marker>`: the digest that the env-drift hook compares with the live file. */
async function writeMarker(ctx: Context, bytes: Buffer): Promise<void> {
  const marker = ctx.flags.marker ?? 'secrets';
  if (!/^[\w-]+$/.test(marker)) throw new UsageError(`--marker must match [A-Za-z0-9_-]+`);
  await writeFile(`${ctx.file}.pushed-${marker}`, `${digestOf(bytes)}\n`, { mode: 0o600 });
}

function one(positionals: string[], what: string, max = 1): string {
  if (positionals.length === 0 || positionals.length > max) throw new UsageError(`expected ${what}`);
  return positionals[0]!;
}

/** The names that an `apps` list uses for `--app`: the app, and `<app>.<process>` for a process. */
/** The names that an env.toml `apps` list uses for `app`, as Python `AppTarget.names`: a bare app selects its process of the same name. */
function appNames(app: string): string[] {
  const dot = app.indexOf('.');
  return dot === -1 ? [app, `${app}.${app}`] : [app.slice(0, dot), app];
}

async function keys(ctx: Context): Promise<number> {
  const names = ctx.flags.app === undefined ? undefined : appNames(ctx.flags.app);
  for (const key of ctx.reg.keys) {
    if (names !== undefined && key.apps !== undefined && !names.some((name) => key.apps!.includes(name))) continue;
    const apps = key.apps === undefined ? 'all' : key.apps.join(',');
    ctx.opts.out(`${key.name} ${key.type} ${key.secret ? 'secret' : 'plain'} ${key.required ? 'required' : 'optional'} apps=${apps}`);
  }
  return 0;
}

async function get(ctx: Context, positionals: string[]): Promise<number> {
  const key = one(positionals, 'one KEY');
  return runEngine(['get', key, ctx.file, ...(ctx.flags.reveal === true ? ['--reveal'] : [])], ctx.opts);
}

/** The engine checks the key, its type and the file against the env.toml files, then writes the key in its master block. */
async function set(ctx: Context, positionals: string[]): Promise<number> {
  const key = one(positionals, 'KEY and an optional VALUE', 2);
  let value = positionals[1];
  if (value === undefined || value === '-') {
    if (ctx.opts.readStdin === undefined) throw new UsageError('no VALUE and no standard input');
    value = (await ctx.opts.readStdin()).replace(/\r?\n$/, '');
  }
  // The value goes on standard input, never in an argument.
  return runEngine(['set', key, ctx.file, '--stdin'], ctx.opts, `${value}\n`);
}

/** The engine slices the env file, with the env.toml values of the environment, in registry order. */
async function slice(ctx: Context, positionals: string[]): Promise<number> {
  const app = one(positionals, 'one APP');
  const out = ctx.flags.out === undefined ? [] : ['--to', await envFilePath(ctx.opts.cwd, ctx.flags.out, '--out')];
  return runEngine(['slice', app, ctx.file, '--environment', ctx.env, ...out], ctx.opts);
}

async function diff(ctx: Context): Promise<number> {
  const store = storeOf(ctx);
  const { values } = await fileValues(ctx, false);
  const found = await diffValues(store, storeKeys(ctx, values), values);
  for (const { key, state } of found) ctx.opts.out(`${key}: ${state}`);
  if (found.length > 0) return 1;
  ctx.opts.out(`${ctx.file} and the ${store.name} store hold the same values`);
  return 0;
}

/**
 * The keys that diff and push move. The `ci` file holds operator keys and `<KEY>_<ENVIRONMENT>`
 * keys, and CI reads each one as its own secret, so every key of the file moves.
 */
function storeKeys(ctx: Context, values: Record<string, string>): string[] {
  return ctx.env === 'ci' ? Object.keys(values) : syncKeys(ctx.reg, ctx.flags.all === true, values);
}

async function push(ctx: Context): Promise<number> {
  const store = storeOf(ctx);
  const { values, bytes } = await fileValues(ctx, true);
  if (ctx.env !== 'ci') for (const key of undeclaredKeys(ctx.reg, values)) ctx.opts.err(`skipped ${key}: no env.toml declares it`);
  const dryRun = ctx.flags['dry-run'] === true;
  const result = await pushValues(store, storeKeys(ctx, values), values, dryRun);
  for (const key of result.pushed) ctx.opts.out(`${dryRun ? 'would push' : 'pushed'} ${key}`);
  for (const key of result.unchanged) ctx.opts.out(`unchanged ${key}`);
  if (!dryRun) await writeMarker(ctx, bytes!);
  ctx.opts.out(`${dryRun ? 'would push' : 'pushed'} ${result.pushed.length} keys from ${ctx.file} to the ${store.name} store, ${result.unchanged.length} unchanged`);
  return 0;
}

async function pull(ctx: Context): Promise<number> {
  const store = storeOf(ctx);
  const { values } = await fileValues(ctx, false);
  const result = await pullValues(store, syncKeys(ctx.reg, ctx.flags.all === true));
  const bytes = await rewrite(ctx, { ...values, ...result.values });
  for (const key of Object.keys(result.values)) ctx.opts.out(`pulled ${key}`);
  for (const key of result.missing) ctx.opts.out(`not in the store ${key}`);
  await writeMarker(ctx, bytes);
  ctx.opts.out(`pulled ${Object.keys(result.values).length} keys from the ${store.name} store into ${ctx.file}`);
  return 0;
}

const SUBCOMMANDS: Record<string, (ctx: Context, positionals: string[]) => Promise<number>> = { keys, get, set, slice, diff, push, pull };

async function dispatch(subcommand: string | undefined, rest: string[], opts: EnvCommandOptions): Promise<number> {
  if (subcommand !== undefined && HELP.has(subcommand)) {
    for (const line of USAGE) opts.out(line);
    return 0;
  }
  if (subcommand === 'check') return check(rest.length > 0 ? rest : [opts.cwd], opts);
  if (subcommand === 'template' && rest[0] === '--examples') return runEngine(['template', ...rest.slice(1)], opts);
  if (subcommand === 'template') return template(rest, opts);
  if (subcommand !== undefined && ENGINE_SUBCOMMANDS.has(subcommand)) return runEngine([subcommand, ...rest], opts);
  const handler = subcommand === undefined ? undefined : SUBCOMMANDS[subcommand];
  if (handler === undefined) return usage(opts);
  const args = parseCommandArgs({ values: VALUES, switches: SWITCHES }, rest);
  const parsed: { values: Flags; positionals: string[] } = {
    values: { ...args.values, ...Object.fromEntries([...args.switches].map((name) => [name, true])) },
    positionals: args.positionals,
  };
  // `keys FILE` and `diff A B` name files, so they need no registry and no env file of their own.
  if ((subcommand === 'keys' || subcommand === 'diff') && parsed.positionals.length > 0) {
    if (subcommand === 'keys' && parsed.positionals.length !== 1) throw new UsageError('expected one FILE');
    if (subcommand === 'diff' && parsed.positionals.length !== 2) throw new UsageError('expected two env files A B, or no file for the store diff');
    return runEngine([subcommand, ...parsed.positionals], opts);
  }
  return handler(await context(parsed.values, opts), parsed.positionals);
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const envCommand = {
  name: 'env',
  summary: 'The env registry, env files and the secret store; no subcommand prints a value',
  needs: ['envProject', 'readStdin'],
  subcommands: {
    push: { app: 'boot' as const, withModules: ['secrets'], needs: ['envProject', 'readStdin', 'secretStore'] },
    pull: { app: 'boot' as const, withModules: ['secrets'], needs: ['envProject', 'readStdin', 'secretStore'] },
    diff: { app: 'boot' as const, withModules: ['secrets'], needs: ['envProject', 'readStdin', 'secretStore'] },
  },
  async run(args: string[], opts: EnvCommandOptions): Promise<number> {
    const [subcommand, ...rest] = args;
    try {
      return await dispatch(subcommand, rest, opts);
    } catch (error) {
      if (error instanceof EnvRegistryError) {
        for (const problem of error.problems) opts.err(problem);
        return 1;
      }
      if (error instanceof UsageError) {
        opts.err(error.message);
        return usage(opts);
      }
      if (error instanceof EnvCommandError) {
        opts.err(error.message);
        return 1;
      }
      throw error;
    }
  },
};

export default envCommand;
