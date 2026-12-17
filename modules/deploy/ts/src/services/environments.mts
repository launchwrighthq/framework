// `deploy/environments.toml`: the ordered steps, targets, branch and CI runner of each environment.
import { readFile } from 'node:fs/promises';
import { LaunchwrightError, messageOf, z } from '@launchwrighthq/kernel';
import { parse as parseToml } from 'smol-toml';

/** The default environments file, relative to the project root. */
export const ENVIRONMENTS_FILE = 'deploy/environments.toml';

const NAME = /^[a-z0-9][a-z0-9-]*$/;

const stepEntry = z.looseObject({
  kind: z.string().regex(NAME),
  name: z.string().regex(NAME).optional(),
  /** Target names of the environment that the step runs over. Absent: every target. */
  targets: z.array(z.string().regex(NAME)).min(1).optional(),
});

const environmentEntry = z.strictObject({
  /** The CI trigger, and the origin branch of the commit rule. */
  branch: z.string().min(1).optional(),
  /** `github` or a `ubicloud-*` label. */
  runner: z.string().regex(/^(github|ubicloud-[a-z0-9-]+)$/, 'must be github or a ubicloud-* label').optional(),
  /** Target names of `deploy/targets.toml`, in release order. */
  targets: z.array(z.string().regex(NAME)).optional(),
  steps: z.array(stepEntry).optional(),
  /** The environment whose steps, targets and runner this one copies. */
  extends: z.string().regex(NAME).optional(),
});

type EnvironmentEntry = z.infer<typeof environmentEntry>;

/** One step of an environment: its kind, its unique name and its own settings. */
export interface StepEntry {
  kind: string;
  /** The `name` of the entry, else its kind. */
  name: string;
  /** The settings of the step factory, without `kind`, `name` and `targets`. */
  settings: Record<string, unknown>;
  /** The targets the step runs over, in the environment order. Absent: every target of the environment. */
  targets?: string[];
}

/** One environment after `extends`. */
export interface Environment {
  name: string;
  branch?: string;
  runner: string;
  targets: string[];
  steps: StepEntry[];
}

export interface EnvironmentsFile {
  path: string;
  environments: Record<string, Environment>;
}

function invalid(path: string, where: string, message: string, context: Record<string, unknown> = {}): LaunchwrightError {
  return new LaunchwrightError('deploy.environments.invalid', `${path}: ${where}: ${message}`, { context: { file: path, ...context } });
}

/** The raw entries by name. Throws `deploy.environments.invalid` that names the file, the environment and the field. */
function entries(raw: unknown, path: string): Record<string, EnvironmentEntry> {
  const top = z.strictObject({ environments: z.record(z.string(), z.unknown()) }).safeParse(raw);
  if (!top.success) throw invalid(path, 'top level', 'the file holds one table, [environments.<name>]');
  const out: Record<string, EnvironmentEntry> = {};
  for (const [name, value] of Object.entries(top.data.environments)) {
    if (!NAME.test(name)) throw invalid(path, `environments.${name}`, 'an environment name is lower case letters, digits and -', { environment: name });
    const parsed = environmentEntry.safeParse(value);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue?.path.map(String).join('.') || (issue?.code === 'unrecognized_keys' ? issue.keys.join(', ') : '');
      throw invalid(path, `environments.${name}${field ? `.${field}` : ''}`, issue?.message ?? 'invalid', { environment: name, field });
    }
    out[name] = parsed.data;
  }
  if (Object.keys(out).length === 0) throw invalid(path, 'environments', 'the file names no environment');
  return out;
}

/** The fields of `name` with the fields of each environment it extends below them. */
function flatten(all: Record<string, EnvironmentEntry>, name: string, path: string, chain: string[] = []): EnvironmentEntry {
  const own = all[name] as EnvironmentEntry;
  if (own.extends === undefined) return own;
  if (chain.includes(own.extends) || own.extends === name) {
    throw invalid(path, `environments.${name}.extends`, `forms a cycle: ${[...chain, name, own.extends].join(' -> ')}`, { environment: name, field: 'extends' });
  }
  if (!Object.hasOwn(all, own.extends)) {
    throw invalid(path, `environments.${name}.extends`, `names ${own.extends}, which is not an environment (known: ${Object.keys(all).join(', ')})`, { environment: name, field: 'extends' });
  }
  const base = flatten(all, own.extends, path, [...chain, name]);
  // The branch never comes from the base: two environments on one branch would deploy one push twice.
  const copied: EnvironmentEntry = { ...base };
  delete copied.branch;
  return { ...copied, ...own };
}

