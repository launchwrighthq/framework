import { execFile } from 'node:child_process';
import { access, constants, realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import { promisify } from 'node:util';
import { readTextOrNull } from '@launchwrighthq/kernel/fs';
import { snake } from '@launchwrighthq/kernel/text';
import { parse, TomlError } from 'smol-toml';
import { isFile } from '../files.mts';
import { findProjectRoot, gitCheckout } from '../project.mts';
import { CliError, type CliContext, type CommandSpec } from '../registry.mts';
import { statusAppCheck } from '../services/status-app-check.mts';

const run = promisify(execFile);

/** The version that `<tool> <args>` prints, `not found` when the tool is not on PATH, or the error. */
export async function toolVersion(tool: string, args: string[] = ['--version']): Promise<string> {
  try {
    const { stdout } = await run(tool, args, { timeout: 10_000 });
    const first = stdout.trim().split('\n')[0] ?? '';
    return /\d+\.\d+\.\d+[^\s,]*/.exec(first)?.[0] ?? first;
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    // eslint-disable-next-line no-restricted-syntax -- lw doctor reports a missing tool as a row.
    if (err.code === 'ENOENT') return 'not found';
    return `error: ${err.message.split('\n')[0]}`;
  }
}

/** One check of `lw doctor`. `fail` makes the command exit 1. */
export interface Check {
  name: string;
  status: 'ok' | 'fail' | 'warn' | 'skip';
  detail: string;
}

/** `git config --get <key>` in `cwd`, or null when the key is not set. */
async function gitConfig(cwd: string, key: string): Promise<string | null> {
  try {
    const { stdout } = await run('git', ['config', '--get', key], { cwd, timeout: 10_000 });
    return stdout.trim();
  } catch (error) {
    if ((error as { code?: unknown }).code === 1) return null;
    throw new CliError(`cannot run git config --get ${key} in ${cwd}`, { cause: error, exitCode: 1 });
  }
}

async function executable(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || (error as NodeJS.ErrnoException).code === 'EACCES') return false;
    throw new CliError(`cannot check ${path}`, { cause: error, exitCode: 1 });
  }
}

/**
 * The git settings of the harness `land` flow: `core.hooksPath` must run the `push-to-checkout`
 * hook, and `receive.denyCurrentBranch` must be `updateInstead`. Skipped when the project has no
 * `.githooks/push-to-checkout` (no `lw harness sync` yet) or is not in git.
 */
export async function landChecks(root: string): Promise<Check[]> {
  const checkout = gitCheckout(root);
  if (checkout === null) return [{ name: 'land', status: 'skip', detail: 'the project is not in a git checkout' }];
  if (!(await isFile(join(root, '.githooks', 'push-to-checkout')))) {
    return [{ name: 'land', status: 'skip', detail: 'no .githooks/push-to-checkout; lw harness sync writes it' }];
  }
  const out: Check[] = [];
  const hooksPath = await gitConfig(root, 'core.hooksPath');
  const hook = hooksPath === null ? null : join(isAbsolute(hooksPath) ? hooksPath : join(checkout.toplevel, hooksPath), 'push-to-checkout');
  if (hook !== null && (await executable(hook))) out.push({ name: 'land hooks', status: 'ok', detail: `core.hooksPath ${hooksPath} runs push-to-checkout` });
  else {
    const now = hooksPath === null ? 'core.hooksPath is not set' : `core.hooksPath ${hooksPath} has no executable push-to-checkout`;
    out.push({ name: 'land hooks', status: 'fail', detail: `${now}; run: git config core.hooksPath .githooks` });
  }
  const deny = await gitConfig(root, 'receive.denyCurrentBranch');
  if (deny === 'updateInstead') out.push({ name: 'land push', status: 'ok', detail: 'receive.denyCurrentBranch is updateInstead' });
  else out.push({ name: 'land push', status: 'fail', detail: `receive.denyCurrentBranch is ${deny ?? 'not set'}; run: git config receive.denyCurrentBranch updateInstead` });
  return out;
}

