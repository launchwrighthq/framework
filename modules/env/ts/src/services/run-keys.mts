// The key set of one deploy run: an operator env file, then the CI secrets JSON, then the shell.
// Pure: the caller reads the file and the shell. Nothing here prints or logs a value.
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** The variable that a CI job sets to the JSON of the repository secrets. */
export const CI_SECRETS_KEY = 'LW_CI_SECRETS';

/** Where the value of a key in a run key set comes from. */
export type RunKeySource = 'file' | 'ci' | 'shell';

export interface RunKeySet {
  /** Every value: the env file, the CI secrets, the shell, then the environment keys on top. */
  values: Record<string, string>;
  /** The source of each key of `values`. */
  sources: Record<string, RunKeySource>;
  /** The keys that the file or the CI secrets held with another value than the shell, sorted. */
  shellReplaced: string[];
  /** The keys that `<KEY>_<ENVIRONMENT>` replaced, sorted. */
  environmentReplaced: string[];
  /** The keys whose values a run masks: each key from the file or the CI secrets, and each key the shell replaced. */
  operatorKeys: string[];
}

export interface RunKeyInput {
  /** The values of the env file of the run. A missing file gives `{}`. */
  file: Record<string, string>;
  /** The shell env of the command. Its `LW_CI_SECRETS` is the JSON of the CI secrets. */
  shell: Readonly<Record<string, string | undefined>>;
  /** The environment of the run, for example `staging`. */
  environment: string;
}

// A PEM key that `ah env set` folded onto one line, with `\n` for each line break.
const FOLDED_PEM = /^-----BEGIN [A-Z0-9 ]+-----\\n[\s\S]*\\n-----END [A-Z0-9 ]+-----(\\n)?$/;

/** A value as a run uses it: a folded PEM key gets its line breaks back, any other value stays. */
export function unfoldValue(value: string): string {
  return FOLDED_PEM.test(value) ? value.replaceAll('\\n', '\n') : value;
}

/** The suffix of the environment keys of `environment`: upper case, with `-` as `_`. */
export function environmentSuffix(environment: string): string {
  return environment.toUpperCase().replaceAll('-', '_');
}

/**
 * The values of `LW_CI_SECRETS`: a JSON object of strings. Throws `env.ci-secrets.invalid`. The
 * error carries no cause, because a JSON parse message can quote the text, and the text holds secrets.
 */
export function parseCiSecrets(text: string): Record<string, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new LaunchwrightError('env.ci-secrets.invalid', `${CI_SECRETS_KEY} is not valid JSON`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new LaunchwrightError('env.ci-secrets.invalid', `${CI_SECRETS_KEY} must be a JSON object`);
  }
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value !== 'string') throw new LaunchwrightError('env.ci-secrets.invalid', `${CI_SECRETS_KEY} key ${key} is not a string`, { context: { key } });
    out[key] = value;
  }
  return out;
}

/**
 * The key set of a run. A later source wins. Then each `<KEY>_<SUFFIX>` of the environment
 * replaces `<KEY>`. `LW_CI_SECRETS` itself stays out of the set, so no child process gets it.
 */
export function runKeySet(input: RunKeyInput): RunKeySet {
  const ciText = input.shell[CI_SECRETS_KEY];
  const ci = ciText === undefined || ciText === '' ? {} : parseCiSecrets(ciText);
  const values: Record<string, string> = {};
  const sources: Record<string, RunKeySource> = {};
  const put = (from: Record<string, string | undefined>, source: RunKeySource): void => {
    for (const [key, value] of Object.entries(from)) {
      if (value === undefined || key === CI_SECRETS_KEY) continue;
      values[key] = unfoldValue(value);
      sources[key] = source;
    }
  };
  put(input.file, 'file');
  put(ci, 'ci');
  const shellReplaced = Object.keys(input.shell).filter((k) => k !== CI_SECRETS_KEY && Object.hasOwn(values, k) && input.shell[k] !== undefined && input.shell[k] !== values[k]);
  put(input.shell, 'shell');
  const suffix = `_${environmentSuffix(input.environment)}`;
  const environmentReplaced: string[] = [];
  for (const key of Object.keys(values)) {
    if (input.environment === '' || !key.endsWith(suffix) || key.length === suffix.length) continue;
    const base = key.slice(0, -suffix.length);
    values[base] = values[key] as string;
    sources[base] = sources[key] as RunKeySource;
    environmentReplaced.push(base);
  }
  const operatorKeys = Object.keys(values).filter((k) => sources[k] !== 'shell' || shellReplaced.includes(k));
  return { values, sources, shellReplaced: shellReplaced.sort(), environmentReplaced: environmentReplaced.sort(), operatorKeys: operatorKeys.sort() };
}
