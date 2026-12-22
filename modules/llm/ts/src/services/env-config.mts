// The flat env grammar: an `LlmConfig` from `LLM_<NAME>_<FIELD>` and `LLM_TASK_<TASK>` keys, so a
// project without the config file keeps its LLM settings in env keys.
import { holdsEnvMarker, LaunchwrightError } from '@launchwrighthq/kernel';
import { type LlmConfig, llmConfig } from '../config.mts';
import { OPENAI_BASE_URL } from '../drivers/chat/openai.mts';
import { KNOWN_HOSTS } from '../drivers/chat/openai-compatible.mts';
import { normalizeChain, parseChain } from './routing.mts';

type Env = Readonly<Record<string, string | undefined>>;

/** Reads an API key from `env` by its reference, the env key of that name. An empty value is no key. */
export function envKeys(env: Env): (ref: string) => Promise<string | undefined> {
  return async (ref) => {
    const value = env[ref];
    return value === undefined || value === '' ? undefined : value;
  };
}

/** The driver and base URL of a known profile name, for a profile whose env sets none. */
export const LLM_PRESETS: Readonly<Record<string, { driver: string; baseUrl?: string }>> = Object.freeze({
  anthropic: { driver: 'anthropic' },
  openai: { driver: 'openai', baseUrl: OPENAI_BASE_URL },
  deepseek: { driver: 'openai-compatible', baseUrl: KNOWN_HOSTS['deepseek'] as string },
  groq: { driver: 'openai-compatible', baseUrl: KNOWN_HOSTS['groq'] as string },
  openrouter: { driver: 'openai-compatible', baseUrl: KNOWN_HOSTS['openrouter'] as string },
  local: { driver: 'openai-compatible' },
});

/** Env field suffix to profile field, longest suffix first so `_DEFAULT_MODEL` is not read as `_MODEL`. */
const FIELDS: ReadonlyArray<readonly [string, string]> = [
  ['DEFAULT_MODEL', 'model'],
  ['MAX_TOKENS', 'maxTokens'],
  ['TIMEOUT_MS', 'timeoutMs'],
  ['BASE_URL', 'baseUrl'],
  ['API_KEY', 'keyRef'],
  ['DRIVER', 'driver'],
  ['MODEL', 'model'],
];
/**
 * The profile fields that declare a profile. `_TIMEOUT_MS` alone declares
 * none, so a project key such as `LLM_REQUEST_TIMEOUT_MS` is no profile `request`.
 */
const DECLARING: ReadonlySet<string> = new Set(['keyRef', 'baseUrl', 'model', 'driver', 'maxTokens']);
const NUMBERS: ReadonlySet<string> = new Set(['maxTokens', 'timeoutMs']);
const NAME = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;

export interface LlmEnvOptions {
  /** The key prefix. Default `LLM`. */
  prefix?: string;
}

function fail(key: string, reason: string): never {
  throw new LaunchwrightError('llm.env.invalid', `The env key "${key}" ${reason}.`, { context: { key } });
}

/** The profile name and field of `rest`, the part of a key after the prefix. Undefined for a key of no field. */
function fieldOf(rest: string): { name: string; field: string } | undefined {
  for (const [suffix, field] of FIELDS) {
    if (!rest.endsWith(`_${suffix}`)) continue;
    const name = rest.slice(0, -suffix.length - 1);
    if (NAME.test(name)) return { name, field };
  }
  return undefined;
}

/**
 * The driver of a profile. `_DRIVER` names an API dialect, `anthropic` or
 * `openai`: the OpenAI dialect is the `openai` driver for profile `openai` and `openai-compatible`
 * for every other name. Without `_DRIVER`, or with another value, the preset of the name decides.
 */
function driverOf(name: string, dialect: string | undefined): string {
  if (dialect === 'anthropic') return 'anthropic';
  if (dialect === 'openai') return name === 'openai' ? 'openai' : 'openai-compatible';
  return LLM_PRESETS[name]?.driver ?? 'openai-compatible';
}

/**
 * A profile of the config from the env fields of one name and its preset. The base URL comes
 * from `_BASE_URL`, else from the preset of the name, whatever the driver. The key reference is
 * always `<prefix>_<NAME>_API_KEY`, so a profile whose key is not set fails before a request.
 */
function profileOf(name: string, keyRef: string, fields: Record<string, string>): Record<string, string> {
  const { model, driver: dialect, baseUrl: url, ...rest } = fields;
  const baseUrl = url ?? LLM_PRESETS[name]?.baseUrl;
  return { ...rest, driver: driverOf(name, dialect?.toLowerCase()), keyRef, ...(baseUrl ? { baseUrl } : {}), ...(model ? { defaultModel: model } : {}) };
}

/** The contract chain of the env chain `value` of `key`. Throws `llm.env.invalid` naming `key`. */
function chainOf(key: string, value: string): string {
  try {
    const chain = normalizeChain(value);
    parseChain(chain);
    return chain;
  } catch (cause) {
    const reason = cause instanceof LaunchwrightError && typeof cause.context['reason'] === 'string' ? cause.context['reason'] : String(cause);
    throw new LaunchwrightError('llm.env.invalid', `The env key "${key}" gives the chain "${value}", which is invalid: ${reason}.`, { cause, context: { key } });
  }
}

