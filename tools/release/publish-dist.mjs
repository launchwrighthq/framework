#!/usr/bin/env node
// The publish half of a framework release: it publishes each npm tarball of dist/release/tarballs
// to npmjs.com and makes the GitHub release with the wheels, the npm tarballs, their SHA256SUMS
// and dist/release/release-notes.md.
// It imports node built-ins only, so the publish job of publish.yml runs it with no dependency
// install and no cache. tools/release/publish.mts packs, then calls the same functions.
//   node tools/release/publish-dist.mjs v<X.Y.Z> [--dry-run]
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const REGISTRY = 'https://registry.npmjs.org/';

/** GitHub sets it in a job with `id-token: write`. npm then publishes through trusted publishing. */
export const OIDC_VARIABLE = 'ACTIONS_ID_TOKEN_REQUEST_URL';

/** The limit of one step, such as a CLI build, the pack or one npm publish. The gate has none. */
export const STEP_TIMEOUT_MS = 1_800_000;

/** The `timeoutMs` of the land gate: it runs every gate step, as long as the gate takes. */
export const NO_TIMEOUT = 'none';

export const ROOT = fileURLToPath(new URL('../..', import.meta.url));

const USAGE = 'usage: node tools/release/publish-dist.mjs v<X.Y.Z> [--dry-run]';

/** A failed publish step. `code` matches the `release.publish` errors of publish.mts. */
export class PublishError extends Error {
  constructor(message, { cause, context, code = 'release.publish' } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'PublishError';
    this.code = code;
    if (context !== undefined) this.context = context;
  }
}

/** Runs one step and gives its trimmed stdout. Throws `release.publish` on a nonzero exit. */
export function must(o, label, cmd, args, opts = {}) {
  const r = o.run(cmd, args, opts);
  if (r.status !== 0) throw new PublishError(`${label} failed: ${cmd} ${args.join(' ')} exited with ${r.status}`, { context: { step: label } });
  return r.stdout.trim();
}

/** GH_TOKEN, else the token of the gh login. */
export function githubToken(o) {
  const env = (o.env ?? process.env).GH_TOKEN;
  if (env !== undefined && env !== '') return env;
  const r = o.run('gh', ['auth', 'token'], { quiet: true });
  if (r.status !== 0 || r.stdout.trim() === '') throw new PublishError('no GH_TOKEN and no gh login; run gh auth login');
  return r.stdout.trim();
}

/** The npm config of the machine holds a login for npmjs.com, or the job has an OIDC token. */
export function checkNpmLogin(o) {
  // npm trades the OIDC token for a publish token at each publish only, so whoami fails here.
  if ((o.env ?? process.env)[OIDC_VARIABLE]) return;
  if (o.run('npm', ['whoami', '--registry', REGISTRY], { quiet: true }).status !== 0) {
    throw new PublishError(`npm has no login for ${REGISTRY}; run npm login`);
  }
}

/** Publishes each tarball whose version the registry lacks. A tarball of another version than the tag stops the publish. */
export function publishTarballs(o, dist) {
  const tarballs = join(dist, 'tarballs');
  const version = o.tag.slice(1);
  for (const file of readdirSync(tarballs).filter((f) => f.endsWith('.tgz')).sort()) {
    const tarball = join(tarballs, file);
    const pkg = JSON.parse(must(o, 'read tarball', 'tar', ['-xzOf', tarball, 'package/package.json']));
    const spec = `${pkg.name}@${pkg.version}`;
    if (pkg.version !== version) throw new PublishError(`${file} holds ${spec}, not version ${version} of tag ${o.tag}`);
    // npm view exits 0 with no output for a version that a known package lacks.
    const held = o.run('npm', ['view', spec, 'version', '--registry', REGISTRY], { quiet: true });
    if (held.status === 0 && held.stdout.trim() === pkg.version) {
      o.out(`skip ${spec}: the registry holds it`);
      continue;
    }
    if (o.dryRun) o.out(`would publish ${spec}`);
    else must(o, `publish ${spec}`, 'npm', ['publish', tarball, '--registry', REGISTRY, '--access', 'public']);
  }
}

