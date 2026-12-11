// Types that every LLM driver kind and the service share.

/** Provider-only options, keyed by driver name (the AI SDK `providerOptions` model). */
export type ProviderOptions = Record<string, Record<string, unknown>>;

/** Provider-only options of one request, keyed by profile name. */
export type ProfileOptions = Record<string, Record<string, unknown>>;

/**
 * An option value that removes its key from the provider body, at any depth. A registered
 * symbol, so the ESM and the CommonJS build of the module share one value.
 */
export const OMIT: unique symbol = Symbol.for('launchwright.llm.omit');

/** Provider-only data in a result, keyed by driver name. */
export type ProviderMetadata = Record<string, Record<string, unknown>>;

/**
 * Token counts of one call. Every driver writes the same meaning:
 * - `inputTokens`: input tokens that the cache did not serve.
 * - `outputTokens`: all output tokens, thinking tokens included.
 * - `cacheReadTokens`, `cacheWriteTokens`: input tokens read from or written to the prompt cache.
 * - `cacheWrite1hTokens`: the part of `cacheWriteTokens` written with a 1-hour lifetime.
 * - `thinkingTokens`: the part of `outputTokens` that the model spent on thinking.
 * A count that the provider does not give is absent, never 0.
 */
export interface Usage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  thinkingTokens?: number;
  cacheWrite1hTokens?: number;
}

/** The settings of one profile that a driver reads. The service builds it from config `llm.profiles.<name>`. */
export interface DriverProfile {
  /** The profile name, for error messages. */
  name: string;
  /** The API base URL. Each driver has a default; `openai-compatible` requires one. */
  baseUrl?: string;
  /** The timeout of one HTTP request in milliseconds. */
  timeoutMs: number;
  /** The output ceiling: the default `maxTokens`, and the upper limit of a request value. */
  maxTokens?: number;
  /** The endpoint enforces a JSON schema. False: the driver asks for JSON in the prompt. */
  bindsSchema: boolean;
  /** The model refuses disabled thinking and a forced tool choice. */
  alwaysThinks: boolean;
  /** The model refuses `temperature`. */
  noTemperature: boolean;
  /** True or false replaces the forced tool list of `fixtures/models.json` for every model of the profile. */
  noForcedTool?: boolean | undefined;
  /** True or false replaces the disabled thinking lists of `fixtures/models.json` for every model of the profile. */
  noDisabledThinking?: boolean | undefined;
  /** Extra provider options of the profile, merged under the request `providerOptions`. */
  providerOptions?: ProviderOptions;
  /** The fetch function. Tests pass a fixture replay. Default: the global fetch. */
  fetch?: typeof fetch;
}

/** The fields that each driver call carries, in every modality. */
export interface CallBase {
  /** The model id. The service fills it from the route or the profile. */
  model: string;
  /** The API key, read from the secrets store per call. Absent for a local endpoint. */
  apiKey?: string;
  /** Aborts the call. */
  signal?: AbortSignal;
  providerOptions?: ProviderOptions;
}

/**
 * The provider options of `driver`: the profile ones, then the call ones, then the call options
 * of the profile name. A value can be `OMIT`, which `withoutOmit` removes.
 */
export function mergedOptions(profile: DriverProfile, call: { providerOptions?: ProviderOptions; profileOptions?: ProfileOptions }, driver: string): Record<string, unknown> {
  return { ...profile.providerOptions?.[driver], ...call.providerOptions?.[driver], ...call.profileOptions?.[profile.name] };
}

/** A copy of a body with each `OMIT` key and array item removed, at any depth. Other objects stay as they are. */
export function withoutOmit<T>(value: T): T {
  if (Array.isArray(value)) return value.filter((v) => v !== OMIT).map((v) => withoutOmit(v)) as T;
  if (value === null || typeof value !== 'object') return value;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  return Object.fromEntries(Object.entries(value).flatMap(([k, v]) => (v === OMIT ? [] : [[k, withoutOmit(v)]]))) as T;
}
