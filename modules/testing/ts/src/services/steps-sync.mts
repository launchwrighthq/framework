// `.devbox/steps` as `lw test targets sync` writes it: one runner step per folder with Vitest or
// pytest tests, and one step per `ci.gate` step. The part from the line `# devbox:custom` on
// belongs to the project. The devbox client README, "The steps of a gate", defines the format.
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';
import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { parse as parseToml } from 'smol-toml';
import type { DevboxStepAttributes, TestingConfig } from '../config.mts';
import { CLIENT_PACKAGE, shellWord } from '../drivers/target/devbox-client.mts';
import { workspacePackages } from '../vitest/services/projects.mts';
import type { TestServiceKind } from './dev-api.mts';
import { DEVBOX_STEPS, devboxSteps } from './devbox-selection.mts';
import { DEFAULT_TIERS, outsideFolders, type TestFile } from './plan.mts';
import { pythonMembers, repoPackages, repoTestFiles } from './repo.mts';
import { devboxInputs } from './step-inputs.mts';
import { configuredKinds, moduleManifests, servicesOf } from './test-services.mts';
import { vitestConfigOf } from './vitest-main-files.mts';

/** The line that starts the part of `.devbox/steps` that the project owns. */
export const CUSTOM_MARKER = '# devbox:custom';

const HEADER = [
  '# Written by lw test targets sync from the test folders, the module manifests and the project config.',
  '# Do not edit this part: lw test targets sync --check compares it. The project owns the lines from',
  '# the devbox:custom line on. Attributes of a generated step come from testing.targets.devbox.steps.',
  `# The format: node_modules/${CLIENT_PACKAGE}/README.md, "The steps of a gate".`,
];

/**
 * The services that one worker of a run owns by its worker number: a Redis database and a RabbitMQ
 * vhost. Two steps that run at once have the same worker numbers, so they run one after another.
 */
const WORKER_SERVICES: readonly TestServiceKind[] = ['redis', 'rabbitmq'];

/** The fields of a `ci.gate` step that a devbox step takes. The `ci` module owns the full schema. */
const gateSteps = z.array(z.looseObject({ name: z.string().min(1), cmd: z.string().min(1), when: z.array(z.string().min(1)).optional(), after: z.array(z.string().min(1)).optional() }));
export type GateStepInput = z.infer<typeof gateSteps>[number];

interface Step {
  name: string;
  command: string;
  after: string[];
  runner?: 'vitest' | 'pytest';
  /** The folder of the step from the project root. An empty string is the root. */
  dir?: string;
  inputs?: string[];
  /** The test services of a runner step. */
  services?: readonly TestServiceKind[];
}

function problem(message: string, context: Record<string, unknown> = {}): LaunchwrightError {
  return new LaunchwrightError('testing.targets', message, { context });
}

/** The steps of config `ci.gate`. An absent section gives none. */
export function gateStepsOf(ci: unknown): GateStepInput[] {
  const gate = typeof ci === 'object' && ci !== null ? (ci as { gate?: unknown }).gate : undefined;
  if (gate === undefined) return [];
  const parsed = gateSteps.safeParse(gate);
  if (!parsed.success) throw new LaunchwrightError('testing.targets', `ci.gate cannot become devbox steps: ${z.prettifyError(parsed.error)}`, { cause: parsed.error });
  return parsed.data;
}

/** `name` in the characters of a devbox step name. */
function stepName(name: string): string {
  const out = name.toLowerCase().replace(/[^a-z0-9:_-]+/g, '-').replace(/^[^a-z0-9]+|-+$/g, '');
  if (out === '') throw problem(`"${name}" gives no devbox step name. Use a letter or a digit in it.`, { name });
  return out;
}

const posix = (path: string): string => path.split(sep).join('/');

/** The module folder of a package folder `modules/<m>/ts` or `modules/<m>/py`, or null. */
function moduleOf(root: string, dir: string): string | null {
  const parent = dirname(dir);
  return ['ts', 'py'].includes(basename(dir)) && existsSync(join(root, parent, 'module.toml')) ? parent : null;
}