/** Files that hold state or credentials and must not sit in the tree unignored. */
const STRAY = [/(^|\/)[^/]*\.tfstate(\.[^/]*)?$/, /(^|\/)[^/]*\.tfvars$/, /(^|\/)\.env[^/]*\.bak$/, /(^|\/)\.local\/secrets\//];

/**
 * Terraform state, tfvars, env backups and `.local/secrets/` that git does not ignore, tracked or
 * not. It is a warning: `deploy` keeps state in a remote backend, `lw env push` keeps
 * credentials in a secret store, and the skeleton `.gitignore` covers these names.
 */
export async function strayFilesCheck(root: string): Promise<Check> {
  if (gitCheckout(root) === null) return { name: 'stray files', status: 'skip', detail: 'the project is not in a git checkout' };
  let stdout: string;
  try {
    ({ stdout } = await run('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, timeout: 30_000, maxBuffer: 64 * 1024 * 1024 }));
  } catch (cause) {
    throw new CliError(`cannot run git ls-files in ${root}`, { cause, exitCode: 1 });
  }
  const found = stdout.split('\0').filter((f) => f !== '' && STRAY.some((re) => re.test(f)));
  if (found.length === 0) return { name: 'stray files', status: 'ok', detail: 'no terraform state, tfvars, env backup or .local/secrets/ outside .gitignore' };
  const shown = found.slice(0, 5).join(', ') + (found.length > 5 ? ` and ${found.length - 5} more` : '');
  return { name: 'stray files', status: 'warn', detail: `${shown} not ignored; keep state in the remote backend and credentials in the secret store (lw env push), then delete them` };
}

/**
 * The developer's `.devbox.env` of a project that runs tests on devbox (`lw test targets sync` wrote
 * `.devbox/config.env`). It holds the gate password and `RUNPOD_KEY`, so it must exist with no
 * group or other access, as mode 0600 gives. A worktree without its own file
 * uses the file of the main checkout at `mainRoot`, as devbox does. The check reads the mode only,
 * never the file.
 */
export async function devboxEnvCheck(root: string, mainRoot: string | null): Promise<Check> {
  if (!(await isFile(join(root, '.devbox', 'config.env')))) return { name: 'devbox env', status: 'skip', detail: 'no .devbox/config.env; the project runs no test on devbox' };
  for (const dir of [...new Set([root, ...(mainRoot === null ? [] : [mainRoot])])]) {
    const file = join(dir, '.devbox.env');
    let mode: number;
    try {
      mode = (await stat(file)).mode & 0o777;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw new CliError(`cannot stat ${file}`, { cause: error, exitCode: 1 });
    }
    const octal = mode.toString(8).padStart(4, '0');
    if ((mode & 0o077) === 0) return { name: 'devbox env', status: 'ok', detail: `${file} has mode ${octal}` };
    return { name: 'devbox env', status: 'fail', detail: `${file} has mode ${octal}, and others can read the gate password; run: chmod 600 ${file}` };
  }
  return { name: 'devbox env', status: 'fail', detail: `no .devbox.env in ${root}; ask the operator of your test hosts for the targets and the gate password, and write the file with mode 0600` };
}

/** The folder of `root` in the main checkout when `root` is in a linked worktree, else null. */
function mainCheckoutRoot(root: string): string | null {
  const checkout = gitCheckout(root);
  if (checkout === null || basename(checkout.commonDir) !== '.git') return null;
  const main = join(dirname(checkout.commonDir), relative(checkout.toplevel, root));
  return main === root ? null : main;
}

/**
 * Codex hook trust: each entry of `.codex/hooks.json` needs a record in `[hooks.state]` of
 * `$CODEX_HOME/config.toml`, keyed `<hooks.json path>:<event>:<group>:<hook>`. The check sees a
 * record, not its hash, so an entry that changed after the trust still counts.
 */
export async function codexTrustCheck(root: string, home: string, env: NodeJS.ProcessEnv = process.env): Promise<Check> {
  const hooksFile = join(root, '.codex', 'hooks.json');
  const text = await readTextOrNull(hooksFile);
  if (text === null) return { name: 'codex trust', status: 'skip', detail: 'no .codex/hooks.json; lw harness sync writes it' };
  let hooks: Record<string, Array<{ hooks?: unknown[] }>>;
  try {
    hooks = (JSON.parse(text) as { hooks?: typeof hooks }).hooks ?? {};
  } catch (cause) {
    throw new CliError(`${hooksFile} is not valid JSON`, { cause, exitCode: 1 });
  }
  const real = await realpath(hooksFile);
  const keys: string[] = [];
  for (const [event, groups] of Object.entries(hooks)) {
    groups.forEach((group, g) => (group.hooks ?? []).forEach((_, h) => keys.push(`${real}:${snake(event)}:${g}:${h}`)));
  }
  const configFile = join(env['CODEX_HOME'] || join(home, '.codex'), 'config.toml');
  const configText = await readTextOrNull(configFile);
  let state: Record<string, unknown> = {};
  if (configText !== null) {
    try {
      const data = parse(configText) as { hooks?: { state?: Record<string, unknown> } };
      state = data.hooks?.state ?? {};
    } catch (cause) {
      if (!(cause instanceof TomlError)) throw cause;
      return { name: 'codex trust', status: 'fail', detail: `${configFile} is not valid TOML` };
    }
  }
  const trusted = keys.filter((k) => typeof (state[k] as { trusted_hash?: unknown } | undefined)?.trusted_hash === 'string').length;
  const detail = `${trusted} of ${keys.length} hook entries have a trust record in ${configFile}`;
  if (trusted === keys.length) return { name: 'codex trust', status: 'ok', detail };
  return { name: 'codex trust', status: 'fail', detail: `${detail}; trust the rest in Codex /hooks` };
}

/** The `.npmrc` lines that map `@launchwrighthq` to a registry and give the registry a token. */
function npmrcAuth(text: string): { registry: string | null; token: string | null } {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const registry = lines.map((l) => /^@launchwrighthq:registry\s*=\s*(\S+)$/.exec(l)?.[1]).find((v) => v !== undefined) ?? null;
  if (registry === null) return { registry, token: null };
  const host = registry.replace(/^https?:/, '').replace(/\/+$/, '');
  const token = lines.map((l) => (l.startsWith(`${host}/:_authToken`) ? /=\s*(\S+)$/.exec(l)?.[1] : undefined)).find((v) => v !== undefined) ?? null;
  return { registry, token };
}

/**
 * Package registry auth. The `@launchwrighthq` packages are public on npmjs.com and need no token.
 * When the `.npmrc` of the project (else `~/.npmrc`) maps the scope to GitHub Packages, the check
 * warns: new versions are not there. For another registry, such as a mirror, its `_authToken`
 * names an env variable as `${NAME}`, and the check says whether it is set. It never prints a token.
 */
export async function packagesCheck(root: string | null, home: string, env: NodeJS.ProcessEnv = process.env): Promise<Check> {
  const files = [...(root === null ? [] : [join(root, '.npmrc')]), join(home, '.npmrc')];
  for (const file of files) {
    const text = await readTextOrNull(file);
    if (text === null) continue;
    const { registry, token } = npmrcAuth(text);
    if (registry === null) continue;
    if (registry.includes('npm.pkg.github.com')) return { name: 'packages', status: 'warn', detail: `${file} maps @launchwrighthq to GitHub Packages; the packages are on npmjs.com now, so delete its @launchwrighthq lines` };
    if (token === null) return { name: 'packages', status: 'fail', detail: `${file} maps @launchwrighthq to ${registry} with no _authToken line` };
    const name = /^\$\{(\w+)\}$/.exec(token)?.[1];
    if (name === undefined) return { name: 'packages', status: 'warn', detail: `${file} holds a literal _authToken; write \${NAME} and set the token in that variable` };
    if (env[name]) return { name: 'packages', status: 'ok', detail: `${name} is set (named in ${file})` };
    return { name: 'packages', status: 'fail', detail: `${name} is not set (named in ${file}); set it to the token of ${registry}` };
  }
  return { name: 'packages', status: 'ok', detail: 'the @launchwrighthq packages come from npmjs.com and need no token' };
}

export function doctorCommand(ctx: CliContext): CommandSpec {
  return {
    name: 'doctor',
    summary: 'Show tool versions and the project root; check the land flow, Codex hook trust, stray state files, the .devbox.env mode, package auth and where the status app runs',
    async run() {
      const [pnpm, uv, docker] = await Promise.all([toolVersion('pnpm'), toolVersion('uv'), toolVersion('docker')]);
      const root = findProjectRoot(ctx.cwd);
      const lines = [`node ${process.version}`, `pnpm ${pnpm}`, `uv ${uv}`, `docker ${docker}`, `project ${root ?? 'none'}`];
      const checks: Check[] = [];
      if (root !== null) {
        checks.push(...(await landChecks(root)), await codexTrustCheck(root, ctx.home), await strayFilesCheck(root));
        checks.push(await devboxEnvCheck(root, mainCheckoutRoot(root)));
        checks.push(await statusAppCheck(root));
      }
      checks.push(await packagesCheck(root, ctx.home));
      for (const c of checks) lines.push(`${c.name} ${c.status}: ${c.detail}`);
      process.stdout.write(`${lines.join('\n')}\n`);
      return checks.some((c) => c.status === 'fail') ? 1 : 0;
    },
  };
}
