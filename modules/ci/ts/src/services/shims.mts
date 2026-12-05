// The actions that `lw ci run` replaces with what they mean on this machine. Every other `uses:`
// fails the audit before a step runs, so a new action in a workflow is a clear refusal, never a
// step the local run skips in silence.
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, matchesGlob } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { RUN_LIMITS, type RunLimits } from '../config.mts';
import { capture, runProcess, whichIn } from './process.mts';

/** What a shim gets: the step's evaluated `with:` inputs, and where the run happens. */
export interface ShimCall {
  with: Record<string, string>;
  /** The temp workspace: `$GITHUB_WORKSPACE`. */
  workspace: string;
  /** The project root that `lw ci run` started in. */
  projectRoot: string;
  /** The env of the step: the run's base env with the job and step `env:`. A shim runs its tools with it. */
  env: NodeJS.ProcessEnv;
  /** `$RUNNER_TEMP`: a folder a shim may write to. */
  tempDir: string;
  log: (line: string) => void;
  /** The budgets of the tools a shim runs. Default: the defaults of config section `ci`. */
  limits?: RunLimits;
}

export interface ShimResult {
  outputs?: Record<string, string>;
}

export type Shim = (call: ShimCall) => Promise<ShimResult>;

const CHECKOUT_INPUTS = new Set(['fetch-depth', 'ref', 'submodules', 'persist-credentials', 'lfs']);
const SETUP_NODE_INPUTS = new Set(['node-version', 'cache', 'cache-dependency-path', 'registry-url']);

function refuseInputs(action: string, inputs: Record<string, string>, known: Set<string>): void {
  for (const k of Object.keys(inputs)) {
    if (!known.has(k)) throw new LaunchwrightError('ci.shim.input', `${action}: input ${k} has no local meaning`, { context: { action, input: k } });
  }
}

/**
 * `actions/checkout`: copies the project's tracked files and its untracked files that git does
 * not ignore into the workspace. So the run sees the working tree as it is now. A `ref` input
 * other than the current HEAD is refused.
 */