/**
 * Builds an `LlmConfig` from the `LLM_*` keys of `env`, the flat env grammar:
 * - `LLM_<NAME>_API_KEY`, `_BASE_URL`, `_MODEL` (or `_DEFAULT_MODEL`), `_DRIVER` and `_MAX_TOKENS`
 *   declare profile `<name>`. The key reference is the env key `LLM_<NAME>_API_KEY`.
 * - `_TIMEOUT_MS` sets the timeout of a declared profile. A name with no declaring key is no profile.
 * - `_DRIVER` is the dialect, `anthropic` or `openai` (see `driverOf`). A name of `LLM_PRESETS`
 *   gets its driver without `_DRIVER`, and its base URL without `_BASE_URL`. Another name is
 *   `openai-compatible`.
 * - `LLM_TASK_<TASK>` routes task `<task>` in lower case; `LLM_TASK_FALLBACK` routes every other task.
 *   Without it, the fallback is profile `default`, else `anthropic`, else the first profile, when
 *   that profile has an API key. Chains go through `normalizeChain`.
 * - A link of a profile without an API key is left out of its chain. When no link has a key, the
 *   chain stays, and a call of the task fails with an `LlmError` of kind `config` before any
 *   request, as the task is not configured.
 * - A value that holds an env marker (`holdsEnvMarker` of the kernel) has no known text: its chain
 *   or number is left out, and a model or a base URL keeps the marker.
 * Other keys of the prefix are not read. Throws `llm.env.invalid` with `context.key`.
 */
export function llmEnvConfig(env: Env, opts: LlmEnvOptions = {}): LlmConfig {
  const head = `${opts.prefix ?? 'LLM'}_`;
  const taskHead = `${head}TASK_`;
  const blocks = new Map<string, Record<string, string>>();
  const tasks: Record<string, string> = {};
  let fallback: string | undefined;
  for (const [key, raw] of Object.entries(env)) {
    const value = raw?.trim();
    if (!key.startsWith(head) || value === undefined || value === '') continue;
    const unknown = holdsEnvMarker(value);
    if (key.startsWith(taskHead)) {
      if (unknown) continue;
      const task = key.slice(taskHead.length).toLowerCase();
      if (task === 'fallback') fallback = chainOf(key, value);
      else tasks[task] = chainOf(key, value);
      continue;
    }
    const hit = fieldOf(key.slice(head.length));
    if (hit === undefined || (unknown && NUMBERS.has(hit.field))) continue;
    const fields = blocks.get(hit.name) ?? {};
    if (hit.field === 'model' && fields['model'] !== undefined) fail(key, 'sets the default model a second time: set _MODEL or _DEFAULT_MODEL, not both');
    fields[hit.field] = hit.field === 'keyRef' ? key : value;
    blocks.set(hit.name, fields);
  }

  const profiles: Record<string, Record<string, string>> = {};
  const markedUrls = new Map<string, string>();
  const withKey = new Set<string>();
  for (const [name, fields] of blocks) {
    if (!Object.keys(fields).some((field) => DECLARING.has(field))) continue;
    if (fields['keyRef'] !== undefined) withKey.add(name.toLowerCase());
    const { baseUrl, ...known } = fields;
    const marked = baseUrl !== undefined && holdsEnvMarker(baseUrl);
    if (marked) markedUrls.set(name.toLowerCase(), baseUrl);
    profiles[name.toLowerCase()] = profileOf(name.toLowerCase(), `${head}${name}_API_KEY`, marked ? known : fields);
  }
  const keyed = (p: string): boolean => withKey.has(p);
  const usable = (chain: string): string => {
    const kept = chain.split('|').filter((link) => {
      const p = link.split(':')[0] as string;
      return profiles[p] === undefined || keyed(p);
    });
    return kept.length > 0 ? kept.join('|') : chain;
  };
  for (const [task, chain] of Object.entries(tasks)) tasks[task] = usable(chain);
  const base = ['default', 'anthropic'].find((p) => profiles[p] !== undefined) ?? Object.keys(profiles)[0];
  const fallbackChain = fallback === undefined ? (base !== undefined && keyed(base) ? base : undefined) : usable(fallback);

  const parsed = llmConfig.safeParse({ profiles, tasks, ...(fallbackChain === undefined ? {} : { fallback: fallbackChain }) });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue?.path.map(String) ?? [];
    const key = path[0] === 'profiles' && path[1] ? `${head}${path[1].toUpperCase()}_*` : `${head}*`;
    throw new LaunchwrightError('llm.env.invalid', `The ${head}* keys give an invalid config at llm.${path.join('.')}: ${issue?.message ?? 'invalid'}.`, { context: { key } });
  }
  // A marker is no URL, so it skips the schema. The contract still names the env key of the URL.
  for (const [name, url] of markedUrls) (parsed.data.profiles[name] as { baseUrl?: string }).baseUrl = url;
  return parsed.data;
}