/** The short name of the package in `dir`: the module, else the package name without its scope. */
function labelOf(root: string, dir: string, npmName: string | undefined): string {
  const module = moduleOf(root, dir);
  if (module !== null) return stepName(basename(module));
  if (npmName !== undefined) return stepName(npmName.replace(/^@[^/]+\//, ''));
  const project = (parseToml(readFileSync(join(root, dir, 'pyproject.toml'), 'utf8')) as { project?: { name?: string } }).project;
  return stepName(project?.name ?? basename(dir));
}

/** The folder of `dirs` that holds `path` and lies deepest, or null. */
function ownerOf(path: string, dirs: readonly string[]): string | null {
  const holds = dirs.filter((dir) => dir === '' || path.startsWith(`${dir}/`));
  return holds.reduce<string | null>((best, dir) => (best === null || dir.length > best.length ? dir : best), null);
}

/** The folders of `dirs` that hold a file of `files`, in name order. Vitest runs only `<dir>/tests/<tier>/`. */
function foldersWith(files: readonly TestFile[], dirs: readonly string[], runner: TestFile['runner']): string[] {
  const out = new Set<string>();
  for (const file of files) {
    if (file.runner !== runner) continue;
    const owner = ownerOf(file.path, dirs);
    if (owner === null) continue;
    if (runner === 'pytest' || file.path.startsWith(`${owner === '' ? '' : `${owner}/`}tests/${file.tier}/`)) out.add(owner);
  }
  return [...out];
}

/** The runner steps: `ts:<package>` and `py:<package>`. */
function testSteps(root: string, cfg: TestingConfig): Step[] {
  const kept = outsideFolders(cfg.exclude);
  const files = repoTestFiles(root, repoPackages(root)).filter((f) => kept(f.path) && DEFAULT_TIERS.includes(f.tier));
  const npm = new Map(workspacePackages(root).map((p) => [posix(relative(root, p.dir)), p.name]));
  const python = pythonMembers(root).map((dir) => posix(relative(root, dir)));
  const installed = new Set<TestServiceKind>([...moduleManifests(root).flatMap(servicesOf), ...configuredKinds(cfg.services)]);
  const servicesAt = (dir: string, runner: TestFile['runner']): readonly TestServiceKind[] => {
    const module = moduleOf(root, dir);
    if (module !== null) return servicesOf(join(root, module, 'module.toml'));
    // A package outside a module has no list, and only integration tests get a real service.
    const integration = files.some((f) => f.runner === runner && f.tier === 'integration' && (dir === '' || f.path.startsWith(`${dir}/`)));
    return integration ? [...installed] : [];
  };
  const byName = (a: Step, b: Step): number => (a.name < b.name ? -1 : 1);
  const ts = foldersWith(files, [...npm.keys()], 'vitest').map((dir): Step => {
    const config = vitestConfigOf(root);
    if (config === null) throw problem(`${root} has Vitest tests and no vitest.config.mts. Add one that calls lwVitest of @launchwrighthq/testing/vitest.`, { root });
    const up = dir === '' ? '' : '../'.repeat(dir.split('/').length);
    const name = npm.get(dir) as string;
    const command = `${up}node_modules/.bin/vitest run --config ${up}${config} --project ${shellWord(`${name}:*`)}`;
    return { name: `ts:${labelOf(root, dir, name)}`, command, after: [], runner: 'vitest', dir, services: servicesAt(dir, 'vitest') };
  });
  const py = foldersWith(files, [...new Set([...python, ...npm.keys()])], 'pytest').map((dir): Step => {
    // From the root, pytest would also collect the tests of each package below it. A path word
    // would run beside the files that devbox selects, and testpaths counts only with no file.
    const command = `uv run --no-sync pytest${dir === '' ? ' -o testpaths=tests' : ''}`;
    return { name: `py:${labelOf(root, dir, npm.get(dir))}`, command, after: [], runner: 'pytest', dir, services: servicesAt(dir, 'pytest') };
  });
  return [...ts.sort(byName), ...py.sort(byName)];
}

/** `cmd` with the package binaries of the project on PATH, as a package script has them. */
function gateCommand(cmd: string): string {
  const text = cmd.trim();
  // One plain command that names its program by a path needs no PATH.
  if (/^[\w.-]*\/[\w./-]+(?: [\w./@:=,-]+)*$/.test(text)) return text;
  const line = /[\n\r]/.test(text) ? `eval $'${text.replace(/[\\']/g, '\\$&').replaceAll('\r', '\\r').replaceAll('\n', '\\n')}'` : text;
  return `export PATH="$PWD/node_modules/.bin:$PATH"; ${line}`;
}

/** One step per `ci.gate` step. Its `when` globs become `inputs=`. Without them, devbox traces the step. */
function checkSteps(gate: readonly GateStepInput[]): Step[] {
  return gate.map((g) => ({
    name: stepName(g.name),
    command: gateCommand(g.cmd),
    after: (g.after ?? []).map(stepName),
    ...(g.when === undefined ? {} : { inputs: devboxInputs(g.when) }),
  }));
}

/** The `ci.gate` steps of `gate` that `.devbox/steps` leaves out, so `devbox verify` does not run them. */
export function gateStepsHere<T extends { name: string }>(root: string, gate: readonly T[]): T[] {
  const held = new Set((devboxSteps(root) ?? []).map((step) => step.name));
  return gate.filter((step) => !held.has(stepName(step.name)));
}

/** The attributes of `targets.devbox.steps` for the step `name`. */
function attributesOf(name: string, entries: ReadonlyArray<[string, DevboxStepAttributes]>): DevboxStepAttributes {
  const out: DevboxStepAttributes = {};
  for (const [key, attributes] of entries) {
    if (key.endsWith('*') ? !name.startsWith(key.slice(0, -1)) : key !== name) continue;
    const after = [...(out.after ?? []), ...(attributes.after ?? [])];
    Object.assign(out, attributes, after.length > 0 ? { after } : {});
  }
  return out;
}

function line(step: Step, attributes: DevboxStepAttributes): string {
  const after = [...new Set([...step.after, ...(attributes.after ?? [])])];
  const words = [
    step.name,
    ...(after.length > 0 ? [`after=${after.join(',')}`] : []),
    ...(step.runner === undefined ? [] : [`runner=${step.runner}`, 'retry=1']),
    ...(attributes.memory === undefined ? [] : [`memory=${attributes.memory}`]),
    ...(attributes.workers === undefined ? [] : [`workers=${attributes.workers}`]),
    ...(step.dir ? [`dir=${step.dir}/`] : []),
    ...(step.inputs === undefined ? [] : [`inputs=${step.inputs.join(',')}`]),
  ];
  return `${words.join(' ')} -- ${attributes.prepare === undefined ? '' : `${attributes.prepare} && `}${step.command}`;
}

/** The step names of the lines of a steps file. A name with `{name}` (an `each=` line) stays as written. */
function namesIn(text: string): string[] {
  return text.split('\n').flatMap((l) => (/^\s*(?:#|$)/.test(l) ? [] : [l.trim().split(/\s+/)[0] as string]));
}

/** The generated lines, without the header. */
function generatedLines(root: string, cfg: TestingConfig, gate: readonly GateStepInput[]): string[] {
  const entries = Object.entries(cfg.targets.devbox?.steps ?? {});
  const tests = testSteps(root, cfg);
  const checks = checkSteps(gate);
  const steps = [...checks, ...tests];
  for (const [key] of entries) {
    if (steps.some((s) => (key.endsWith('*') ? s.name.startsWith(key.slice(0, -1)) : s.name === key))) continue;
    throw problem(`testing.targets.devbox.steps names ${key}, and no generated step has that name. Steps: ${steps.map((s) => s.name).join(', ')}.`, { step: key });
  }
  let before: string | null = null;
  for (const step of tests) {
    const services = attributesOf(step.name, entries).services ?? step.services ?? [];
    if (!services.some((kind) => WORKER_SERVICES.includes(kind))) continue;
    if (before !== null) step.after.push(before);
    before = step.name;
  }
  return steps.map((step) => line(step, attributesOf(step.name, entries)));
}

/** The custom part of a steps file, from its marker line on, or null without the marker. */
function customPart(text: string): string | null {
  const at = text.split('\n').findIndex((l) => l.trimEnd() === CUSTOM_MARKER);
  return at < 0 ? null : text.split('\n').slice(at).join('\n');
}

/**
 * The text of `.devbox/steps` for the project at `root`, with the custom part of `now`, the file on
 * disk. Null for a file that a person wrote whole: it has no header and no marker, so sync leaves it.
 */
export function syncSteps(root: string, cfg: TestingConfig, gate: readonly GateStepInput[], now: string | null): string | null {
  const custom = now === null ? `${CUSTOM_MARKER}\n` : customPart(now);
  if (custom === null) {
    if (!(now as string).startsWith(HEADER[0] as string)) return null;
    throw problem(`${DEVBOX_STEPS} lost its line "${CUSTOM_MARKER}", so sync cannot tell the lines of the project from its own. Put the line back above the first line of the project.`);
  }
  const lines = generatedLines(root, cfg, gate);
  const names = [...namesIn(lines.join('\n')), ...namesIn(custom)];
  const twice = [...new Set(names.filter((name, i) => names.indexOf(name) !== i))];
  if (twice.length > 0) throw problem(`${DEVBOX_STEPS} would name ${twice.join(', ')} twice. Rename the package, the ci.gate step or the line below ${CUSTOM_MARKER}.`, { steps: twice });
  return `${[...HEADER, ...lines].join('\n')}\n\n${custom}`;
}

async function current(root: string): Promise<string | null> {
  const file = join(root, DEVBOX_STEPS);
  return existsSync(file) ? readFile(file, 'utf8') : null;
}

/** `same` when the file holds what sync writes, `custom` when a person wrote the whole file, else `differs`. */
export async function compareSteps(root: string, cfg: TestingConfig, gate: readonly GateStepInput[]): Promise<'same' | 'custom' | 'differs'> {
  const now = await current(root);
  const want = syncSteps(root, cfg, gate, now);
  if (want === null) return 'custom';
  return want === now ? 'same' : 'differs';
}

/** True when the project has a generated `.devbox/steps` and sync would write another one. */
export async function staleSteps(root: string, cfg: TestingConfig, gate: readonly GateStepInput[]): Promise<boolean> {
  return existsSync(join(root, DEVBOX_STEPS)) && (await compareSteps(root, cfg, gate)) === 'differs';
}

/** Writes `.devbox/steps`. A file that a person wrote whole stays: `custom`. */
export async function writeSteps(root: string, cfg: TestingConfig, gate: readonly GateStepInput[]): Promise<'written' | 'same' | 'custom'> {
  const now = await current(root);
  const want = syncSteps(root, cfg, gate, now);
  if (want === null) return 'custom';
  if (want === now) return 'same';
  await mkdir(dirname(join(root, DEVBOX_STEPS)), { recursive: true });
  await writeFile(join(root, DEVBOX_STEPS), want);
  return 'written';
}