export const checkout: Shim = async (call) => {
  refuseInputs('actions/checkout', call.with, CHECKOUT_INPUTS);
  const root = call.projectRoot;
  if (call.with.ref) {
    const head = await capture('git', ['rev-parse', 'HEAD'], root, undefined, call.limits);
    const want = await capture('git', ['rev-parse', call.with.ref], root, undefined, call.limits);
    if (head !== want) throw new LaunchwrightError('ci.shim.checkout', `actions/checkout: ref ${call.with.ref} is not the current HEAD; check it out first`);
  }
  const listed = await capture('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], root, undefined, call.limits);
  const files = listed.split('\0').filter(Boolean);
  for (const file of files) {
    const to = join(call.workspace, file);
    await mkdir(dirname(to), { recursive: true });
    await cp(join(root, file), to, { force: true, errorOnExist: false, verbatimSymlinks: true }).catch((err: NodeJS.ErrnoException) => {
      // A tracked file that the working tree deleted: git lists it, the copy finds nothing.
      if (err.code !== 'ENOENT') throw new LaunchwrightError('ci.shim.checkout', `actions/checkout: cannot copy ${file}`, { cause: err });
    });
  }
  call.log(`  checkout: copied ${files.length} files into the workspace`);
  return {};
};

/** `actions/setup-node`: checks that this Node has the major version the step asks for. */
export const setupNode: Shim = async (call) => {
  refuseInputs('actions/setup-node', call.with, SETUP_NODE_INPUTS);
  const want = call.with['node-version'];
  if (!want) throw new LaunchwrightError('ci.shim.input', 'actions/setup-node: node-version is required here');
  const have = process.versions.node;
  const wantMajor = want.replace(/^v/, '').split('.')[0];
  if (have.split('.')[0] !== wantMajor) {
    throw new LaunchwrightError('ci.shim.node', `actions/setup-node: node ${want} required, this machine has ${have}`, { context: { want, have } });
  }
  return { outputs: { 'node-version': `v${have}` } };
};

const UPLOAD_INPUTS = new Set(['name', 'path', 'if-no-files-found']);
const DOWNLOAD_INPUTS = new Set(['name', 'pattern', 'path', 'merge-multiple']);

/** The artifact store of one local run: a folder per artifact next to the workspace. */
function artifactsDir(workspace: string): string {
  return join(workspace, '..', 'artifacts');
}

/**
 * `actions/upload-artifact`: copies `path` (a file or a folder, from the workspace) into the
 * artifact `name` of this run. A missing path fails with `if-no-files-found: error`.
 */
export const uploadArtifact: Shim = async (call) => {
  refuseInputs('actions/upload-artifact', call.with, UPLOAD_INPUTS);
  const name = call.with.name || 'artifact';
  const path = call.with.path;
  if (!path) throw new LaunchwrightError('ci.shim.input', 'actions/upload-artifact: path is required');
  const from = join(call.workspace, path);
  const to = join(artifactsDir(call.workspace), name);
  if (!existsSync(from)) {
    const message = `actions/upload-artifact: ${path} holds no file`;
    if (call.with['if-no-files-found'] === 'error') throw new LaunchwrightError('ci.shim.artifact', message, { context: { name, path } });
    if (call.with['if-no-files-found'] !== 'ignore') call.log(`  ${message}`);
    return {};
  }
  await rm(to, { recursive: true, force: true });
  await mkdir(to, { recursive: true });
  const isDir = (await stat(from)).isDirectory();
  await cp(from, isDir ? to : join(to, basename(from)), { recursive: true });
  call.log(`  upload-artifact: ${path} as ${name}`);
  return {};
};

/**
 * `actions/download-artifact`: copies the artifact `name`, or each artifact that matches
 * `pattern`, into `path`. Without `merge-multiple: true`, each pattern match gets its own folder.
 */
export const downloadArtifact: Shim = async (call) => {
  refuseInputs('actions/download-artifact', call.with, DOWNLOAD_INPUTS);
  const store = artifactsDir(call.workspace);
  const target = join(call.workspace, call.with.path || '.');
  const all = existsSync(store) ? (await readdir(store)).sort() : [];
  const { name, pattern } = call.with;
  const picked = name ? all.filter((a) => a === name) : all.filter((a) => matchesGlob(a, pattern || '*'));
  if (picked.length === 0) throw new LaunchwrightError('ci.shim.artifact', `actions/download-artifact: no artifact matches ${name || pattern || '*'}`);
  const ownFolder = !name && call.with['merge-multiple'] !== 'true';
  for (const artifact of picked) {
    const to = ownFolder ? join(target, artifact) : target;
    await mkdir(to, { recursive: true });
    await cp(join(store, artifact), to, { recursive: true });
  }
  call.log(`  download-artifact: ${picked.join(', ')} into ${call.with.path || '.'}`);
  return {};
};

/** `astral-sh/setup-uv`: checks that `uv` runs on this machine. It takes no input here. */
export const setupUv: Shim = async (call) => {
  refuseInputs('astral-sh/setup-uv', call.with, new Set());
  const version = await capture('uv', ['--version'], call.projectRoot, undefined, call.limits).catch((cause: unknown) => {
    throw new LaunchwrightError('ci.shim.uv', 'astral-sh/setup-uv: uv is not on PATH here; install uv', { cause });
  });
  call.log(`  setup-uv: ${version.trim()}`);
  return {};
};

/** `docker/setup-buildx-action`: checks that `docker buildx` runs on this machine. It takes no input here. */
export const setupBuildx: Shim = async (call) => {
  refuseInputs('docker/setup-buildx-action', call.with, new Set());
  const version = await capture('docker', ['buildx', 'version'], call.workspace, call.env, call.limits).catch((cause: unknown) => {
    throw new LaunchwrightError('ci.shim.docker', 'docker/setup-buildx-action: docker buildx does not run here; install the buildx plugin', { cause });
  });
  call.log(`  setup-buildx: ${version.trim().split('\n')[0]}`);
  return {};
};

const BUILD_INPUTS = new Set(['context', 'file', 'platforms', 'push', 'load', 'provenance', 'tags', 'labels', 'build-args', 'target', 'cache-from', 'cache-to']);

/** The lines of a multi-line action input, without blanks. */
function listInput(value: string | undefined): string[] {
  return (value ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

/**
 * The `docker buildx build` arguments of a `docker/build-push-action` step. A `type=gha` cache has
 * no service on this machine, so the step builds without it and says so.
 */
export function buildArgs(inputs: Record<string, string>, metadataFile: string, log: (line: string) => void): string[] {
  const args = ['buildx', 'build', '--metadata-file', metadataFile];
  if (inputs.file) args.push('--file', inputs.file);
  if (inputs.platforms) args.push('--platform', inputs.platforms);
  if (inputs.target) args.push('--target', inputs.target);
  if (inputs.provenance) args.push(`--provenance=${inputs.provenance}`);
  if (inputs.push === 'true') args.push('--push');
  if (inputs.load === 'true') args.push('--load');
  for (const tag of listInput(inputs.tags?.replaceAll(',', '\n'))) args.push('--tag', tag);
  for (const label of listInput(inputs.labels)) args.push('--label', label);
  for (const arg of listInput(inputs['build-args'])) args.push('--build-arg', arg);
  for (const flag of ['cache-from', 'cache-to'] as const) {
    for (const value of listInput(inputs[flag])) {
      if (/\btype=gha\b/.test(value)) log(`  --${flag} ${value}: no Actions cache on this machine, the build runs without it`);
      else args.push(`--${flag}`, value);
    }
  }
  args.push(inputs.context || '.');
  return args;
}

/**
 * `docker/build-push-action`: runs `docker buildx build` in the workspace with the step's inputs.
 * The outputs `digest`, `imageid` and `metadata` come from the build's metadata file. A pushed
 * build without a digest fails the step.
 */
export const buildPush: Shim = async (call) => {
  refuseInputs('docker/build-push-action', call.with, BUILD_INPUTS);
  await mkdir(call.tempDir, { recursive: true });
  const metadataFile = join(await mkdtemp(join(call.tempDir, 'buildx-')), 'metadata.json');
  const limits = call.limits ?? RUN_LIMITS;
  const r = await runProcess(whichIn('docker', call.env), buildArgs(call.with, metadataFile, call.log), {
    cwd: call.workspace,
    env: call.env,
    onLine: (l) => call.log(`     ${l}`),
    timeoutMs: limits.buildTimeoutMs,
    killGraceMs: limits.killGraceMs,
  });
  if (r.timedOut) throw new LaunchwrightError('ci.shim.docker', `docker/build-push-action: docker buildx build ran past ${limits.buildTimeoutMs / 60_000} minutes and was killed`);
  if (r.code !== 0) throw new LaunchwrightError('ci.shim.docker', `docker/build-push-action: docker buildx build exited ${r.code}`, { context: { code: r.code } });
  let metadata: Record<string, unknown>;
  try {
    metadata = JSON.parse(await readFile(metadataFile, 'utf8')) as Record<string, unknown>;
  } catch (cause) {
    throw new LaunchwrightError('ci.shim.docker', 'docker/build-push-action: buildx wrote no readable metadata file', { cause });
  }
  const digest = typeof metadata['containerimage.digest'] === 'string' ? metadata['containerimage.digest'] : '';
  if (call.with.push === 'true' && !digest) throw new LaunchwrightError('ci.shim.docker', 'docker/build-push-action: buildx reported no containerimage.digest for a pushed build');
  const imageid = typeof metadata['containerimage.config.digest'] === 'string' ? metadata['containerimage.config.digest'] : '';
  call.log(`  build-push: ${digest || 'no digest (not pushed)'}`);
  return { outputs: { digest, imageid, metadata: JSON.stringify(metadata) } };
};

const TERRAFORM_INPUTS = new Set(['terraform_version', 'terraform_wrapper']);

/**
 * `hashicorp/setup-terraform`: checks that this machine's `terraform` has the exact
 * `terraform_version`, so a local run writes state that CI can read. The wrapper is not emulated:
 * the step needs `terraform_wrapper: false`.
 */
export const setupTerraform: Shim = async (call) => {
  refuseInputs('hashicorp/setup-terraform', call.with, TERRAFORM_INPUTS);
  const want = call.with.terraform_version;
  if (!want) throw new LaunchwrightError('ci.shim.input', 'hashicorp/setup-terraform: terraform_version is required here, so a local run pins the version CI runs');
  if (call.with.terraform_wrapper !== 'false') throw new LaunchwrightError('ci.shim.input', 'hashicorp/setup-terraform: the wrapper is not emulated here; set terraform_wrapper: false');
  const text = await capture('terraform', ['version', '-json'], call.workspace, call.env, call.limits).catch((cause: unknown) => {
    throw new LaunchwrightError('ci.shim.terraform', 'hashicorp/setup-terraform: terraform is not on PATH here', { cause });
  });
  let have: unknown;
  try {
    have = (JSON.parse(text) as { terraform_version?: unknown }).terraform_version;
  } catch (cause) {
    throw new LaunchwrightError('ci.shim.terraform', 'hashicorp/setup-terraform: terraform version -json printed no JSON', { cause });
  }
  if (have !== want.replace(/^v/, '')) {
    throw new LaunchwrightError('ci.shim.terraform', `hashicorp/setup-terraform: terraform ${want} required, this machine has ${String(have)}`, { context: { want, have } });
  }
  call.log(`  setup-terraform: ${String(have)}`);
  return {};
};

/** The shims by action name, without a ref. */
export const SHIMS: Readonly<Record<string, Shim>> = {
  'actions/checkout': checkout,
  'actions/setup-node': setupNode,
  'astral-sh/setup-uv': setupUv,
  'actions/upload-artifact': uploadArtifact,
  'actions/download-artifact': downloadArtifact,
  'docker/setup-buildx-action': setupBuildx,
  'docker/build-push-action': buildPush,
  'hashicorp/setup-terraform': setupTerraform,
};