/** The targets of a step entry in the environment order. Throws `deploy.step.targets` for a name that the environment lacks. */
function stepTargets(path: string, environment: string, step: string, scope: readonly string[], targets: readonly string[]): string[] {
  const unknown = scope.filter((t) => !targets.includes(t));
  if (unknown.length > 0) {
    throw new LaunchwrightError('deploy.step.targets', `${path}: environment ${environment} step ${step} names targets ${unknown.join(', ')}, which the environment lacks (targets: ${targets.join(', ') || 'none'})`, {
      context: { file: path, environment, step, unknown },
    });
  }
  return targets.filter((t) => scope.includes(t));
}

/** Throws `deploy.environments.migrate` for a `migrate` step beside a release step with a `migrate` table: two runs of one migration. */
function checkOneMigration(path: string, environment: string, steps: readonly StepEntry[]): void {
  const step = steps.find((s) => s.kind === 'migrate');
  const release = steps.find((s) => s.kind === 'release' && s.settings.migrate !== undefined);
  if (step === undefined || release === undefined) return;
  throw new LaunchwrightError(
    'deploy.environments.migrate',
    `${path}: environment ${environment} runs migrations twice: step ${step.name} and the migrate table of step ${release.name}. Keep one of them.`,
    { context: { file: path, environment, steps: [step.name, release.name] } },
  );
}

function resolveEnvironment(all: Record<string, EnvironmentEntry>, name: string, path: string): Environment {
  const flat = flatten(all, name, path);
  const steps: StepEntry[] = [];
  const seen = new Set<string>();
  const targets = flat.targets ?? [];
  for (const [i, entry] of (flat.steps ?? []).entries()) {
    const { kind, name: given, targets: scope, ...settings } = entry;
    const stepName = given ?? kind;
    if (seen.has(stepName)) {
      throw invalid(path, `environments.${name}.steps.${i}.name`, `step name ${stepName} is taken; give each step of one kind its own name`, { environment: name, field: `steps.${i}.name` });
    }
    seen.add(stepName);
    steps.push({ kind, name: stepName, settings, ...(scope ? { targets: stepTargets(path, name, stepName, scope, targets) } : {}) });
  }
  if (steps.length === 0) throw invalid(path, `environments.${name}.steps`, 'the environment has no step', { environment: name, field: 'steps' });
  checkOneMigration(path, name, steps);
  return { name, ...(flat.branch !== undefined ? { branch: flat.branch } : {}), runner: flat.runner ?? 'github', targets: flat.targets ?? [], steps };
}

/** The environments of a file text. Throws `deploy.environments.invalid`. */
export function parseEnvironments(text: string, path = ENVIRONMENTS_FILE): EnvironmentsFile {
  let raw: unknown;
  try {
    raw = parseToml(text);
  } catch (cause) {
    throw new LaunchwrightError('deploy.environments.invalid', `${path} is not valid TOML: ${messageOf(cause).split('\n')[0]}`, { cause, context: { file: path } });
  }
  const all = entries(raw, path);
  const environments: Record<string, Environment> = {};
  for (const name of Object.keys(all)) environments[name] = resolveEnvironment(all, name, path);
  return { path, environments };
}

/** Reads and parses the environments file. Throws `deploy.environments.missing` when it is absent. */
export async function loadEnvironments(path: string): Promise<EnvironmentsFile> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new LaunchwrightError('deploy.environments.missing', `no environments file at ${path}. Create it with one [environments.<name>] table.`, { cause, context: { file: path } });
    }
    throw new LaunchwrightError('deploy.environments.read', `cannot read ${path}: ${messageOf(cause)}`, { cause, context: { file: path } });
  }
  return parseEnvironments(text, path);
}

/** One environment of the file. Throws `deploy.environments.unknown` that names the known ones. */
export function pickEnvironment(file: EnvironmentsFile, name: string): Environment {
  const env = Object.hasOwn(file.environments, name) ? file.environments[name] : undefined;
  if (env === undefined) {
    throw new LaunchwrightError('deploy.environments.unknown', `${file.path} has no environment ${name} (known: ${Object.keys(file.environments).join(', ')})`, { context: { file: file.path, environment: name } });
  }
  return env;
}