/** The files of a folder that end in `ext`, sorted, as paths. */
const filesOf = (dir, ext) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(ext)).sort().map((f) => join(dir, f)) : []);

/**
 * Writes `<dist>/SHA256SUMS` for the files, in the format of `sha256sum`, so a project that vendors
 * a tarball or a wheel checks it with `sha256sum -c`.
 */
function writeSums(dist, files) {
  const file = join(dist, 'SHA256SUMS');
  writeFileSync(file, files.map((f) => `${createHash('sha256').update(readFileSync(f)).digest('hex')}  ${basename(f)}\n`).join(''));
  return file;
}

/**
 * Makes the GitHub release of the tag with the wheels, the npm tarballs, their SHA256SUMS and the
 * notes, unless it exists. A project that vendors the npm packages takes the tarballs from there.
 */
export function githubRelease(o, dist, notes) {
  const auth = { GH_TOKEN: githubToken(o) };
  if (o.run('gh', ['release', 'view', o.tag], { env: auth, quiet: true }).status === 0) {
    o.out(`skip the GitHub release: ${o.tag} exists`);
    return;
  }
  const wheels = filesOf(join(dist, 'wheels'), '.whl');
  const tarballs = filesOf(join(dist, 'tarballs'), '.tgz');
  if (o.dryRun) {
    o.out(`would create the GitHub release ${o.tag} with ${wheels.length} wheels and ${tarballs.length} npm tarballs`);
    return;
  }
  const files = [...wheels, ...tarballs];
  must(o, 'GitHub release', 'gh', ['release', 'create', o.tag, ...files, writeSums(dist, files), '--title', o.tag, '--notes-file', notes, '--verify-tag'], { env: auth });
}

/** Publishes the packed release in `dist`: the npm tarballs, then the GitHub release. */
export function publishDist(o, dist = join(o.root, 'dist', 'release')) {
  if (!o.dryRun) checkNpmLogin(o);
  publishTarballs(o, dist);
  githubRelease(o, dist, join(dist, 'release-notes.md'));
}

/** The runner of a real publish: output passes through, except for a quiet call. */
export function shell(cmd, args, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? STEP_TIMEOUT_MS;
  const limit = timeoutMs === NO_TIMEOUT ? {} : { timeout: timeoutMs, killSignal: 'SIGKILL' };
  const r = spawnSync(cmd, [...args], { cwd: ROOT, env: { ...process.env, ...opts.env }, encoding: 'utf8', stdio: ['ignore', 'pipe', opts.quiet ? 'ignore' : 'inherit'], ...limit });
  if (r.error?.code === 'ETIMEDOUT') {
    throw new PublishError(`${cmd} ${args.join(' ')} ran longer than ${String(timeoutMs)} ms and was stopped`, { cause: r.error, context: { timeoutMs } });
  }
  if (r.error) throw new PublishError(`cannot run ${cmd}`, { cause: r.error });
  const stdout = String(r.stdout ?? '');
  if (!opts.quiet && cmd !== 'git' && cmd !== 'tar') process.stdout.write(stdout);
  return { status: r.status ?? 1, stdout };
}

/** The arguments of the command line. Throws `release.usage`. */
export function distArgs(argv) {
  const flags = argv.filter((a) => a.startsWith('-'));
  const words = argv.filter((a) => !a.startsWith('-'));
  const unknown = flags.find((f) => f !== '--dry-run');
  if (unknown !== undefined) throw new PublishError(`unknown option ${unknown}; ${USAGE}`, { code: 'release.usage' });
  if (words.length !== 1 || !/^v\d+\.\d+\.\d+$/.test(words[0] ?? '')) throw new PublishError(USAGE, { code: 'release.usage' });
  return { tag: words[0], dryRun: flags.includes('--dry-run') };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const o = { ...distArgs(process.argv.slice(2)), root: ROOT, run: shell, out: (line) => process.stdout.write(`${line}\n`) };
    publishDist(o);
    o.out(`${o.dryRun ? 'checked' : 'published'} ${o.tag}`);
  } catch (err) {
    if (!(err instanceof PublishError)) throw err;
    process.stderr.write(`publish-dist: ${err.code}: ${err.message}\n`);
    process.exitCode = err.code === 'release.usage' ? 2 : 1;
  }
}
